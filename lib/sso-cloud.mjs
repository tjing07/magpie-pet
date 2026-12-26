/**
 * Optional local-SSO personal cloud quota adapter.
 * All organization-specific endpoints and OAuth client settings are loaded strictly
 * from the local machine (~/.openclaw/config.json or environment variables) —
 * nothing sensitive or internal is hardcoded in the plugin source.
 *
 * Tokens stay in ~/.openclaw/tokens.json (0600) and session cookies stay strictly in memory.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";

const OPENCLAW_DIR = path.join(os.homedir(), ".openclaw");
const OPENCLAW_CONFIG_FILE = path.join(OPENCLAW_DIR, "config.json");
const OPENCLAW_TOKEN_FILE = path.join(OPENCLAW_DIR, "tokens.json");
const SSO_LOCK_FILE = path.join(
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "MagpiePet") : path.join(os.homedir(), ".config", "magpie-pet"),
  "sso-login.lock",
);

const CACHE_TTL_MS = 3 * 60 * 1000;
const LOGIN_COOLDOWN_MS = 15 * 60 * 1000;
const CROSS_PROCESS_LOCK_MS = 90 * 1000;

let cachedQuota = null;
let cachedAt = 0;
let fetchPromise = null;
let loginPromise = null;
let lastLoginFailedAt = 0;

function acquireCrossProcessLoginLock() {
  try {
    if (existsSync(SSO_LOCK_FILE)) {
      const info = JSON.parse(readFileSync(SSO_LOCK_FILE, "utf8"));
      if (info?.startedAt && Date.now() - Number(info.startedAt) < CROSS_PROCESS_LOCK_MS) {
        return false;
      }
    }
    mkdirSync(path.dirname(SSO_LOCK_FILE), { recursive: true });
    writeFileSync(SSO_LOCK_FILE, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), "utf8");
    return true;
  } catch {
    return true;
  }
}

function clearCrossProcessLoginLock() {
  try {
    writeFileSync(SSO_LOCK_FILE, JSON.stringify({ pid: 0, startedAt: 0 }), "utf8");
  } catch {
    // ignore
  }
}

// ---- Minimal domain/path aware in-memory CookieJar (never logged or persisted) ----
class CookieJar {
  constructor() {
    this.store = new Map();
  }

  setFromHeaders(reqUrl, setCookieHeaders) {
    if (!setCookieHeaders) return;
    const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
    const u = new URL(reqUrl);
    for (const raw of list) {
      const parts = String(raw || "").split(";").map((s) => s.trim()).filter(Boolean);
      if (!parts.length) continue;
      const eq = parts[0].indexOf("=");
      if (eq <= 0) continue;
      const name = parts[0].slice(0, eq).trim();
      const value = parts[0].slice(eq + 1).trim();
      let domain = u.hostname.toLowerCase();
      let cookiePath = "/";
      let expires = 0;
      let expired = false;
      for (const attr of parts.slice(1)) {
        const aeq = attr.indexOf("=");
        const ak = (aeq === -1 ? attr : attr.slice(0, aeq)).trim().toLowerCase();
        const av = aeq === -1 ? "" : attr.slice(aeq + 1).trim();
        if (ak === "domain" && av) domain = av.replace(/^\./, "").toLowerCase();
        else if (ak === "path" && av) cookiePath = av;
        else if (ak === "max-age") {
          const secs = Number(av);
          if (Number.isFinite(secs)) {
            if (secs <= 0) expired = true;
            else expires = Date.now() + secs * 1000;
          }
        } else if (ak === "expires") {
          const ts = Date.parse(av);
          if (Number.isFinite(ts)) {
            if (ts <= Date.now()) expired = true;
            else expires = ts;
          }
        }
      }
      const key = `${domain}|${cookiePath}|${name}`;
      if (expired || value === "") {
        this.store.delete(key);
      } else {
        this.store.set(key, { name, value, domain, path: cookiePath, expires });
      }
    }
  }

  headerFor(reqUrl) {
    const u = new URL(reqUrl);
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname || "/";
    const now = Date.now();
    const matched = [];
    for (const [key, c] of this.store.entries()) {
      if (c.expires && c.expires <= now) {
        this.store.delete(key);
        continue;
      }
      const domainMatch = host === c.domain || host.endsWith(`.${c.domain}`);
      const pathMatch = pathname.startsWith(c.path);
      if (domainMatch && pathMatch) {
        matched.push(`${c.name}=${c.value}`);
      }
    }
    return matched.join("; ");
  }

  clear() {
    this.store.clear();
  }
}

const sessionJar = new CookieJar();
let sessionReadyAt = 0;

// ---- Local Config & Token Storage ----
function loadLocalConfig() {
  try {
    if (existsSync(OPENCLAW_CONFIG_FILE)) {
      return JSON.parse(readFileSync(OPENCLAW_CONFIG_FILE, "utf8"));
    }
  } catch {
    // ignore
  }
  return {};
}

function resolveCloudSettings() {
  const cfg = loadLocalConfig();
  const ssoBase = ((process.env.OPENCLAW_SSO_BASE || cfg.sso_base || "").trim()).replace(/\/+$/, "");
  const clientId = (process.env.OPENCLAW_CLIENT_ID || cfg.client_id || "").trim();
  const cloudOrigin = ((process.env.MAGPIE_PET_CLOUD_ORIGIN || cfg.cloud_origin || "").trim()).replace(/\/+$/, "");
  const providerDomain = (process.env.MAGPIE_PET_CLOUD_DOMAIN || cfg.provider_domain || "").trim().toLowerCase();
  if (!ssoBase || !clientId || !cloudOrigin || !providerDomain) {
    return null;
  }
  return { ssoBase, clientId, cloudOrigin, providerDomain };
}

function loadToken() {
  try {
    if (existsSync(OPENCLAW_TOKEN_FILE)) {
      return JSON.parse(readFileSync(OPENCLAW_TOKEN_FILE, "utf8"));
    }
  } catch {
    // ignore
  }
  return null;
}

function saveToken(token) {
  try {
    mkdirSync(OPENCLAW_DIR, { recursive: true });
    writeFileSync(OPENCLAW_TOKEN_FILE, JSON.stringify(token, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch {
    // ignore
  }
}

function nowSec() {
  return Date.now() / 1000;
}

function isAccessTokenValid(token) {
  return Boolean(token?.access_token) && nowSec() < Number(token.expire_at || 0) - 300;
}

function isRefreshTokenValid(token) {
  return Boolean(token?.refresh_token) && nowSec() < Number(token.refresh_expire_at || 0) - 300;
}

function parseTokenResponse(text) {
  const params = new URLSearchParams(text);
  const now = nowSec();
  return {
    access_token: params.get("access_token"),
    expire_at: now + parseInt(params.get("expires") || "43200", 10),
    refresh_token: params.get("refresh_token") || null,
    refresh_expire_at: now + parseInt(params.get("refresh_expires") || String(30 * 24 * 3600), 10),
  };
}

// ---- Direct HTTP helper (bypasses proxy for intranet endpoints) ----
function directRequest(urlStr, { method = "GET", headers = {}, body = null, jar = null, timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (e) {
      return reject(e);
    }
    const isHttps = parsed.protocol === "https:";
    const mod = isHttps ? https : http;
    const reqHeaders = { ...headers };
    if (jar) {
      const ck = jar.headerFor(urlStr);
      if (ck) reqHeaders.Cookie = ck;
    }
    if (body !== null && reqHeaders["Content-Length"] === undefined) {
      reqHeaders["Content-Length"] = Buffer.byteLength(body);
    }

    const req = mod.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + (parsed.search || ""),
        method,
        headers: reqHeaders,
      },
      (res) => {
        if (jar && res.headers["set-cookie"]) {
          jar.setFromHeaders(urlStr, res.headers["set-cookie"]);
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("Request timeout")));
    if (body !== null) req.write(body);
    req.end();
  });
}

function httpPostForm(urlStr, formObj) {
  const body = new URLSearchParams(formObj).toString();
  return directRequest(urlStr, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
}

async function followRedirects(startUrl, jar, maxHops = 14) {
  let cur = startUrl;
  for (let hop = 0; hop < maxHops; hop++) {
    const resp = await directRequest(cur, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
      },
      jar,
    });
    if (resp.status >= 300 && resp.status < 400 && resp.headers.location) {
      cur = new URL(resp.headers.location, cur).href;
      continue;
    }
    return { finalUrl: cur, resp };
  }
  throw new Error("Too many SSO redirects");
}

// ---- PKCE OAuth2 Flow ----
function generateCodeVerifier() {
  return crypto.randomBytes(64).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function computeCodeChallenge(verifier) {
  return crypto.createHash("sha256").update(verifier, "ascii").digest("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function resolveLocalhost() {
  return new Promise((resolve) => {
    dns.lookup("localhost", (err, address) => resolve(err ? "127.0.0.1" : address));
  });
}

function openSystemBrowser(urlStr) {
  if (process.platform === "win32") {
    const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", urlStr], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.unref();
  } else if (process.platform === "darwin") {
    const child = spawn("open", [urlStr], { detached: true, stdio: "ignore" });
    child.unref();
  } else {
    const child = spawn("xdg-open", [urlStr], { detached: true, stdio: "ignore" });
    child.unref();
  }
}

async function startCallbackServer() {
  const bindAddr = await resolveLocalhost();
  return new Promise((resolve, reject) => {
    let callbackParams = null;
    const server = http.createServer((req, res) => {
      try {
        const parsed = new URL(req.url || "/", "http://localhost");
        const code = parsed.searchParams.get("code");
        if (code && !callbackParams) {
          const out = {};
          parsed.searchParams.forEach((v, k) => { out[k] = v; });
          callbackParams = out;
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<!doctype html><meta charset='utf-8'><h2 style='font-family:system-ui;padding:24px'>Magpie Pet · SSO 授权成功，可关闭此页面。</h2>");
        } else {
          res.writeHead(204);
          res.end();
        }
      } catch {
        res.writeHead(400);
        res.end();
      }
    });
    server.listen(0, bindAddr, () => {
      const { port } = server.address();
      resolve({ server, port, getParams: () => callbackParams });
    });
    server.on("error", reject);
  });
}

async function doPkceLogin(settings) {
  const { ssoBase, clientId } = settings;
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = computeCodeChallenge(codeVerifier);
  const state = crypto.randomBytes(16).toString("hex");

  const { server, port, getParams } = await startCallbackServer();
  const redirectUri = `http://localhost:${port}/callback`;
  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  openSystemBrowser(`${ssoBase}/oauth2.0/authorize?${authParams}`);

  const params = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      clearInterval(poll);
      server.close();
      reject(new Error("SSO login timed out"));
    }, 5 * 60 * 1000);
    timeout.unref();

    const poll = setInterval(() => {
      const p = getParams();
      if (p) {
        clearInterval(poll);
        clearTimeout(timeout);
        server.close();
        resolve(p);
      }
    }, 400);
    poll.unref();
  });

  if (params.state !== state) {
    throw new Error("SSO state mismatch");
  }

  const resp = await httpPostForm(`${ssoBase}/oauth2.0/accessToken`, {
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: codeVerifier,
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`accessToken failed: HTTP ${resp.status}`);
  }
  const token = parseTokenResponse(resp.text);
  if (!token.access_token) throw new Error("Empty access_token");
  saveToken(token);
  return token;
}

async function doSilentRefresh(settings, token) {
  try {
    const resp = await httpPostForm(`${settings.ssoBase}/oauth2.0/refreshToken`, {
      grant_type: "refresh_token",
      refresh_token: token.refresh_token,
      client_id: settings.clientId,
    });
    if (resp.status < 200 || resp.status >= 300) return null;
    const next = parseTokenResponse(resp.text);
    if (!next.access_token) return null;
    saveToken(next);
    return next;
  } catch {
    return null;
  }
}

async function getValidAccessToken(settings, { allowInteractive = true } = {}) {
  let token = loadToken();
  if (isAccessTokenValid(token)) return token;
  if (isRefreshTokenValid(token)) {
    const refreshed = await doSilentRefresh(settings, token);
    if (refreshed) return refreshed;
  }
  if (!allowInteractive) return null;
  if (loginPromise) return loginPromise;
  if (lastLoginFailedAt && Date.now() - lastLoginFailedAt < LOGIN_COOLDOWN_MS) {
    return null;
  }
  if (!acquireCrossProcessLoginLock()) {
    return null;
  }
  loginPromise = doPkceLogin(settings)
    .then((tok) => {
      lastLoginFailedAt = 0;
      clearCrossProcessLoginLock();
      return tok;
    })
    .catch(() => {
      lastLoginFailedAt = Date.now();
      clearCrossProcessLoginLock();
      return null;
    })
    .finally(() => {
      loginPromise = null;
    });
  return loginPromise;
}

// ---- Establish Cloud CookieJar & Query Personal Space Quota ----
async function establishCloudSession(settings, token) {
  let activeToken = token;
  let exResp = await httpPostForm(`${settings.ssoBase}/oauth2.0/sessionExchange`, {
    access_token: activeToken.access_token,
  });
  if (exResp.status === 401 && isRefreshTokenValid(activeToken)) {
    const refreshed = await doSilentRefresh(settings, activeToken);
    if (refreshed) {
      activeToken = refreshed;
      exResp = await httpPostForm(`${settings.ssoBase}/oauth2.0/sessionExchange`, {
        access_token: activeToken.access_token,
      });
    }
  }
  if (exResp.status < 200 || exResp.status >= 300) {
    throw new Error(`sessionExchange HTTP ${exResp.status}`);
  }
  const exJson = JSON.parse(exResp.text);
  const activateUrl = exJson?.activate_url;
  if (!activateUrl || !/^https?:\/\//i.test(activateUrl)) {
    throw new Error("Invalid activate_url");
  }

  sessionJar.clear();
  const loginEntry = `${settings.cloudOrigin}/auth/login?url=${encodeURIComponent("/ai-infra/businessSpace/personalSpace")}`;
  const fullUrl = `${activateUrl}&redirect=${encodeURIComponent(loginEntry)}`;
  await followRedirects(fullUrl, sessionJar, 14);
  sessionReadyAt = Date.now();
}

async function queryPersonalSpace(settings) {
  const resp = await directRequest(`${settings.cloudOrigin}/proxy/llm-admin/llm/api/v1/user/app/personal/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: settings.cloudOrigin,
      Referer: `${settings.cloudOrigin}/ai-infra/businessSpace/personalSpace`,
    },
    body: "{}",
    jar: sessionJar,
  });
  if (resp.status < 200 || resp.status >= 300) return null;
  const parsed = JSON.parse(resp.text || "null");
  if (parsed?.status === "0000" && parsed?.data) {
    return parsed.data;
  }
  return null;
}

function nextMonthResetIso() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
  return next.toISOString();
}

function buildQuotaItem(data) {
  const budget = Number(data.budget || 0);
  const recharge = Number(data.recharge || 0);
  const cost = Number(data.cost || 0);
  const rechargeCost = Number(data.rechargeCost || 0);
  const limit = Math.max(0, budget + recharge);
  const usedAmt = Math.max(0, cost + rechargeCost);
  const remAmt = Math.max(0, limit - usedAmt);
  const remPct = limit > 0 ? Math.max(0, Math.min(100, (remAmt / limit) * 100)) : null;
  const usedPct = limit > 0 ? Math.max(0, Math.min(100, (usedAmt / limit) * 100)) : null;

  return {
    p: remPct,
    balance: `¥${remAmt.toFixed(2)}`,
    last: false,
    lastServedAt: "",
    kind: "subscription",
    plan: data.securityLevel ? `个人空间 ${data.securityLevel}` : "个人空间",
    until: "",
    primary: {
      name: "本月费用",
      remaining: remPct,
      used: usedPct,
      amount: Number(usedAmt.toFixed(2)),
      limit: Number(limit.toFixed(2)),
      unit: "元",
      display: `${usedAmt.toFixed(2)} / ${limit.toFixed(2)} 元`,
      resetsAt: nextMonthResetIso(),
    },
    info: [
      `本月费用 ${remPct !== null ? `${Math.round(remPct)}%` : "?"} (剩余 ¥${remAmt.toFixed(2)} / ¥${limit.toFixed(2)})`,
    ],
    readAt: new Date().toISOString(),
    account: "",
    source: "sso-cloud",
  };
}

function extractHost(urlStr) {
  try {
    return new URL(urlStr).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Find enabled Magpie providers matching the locally configured provider_domain
 * that do NOT already have a native quota/balance from Magpie.
 * Multiple regional endpoints share one personal quota pool, so primaryId is displayed once.
 */
