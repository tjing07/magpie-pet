import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getDesktopStatus,
  noteDesktopHeartbeat,
  startDesktop,
  stopDesktop,
} from "./desktop.mjs";
import {
  DEFAULT_PORT,
  getConfig,
  getFullState,
  getServiceToken,
  refreshQuotas,
  triggerPetAction,
  updateConfig,
} from "./state.mjs";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_DIR = path.join(PLUGIN_ROOT, "page");

const uiTokens = new Set();
const MAX_UI_TOKENS = 64;
const BOOT_ID = String(Date.now());
const WATCHED_ASSETS = ["ui.html", "ui.css", "ui.js", "cat-rig.js", "pet.html", "pet.css", "pet.js"];
let activeServer = null;
let activePort = DEFAULT_PORT;
let refreshTimer = null;

async function getAssetVersion() {
  let maxMtime = 0;
  for (const name of WATCHED_ASSETS) {
    try {
      const st = await stat(path.join(PAGE_DIR, name));
      if (st.mtimeMs > maxMtime) maxMtime = Math.floor(st.mtimeMs);
    } catch {
      // ignore missing file
    }
  }
  return `${BOOT_ID}-${maxMtime}`;
}

function issueUiToken() {
  const tok = randomBytes(20).toString("hex");
  uiTokens.add(tok);
  while (uiTokens.size > MAX_UI_TOKENS) {
    const first = uiTokens.values().next().value;
    uiTokens.delete(first);
  }
  return tok;
}

function isAuthorized(req, serviceToken) {
  const header = String(req.headers["x-magpie-pet-token"] || "").trim();
  if (!header) return false;
  return header === serviceToken || uiTokens.has(header);
}