export function findSharedCloudProviders(magpieDir, nativeQuotaProviderIds = new Set()) {
  const settings = resolveCloudSettings();
  if (!settings) return { primaryId: "", allIds: [] };

  const domain = settings.providerDomain;
  const matched = [];
  try {
    const raw = JSON.parse(readFileSync(path.join(magpieDir, "providers.json"), "utf8"));
    for (const p of Array.isArray(raw?.providers) ? raw.providers : []) {
      const id = typeof p?.id === "string" ? p.id.trim() : "";
      if (!id || p?.off || nativeQuotaProviderIds.has(id)) continue;
      const hosts = [p.chat, p.responses, p.anthropic, p.url]
        .filter((u) => typeof u === "string")
        .map(extractHost)
        .filter(Boolean);
      const hits = hosts.filter((h) => h === domain || h.endsWith(`.${domain}`));
      if (!hits.length) continue;
      // Prefer domestic/primary entry first when multiple regions share one quota
      const isDomestic = hits.some((h) => h.includes("-cn."));
      matched.push({ id, rank: isDomestic ? 0 : 1 });
    }
  } catch {
    // ignore
  }
  matched.sort((a, b) => a.rank - b.rank);
  const allIds = matched.map((m) => m.id);
  return { primaryId: allIds[0] || "", allIds };
}