function setCommonHeaders(res, origin) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  if (origin === "null") {
    res.setHeader("Access-Control-Allow-Origin", "null");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Magpie-Pet-Token");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    res.setHeader("Vary", "Origin");
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readBodyJson(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 65536) {
      throw Object.assign(new Error("Payload too large"), { status: 413 });
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

function scheduleAutoRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  const cfg = getConfig();
  const ms = Math.max(15, Math.min(3600, cfg.refresh || 60)) * 1000;
  refreshTimer = setTimeout(async () => {
    await refreshQuotas(true).catch(() => {});
    scheduleAutoRefresh();
  }, ms);
  refreshTimer.unref();
}

export async function startPetServer({ port = DEFAULT_PORT } = {}) {
  if (activeServer) {
    return { server: activeServer, port: activePort };
  }

  const serviceToken = getServiceToken();

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    setCommonHeaders(res, origin);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    const p = url.pathname;

    try {
      if (req.method === "GET" && p === "/health") {
        const assetVer = await getAssetVersion();
        sendJson(res, 200, { ok: true, port, bootId: assetVer });
        return;
      }

      if (req.method === "GET" && (p === "/" || p === "/ui")) {
        const [html, assetVer] = await Promise.all([
          readFile(path.join(PAGE_DIR, "ui.html"), "utf8"),
          getAssetVersion(),
        ]);
        const tok = issueUiToken();
        const injected = html
          .replace("__MAGPIE_PET_TOKEN__", tok)
          .replace("__MAGPIE_PET_BOOT__", assetVer)
          .replace('href="ui.css"', `href="ui.css?v=${assetVer}"`)
          .replace('src="cat-rig.js"', `src="cat-rig.js?v=${assetVer}"`)
          .replace('src="ui.js"', `src="ui.js?v=${assetVer}"`);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(injected);
        return;
      }

      if (req.method === "GET" && p === "/ui.css") {
        const css = await readFile(path.join(PAGE_DIR, "ui.css"), "utf8");
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(css);
        return;
      }

      if (req.method === "GET" && p === "/ui.js") {
        const js = await readFile(path.join(PAGE_DIR, "ui.js"), "utf8");
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }

      if (req.method === "GET" && p === "/pet") {
        const [html, assetVer] = await Promise.all([
          readFile(path.join(PAGE_DIR, "pet.html"), "utf8"),
          getAssetVersion(),
        ]);
        const busted = html
          .replace('href="pet.css"', `href="pet.css?v=${assetVer}"`)
          .replace('src="cat-rig.js"', `src="cat-rig.js?v=${assetVer}"`)
          .replace('src="pet.js"', `src="pet.js?v=${assetVer}"`);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(busted);
        return;
      }

      if (req.method === "GET" && p === "/pet.css") {
        const css = await readFile(path.join(PAGE_DIR, "pet.css"), "utf8");
        res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
        res.end(css);
        return;
      }

      if (req.method === "GET" && p === "/pet.js") {
        const js = await readFile(path.join(PAGE_DIR, "pet.js"), "utf8");
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }

      if (req.method === "GET" && p === "/cat-rig.js") {
        const js = await readFile(path.join(PAGE_DIR, "cat-rig.js"), "utf8");
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }

      if (req.method === "GET" && p === "/assets/icon.svg") {
        const buf = await readFile(path.join(PLUGIN_ROOT, "icon.svg"));
        res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8" });
        res.end(buf);
        return;
      }

      // ---- Authenticated API endpoints ----
      if (p.startsWith("/api/")) {
        if (!isAuthorized(req, serviceToken)) {
          sendJson(res, 403, { error: "Forbidden" });
          return;
        }

        if (req.method === "GET" && p === "/api/state") {
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }

        if (req.method === "GET" && p === "/api/pet-state") {
          const pid = url.searchParams.get("pid");
          if (pid) noteDesktopHeartbeat(pid);
          const assetVersion = await getAssetVersion();
          sendJson(res, 200, { ...getFullState(getDesktopStatus()), assetVersion });
          return;
        }

        if (req.method === "POST" && p === "/api/config") {
          const body = await readBodyJson(req);
          const prev = getConfig();
          const next = updateConfig(body);
          if (next.refresh !== prev.refresh) scheduleAutoRefresh();
          if (body.desktopEnabled === true) {
            startDesktop({ port, token: serviceToken });
          } else if (body.desktopEnabled === false) {
            stopDesktop();
          }
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }

        if (req.method === "POST" && p === "/api/desktop") {
          const body = await readBodyJson(req);
          const action = String(body?.action || "");
          if (action === "start") {
            updateConfig({ desktopEnabled: true });
            startDesktop({ port, token: serviceToken });
          } else if (action === "stop") {
            updateConfig({ desktopEnabled: false });
            stopDesktop();
          } else if (action === "reset-pos") {
            updateConfig({ pos: null });
          } else {
            sendJson(res, 400, { error: "Unknown action" });
            return;
          }
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }

        if (req.method === "POST" && p === "/api/refresh") {
          await refreshQuotas(true);
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }

        if (req.method === "POST" && p === "/api/action") {
          const body = await readBodyJson(req);
          const name = String(body?.name || "").trim();
          triggerPetAction(name);
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }

        if (req.method === "POST" && p === "/api/pet-sync") {
          const body = await readBodyJson(req);
          if (body.pid) noteDesktopHeartbeat(body.pid);
          const patch = {};
          if (body.skin !== undefined) patch.skin = body.skin;
          if (body.top !== undefined) patch.top = body.top;
          if (body.scale !== undefined) patch.scale = body.scale;
          if (body.autoWalk !== undefined) patch.autoWalk = body.autoWalk;
          if (body.walkOnFinish !== undefined) patch.walkOnFinish = body.walkOnFinish;
          if (body.pos !== undefined) patch.pos = body.pos;
          if (body.screen !== undefined) patch.screen = body.screen;
          if (body.budgets !== undefined) patch.budgets = body.budgets;
          if (body.pinProvider !== undefined) patch.pinProvider = body.pinProvider;
          if (body.desktopEnabled !== undefined) patch.desktopEnabled = body.desktopEnabled;
          updateConfig(patch);
          if (body.desktopEnabled === false) {
            stopDesktop();
          }
          sendJson(res, 200, getFullState(getDesktopStatus()));
          return;
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, err?.status || 500, { error: err?.message || "Internal error" });
    }
  });

  // Wait briefly if previous plugin-host is still releasing the port during reload.
  let lastErr = null;
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      await new Promise((resolve, reject) => {
        const onError = (e) => {
          server.off("listening", onListening);
          reject(e);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, "127.0.0.1");
      });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (err?.code !== "EADDRINUSE") throw err;
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  if (lastErr) throw lastErr;

  activeServer = server;
  activePort = port;

  // Prime quota cache and schedule periodic updates
  refreshQuotas(true).catch(() => {});
  scheduleAutoRefresh();

  return { server, port };
}