export function getCachedCloudQuota() {
  return cachedQuota;
}

export async function syncCloudQuota({ force = false, onUpdated = null } = {}) {
  const settings = resolveCloudSettings();
  if (!settings) return null;
  if (!force && cachedQuota && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedQuota;
  }
  if (fetchPromise) return fetchPromise;

  fetchPromise = (async () => {
    try {
      if (sessionReadyAt) {
        const fastData = await queryPersonalSpace(settings).catch(() => null);
        if (fastData) {
          cachedQuota = buildQuotaItem(fastData);
          cachedAt = Date.now();
          return cachedQuota;
        }
      }

      const silentToken = await getValidAccessToken(settings, { allowInteractive: false });
      if (silentToken) {
        await establishCloudSession(settings, silentToken);
        const data = await queryPersonalSpace(settings);
        if (data) {
          cachedQuota = buildQuotaItem(data);
          cachedAt = Date.now();
          return cachedQuota;
        }
      }

      if (!loginPromise && (!lastLoginFailedAt || Date.now() - lastLoginFailedAt >= LOGIN_COOLDOWN_MS)) {
        getValidAccessToken(settings, { allowInteractive: true })
          .then(async (freshToken) => {
            if (!freshToken) return;
            await establishCloudSession(settings, freshToken);
            const data = await queryPersonalSpace(settings);
            if (data) {
              cachedQuota = buildQuotaItem(data);
              cachedAt = Date.now();
              if (typeof onUpdated === "function") onUpdated(cachedQuota);
            }
          })
          .catch(() => {});
      }
      return cachedQuota;
    } catch {
      return cachedQuota;
    } finally {
      fetchPromise = null;
    }
  })();

  return fetchPromise;
}
