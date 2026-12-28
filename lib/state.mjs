import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, openSync, readSync, closeSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  findSharedCloudProviders,
  getCachedCloudQuota,
  syncCloudQuota,
} from "./sso-cloud.mjs";

const execFileAsync = promisify(execFile);

export const DEFAULT_PORT = 38425;
export const SKIN_NAMES = [
  "奶糖 · 奶油虎",
  "云朵 · 白虎",
  "墨影 · 紫墨虎",
  "柚子 · 金橘虎",
];

export const MAGPIE_DIR = path.join(os.homedir(), ".config", "magpie");
export const DATA_DIR = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "MagpiePet")
  : path.join(os.homedir(), ".config", "magpie-pet");
export const PREFS_FILE = path.join(DATA_DIR, "preferences.json");
export const TOKEN_FILE = path.join(DATA_DIR, "service-token");

function ensureDataDir() {
  mkdirSync(DATA_DIR, { recursive: true });
}

export function getServiceToken() {
  ensureDataDir();
  try {
    const existing = readFileSync(TOKEN_FILE, "utf8").trim();
    if (/^[0-9a-f]{32,128}$/i.test(existing)) return existing;
  } catch {
    // create below
  }
  const token = randomBytes(24).toString("hex");
  try {
    writeFileSync(TOKEN_FILE, token, { encoding: "utf8", mode: 0o600 });
  } catch {
    // non-fatal
  }
  return token;
}

export function normalizeConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const skinRaw = Number(src.skin);
  const skin = Number.isInteger(skinRaw) ? ((skinRaw % 4) + 4) % 4 : 0;
  const refreshRaw = Number(src.refresh);
  const refresh = Number.isFinite(refreshRaw) ? Math.max(15, Math.min(3600, Math.round(refreshRaw))) : 60;
  const scaleRaw = Number(src.scale);
  const scale = Number.isFinite(scaleRaw) ? Math.max(60, Math.min(200, Math.round(scaleRaw))) : 100;
  const autoWalk = Boolean(src.autoWalk);
  const walkOnFinish = src.walkOnFinish === undefined ? true : Boolean(src.walkOnFinish);
  const top = src.top === undefined ? true : Boolean(src.top);
  const desktopEnabled = src.desktopEnabled === undefined ? true : Boolean(src.desktopEnabled);
  const budgets = {};
  if (src.budgets && typeof src.budgets === "object") {
    for (const [k, v] of Object.entries(src.budgets)) {
      const n = Number(v);
      if (typeof k === "string" && k && Number.isFinite(n) && n >= 0) {
        budgets[k] = n;
      }
    }
  }
  const pos = Array.isArray(src.pos) && src.pos.length === 2 && src.pos.every((n) => Number.isFinite(Number(n)))
    ? [Math.round(Number(src.pos[0])), Math.round(Number(src.pos[1]))]
    : null;
  // Origin of the monitor pos belongs to (host-reported), so a restored position lands on the
  // same display even when the pet is remapped across several monitors.
  const screen = Array.isArray(src.screen) && src.screen.length === 2 && src.screen.every((n) => Number.isFinite(Number(n)))
    ? [Math.round(Number(src.screen[0])), Math.round(Number(src.screen[1]))]
    : null;
  const pinProvider = typeof src.pinProvider === "string" ? src.pinProvider.trim() : "";
  return {
    skin,
    top,
    refresh,
    scale,
    autoWalk,
    walkOnFinish,
    desktopEnabled,
    pinProvider,
    budgets,
    ...(pos ? { pos } : {}),
    ...(screen ? { screen } : {}),
  };
}

let rev = 1;
let config = loadConfig();

export function loadConfig() {
  try {
    const parsed = JSON.parse(readFileSync(PREFS_FILE, "utf8"));
    return normalizeConfig(parsed);
  } catch {
    return normalizeConfig({});
  }
}

export function getConfig() {
  return structuredClone(config);
}

export function updateConfig(patch) {
  if (!patch || typeof patch !== "object") return getConfig();
  const next = { ...config };
  if (patch.skin !== undefined) next.skin = patch.skin;
  if (patch.top !== undefined) next.top = patch.top;
  if (patch.refresh !== undefined) next.refresh = patch.refresh;
  if (patch.scale !== undefined) next.scale = patch.scale;
  if (patch.autoWalk !== undefined) next.autoWalk = patch.autoWalk;
  if (patch.walkOnFinish !== undefined) next.walkOnFinish = patch.walkOnFinish;
  if (patch.desktopEnabled !== undefined) next.desktopEnabled = patch.desktopEnabled;
  if (patch.pinProvider !== undefined) next.pinProvider = String(patch.pinProvider || "").trim();
  if (patch.pos !== undefined) next.pos = patch.pos;
  if (patch.screen !== undefined) next.screen = patch.screen;
  if (patch.budgets && typeof patch.budgets === "object") {
    next.budgets = { ...next.budgets };
    for (const [k, v] of Object.entries(patch.budgets)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) delete next.budgets[k];
      else next.budgets[k] = n;
    }
  }
  config = normalizeConfig(next);
  rev += 1;
  try {
    ensureDataDir();
    writeFileSync(PREFS_FILE, JSON.stringify(config, null, 2), "utf8");
  } catch {
    // ignore disk errors
  }
  return getConfig();
}

export function getRevision() {
  return rev;
}

const VALID_ACTIONS = new Set([
  "idle",
  "walk",
  "thinking",
  "working",
  "coding",
  "waiting",
  "tool",
  "success",
  "failed",
  "low_quota",
  "exhausted",
  "recovered",
  "petted",
]);
let pendingAction = { seq: 0, name: "", at: 0 };

export function triggerPetAction(name) {
  if (!VALID_ACTIONS.has(name)) return pendingAction;
  pendingAction = { seq: pendingAction.seq + 1, name, at: Date.now() };
  rev += 1;
  return pendingAction;
}

// ---- Real-time Agent activity state (per-agent tracking via gateway hooks + usage.jsonl) ----

const TOOL_TASK_TTL_MS = 30 * 60 * 1000; // Long commands (e.g., 18-min build/flash) stay running up to 30m
const LLM_INFLIGHT_TTL_MS = 30 * 60 * 1000;
const FINISH_SETTLE_MS = 3000; // Require 3s stable quiet across ALL agents before emitting taskFinishedSeq

const agentTasks = new Map(); // agentKey -> { inflight, state: 'running_llm'|'running_tool'|'finished', lastStatus, lastEventAt, startedAt, codingHint, provider, model, agent }

const activity = {
  inflight: 0,
  hookSeen: false,
  provider: "",
  model: "",
  agent: "",
  lastStatus: "idle", // idle | thinking | working | coding | waiting | tool | success | failed
  lastEventAt: 0,
  requestStartedAt: 0,
  codingHint: false,
  totalHookCalls: 0,
  taskFinishedSeq: 0,
  taskFinishedAt: 0,
  pendingFinishAt: 0,
};

function resolveAgentKey(ctx, fallback = "default") {
  return pickString(
    ctx?.agent,
    ctx?.caller?.agent,
    ctx?.caller?.name,
    ctx?.client,
    fallback,
  ) || "default";
}

function getOrCreateAgentTask(key) {
  let t = agentTasks.get(key);
  if (!t) {
    t = {
      key,
      inflight: 0,
      state: "finished",
      lastStatus: "idle",
      lastEventAt: 0,
      startedAt: 0,
      codingHint: false,
      provider: "",
      model: "",
      agent: key === "default" ? "" : key,
    };
    agentTasks.set(key, t);
  }
  return t;
}

let lastKnownDepleted = false;
let recoveredUntil = 0;

function pickString(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function splitProviderModel(modelStr) {
  if (typeof modelStr !== "string") return ["", ""];
  const idx = modelStr.indexOf("/");
  if (idx > 0 && idx < modelStr.length - 1) {
    return [modelStr.slice(0, idx), modelStr.slice(idx + 1)];
  }
  return ["", modelStr];
}

function hasToolCall(reply) {
  if (!reply || typeof reply !== "object") return false;
  const stop = pickString(reply.stop_reason, reply.stopReason, reply.finish_reason, reply.finishReason, reply.stop);
  if (/tool_use|tool_calls|function_call/i.test(stop)) return true;
  if (Array.isArray(reply.content) && reply.content.some((c) => c?.type === "tool_use" || c?.type === "tool_call")) return true;
  if (Array.isArray(reply.output) && reply.output.some((c) => c?.type === "function_call" || c?.type === "tool_call")) return true;
  if (Array.isArray(reply.choices) && reply.choices.some((c) =>
    /tool_calls|function_call/i.test(String(c?.finish_reason || "")) ||
    (Array.isArray(c?.message?.tool_calls) && c.message.tool_calls.length > 0)
  )) return true;
  return false;
}

function hasCodeContent(reply) {
  if (!reply || typeof reply !== "object") return false;
  try {
    const sample = JSON.stringify(reply).slice(0, 6000);
    if (sample.includes("```")) return true;
    if (/"name"\s*:\s*"(write|edit|create_file|patch|apply_patch|str_replace)"/i.test(sample)) return true;
  } catch {
    // ignore
  }
  return false;
}

function requestLooksLikeCoding(body, model) {
  if (/codex|coder|qoder/i.test(String(model || ""))) return true;
  if (!body || typeof body !== "object") return false;
  try {
    const msgs = Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : [];
    const last = msgs.length ? JSON.stringify(msgs[msgs.length - 1]).slice(0, 1200) : "";
    return /```|代码|函数|bug|refactor|implement|script|python|typescript|javascript|golang/i.test(last);
  } catch {
    return false;
  }
}

export function onHookRequest(body, ctx) {
  const now = Date.now();
  activity.hookSeen = true;
  activity.totalHookCalls += 1;
  activity.inflight += 1;
  activity.pendingFinishAt = 0;

  const rawModel = pickString(ctx?.model, ctx?.requestedModel, ctx?.servedModel, body?.model);
  const [splitProv, splitMod] = splitProviderModel(rawModel);
  const prov = pickString(ctx?.provider, ctx?.route?.provider, splitProv);
  const mod = pickString(ctx?.servedModel, splitMod, rawModel);
  const agent = pickString(ctx?.agent, ctx?.caller?.agent, ctx?.caller?.name, ctx?.client);
  const coding = requestLooksLikeCoding(body, mod);

  if (prov) activity.provider = prov;
  if (mod) activity.model = mod;
  if (agent) activity.agent = agent;
  activity.codingHint = coding;
  activity.requestStartedAt = now;
  activity.lastStatus = "thinking";
  activity.lastEventAt = now;

  const key = resolveAgentKey(ctx, agent || "default");
  const t = getOrCreateAgentTask(key);
  t.inflight += 1;
  t.state = "running_llm";
  t.startedAt = now;
  t.lastEventAt = now;
  t.lastStatus = "thinking";
  t.codingHint = coding;
  if (prov) t.provider = prov;
  if (mod) t.model = mod;
  if (agent) t.agent = agent;
  rev += 1;
}

export function onHookResponse(reply, ctx) {
  const now = Date.now();
  activity.hookSeen = true;
  activity.inflight = Math.max(0, activity.inflight - 1);

  const rawModel = pickString(ctx?.servedModel, ctx?.model, reply?.model);
  const [splitProv, splitMod] = splitProviderModel(rawModel);
  const prov = pickString(ctx?.provider, ctx?.route?.provider, splitProv);
  const mod = pickString(splitMod, rawModel);
  const agent = pickString(ctx?.agent, ctx?.caller?.agent, ctx?.caller?.name, ctx?.client);
  if (prov) activity.provider = prov;
  if (mod) activity.model = mod;
  if (agent) activity.agent = agent;

  const isToolTurn = hasToolCall(reply);
  const turnStatus = ctx?.success === false
    ? "failed"
    : isToolTurn
      ? "tool"
      : hasCodeContent(reply)
        ? "coding"
        : "success";
  activity.lastStatus = turnStatus;
  activity.lastEventAt = now;

  const key = resolveAgentKey(ctx, agent || activity.agent || "default");
  const t = getOrCreateAgentTask(key);
  const wasRunning = t.inflight > 0 || t.state === "running_llm" || t.state === "running_tool";
  t.inflight = Math.max(0, t.inflight - 1);
  t.lastEventAt = now;
  t.lastStatus = turnStatus;
  if (prov) t.provider = prov;
  if (mod) t.model = mod;
  if (agent) t.agent = agent;

  if (t.inflight > 0) {
    t.state = "running_llm";
    activity.pendingFinishAt = 0;
  } else if (isToolTurn) {
    // This agent is still executing a tool/command; keep it marked running_tool!
    t.state = "running_tool";
    activity.pendingFinishAt = 0;
  } else {
    t.state = "finished";
    if (wasRunning) {
      // Arm stability confirmation; getActivitySnapshot() will only increment taskFinishedSeq
      // once ALL agents (hooks + usage.jsonl) have stayed non-running for FINISH_SETTLE_MS.
      activity.pendingFinishAt = now;
    }
  }
  rev += 1;
}

function readRecentUsageByAgent() {
  const usageFile = path.join(MAGPIE_DIR, "usage.jsonl");
  const byAgent = new Map();
  let latestEvent = null;
  let latestTs = 0;
  try {
    const st = statSync(usageFile);
    if (!st.size) return { byAgent, latestEvent, latestTs };
    const chunkSize = Math.min(st.size, 65536);
    const fd = openSync(usageFile, "r");
    try {
      const buf = Buffer.alloc(chunkSize);
      readSync(fd, buf, 0, chunkSize, st.size - chunkSize);
      const lines = buf.toString("utf8").split(/\r?\n/).reverse();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const e = JSON.parse(trimmed);
          if (!e || !e.provider) continue;
          const t0 = Date.parse(e.t || "");
          const ts = Number.isFinite(t0) ? t0 + Number(e.ms || 0) : 0;
          if (!latestEvent || ts > latestTs) {
            latestEvent = e;
            latestTs = ts;
          }
          const aKey = pickString(e.agent) || "default";
          const prev = byAgent.get(aKey);
          if (!prev || ts > prev.ts) {
            byAgent.set(aKey, { event: e, ts });
          }
        } catch {
          // ignore partial first line
        }
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // ignore missing file
  }
  return { byAgent, latestEvent, latestTs };
}

export function getActivitySnapshot(nowOverride = null) {
  const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
  const { byAgent: usageByAgent, latestEvent: usageEvent, latestTs: usageTs } = readRecentUsageByAgent();

  // Merge per-agent state from BOTH live hooks and usage.jsonl so multi-agent concurrency
  // (e.g., `pi` finishing while `dsh` is still running an 18-minute command) never causes false idle/finish.
  const allAgentKeys = new Set([...agentTasks.keys(), ...usageByAgent.keys()]);
  const runningAgents = [];
  let totalInflight = 0;

  for (const key of allAgentKeys) {
    const ht = agentTasks.get(key) || null;
    const ue = usageByAgent.get(key) || null;
    const hookTs = ht?.lastEventAt || 0;
    const uTs = ue?.ts || 0;

    // Expire extremely stale inflight/tool states (>30m without any signal)
    if (ht && ht.inflight > 0 && now - ht.lastEventAt > LLM_INFLIGHT_TTL_MS) {
      ht.inflight = 0;
      ht.state = "finished";
    }
    if (ht && ht.state === "running_tool" && ht.inflight === 0 && now - ht.lastEventAt > TOOL_TASK_TTL_MS) {
      ht.state = "finished";
    }

    if (ht && ht.inflight > 0) {
      totalInflight += ht.inflight;
      runningAgents.push({ key, kind: "llm", ts: hookTs, ht });
      continue;
    }

    // Decide whether hook or usage.jsonl has the fresher completion/tool signal for this agent
    if (ht && hookTs >= uTs - 1500) {
      if (ht.state === "running_tool" && now - hookTs <= TOOL_TASK_TTL_MS) {
        runningAgents.push({ key, kind: "tool", ts: hookTs, ht });
      }
    } else if (ue && ue.event) {
      const stop = String(ue.event.stop || "");
      const isToolStop = stop === "tool_use" || stop === "tool_calls" || stop === "function_call";
      if (isToolStop && now - uTs <= TOOL_TASK_TTL_MS) {
        runningAgents.push({ key, kind: "tool", ts: uTs, ue });
      }
    }
  }

  const activeTaskCount = runningAgents.length;
  const taskRunning = activeTaskCount > 0 || totalInflight > 0;
  const lastActivityAt = Math.max(activity.lastEventAt || 0, usageTs || 0);

  // Confirm task completion ONLY when ALL agents are idle/finished and stable for FINISH_SETTLE_MS
  if (taskRunning) {
    activity.pendingFinishAt = 0;
  } else if (activity.pendingFinishAt > 0 && now - activity.pendingFinishAt >= FINISH_SETTLE_MS) {
    activity.pendingFinishAt = 0;
    activity.taskFinishedSeq += 1;
    activity.taskFinishedAt = now;
    rev += 1;
  }

  let usageStatus = "idle";
  if (usageEvent && usageTs) {
    const ageSec = (now - usageTs) / 1000;
    const isUsageTool = usageEvent.stop === "tool_use" || usageEvent.stop === "tool_calls";
    if (ageSec <= 22) {
      if (Number(usageEvent.status || 0) >= 400 || usageEvent.error) {
        usageStatus = ageSec < 10 ? "failed" : "idle";
      } else if (isUsageTool) {
        usageStatus = ageSec < 8 ? "tool" : "working";
      } else if (ageSec < 3.5) {
        usageStatus = "success";
      } else if (ageSec < 14) {
        usageStatus = "waiting";
      }
    }
  }

  const runningAgentNames = runningAgents.map((r) => r.key);

  // 1) Any live inflight LLM request -> thinking / coding / working
  if (totalInflight > 0) {
    const primary = runningAgents.find((r) => r.kind === "llm")?.ht;
    const elapsedSec = (now - (primary?.startedAt || activity.requestStartedAt || now)) / 1000;
    let status = "thinking";
    if (elapsedSec >= 2.2) {
      status = (primary?.codingHint ?? activity.codingHint) ? "coding" : "working";
    }
    return {
      status,
      inflight: totalInflight,
      taskRunning: true,
      activeTaskCount,
      runningAgents: runningAgentNames,
      taskFinishedSeq: activity.taskFinishedSeq,
      taskFinishedAt: activity.taskFinishedAt,
      lastActivityAt,
      provider: primary?.provider || activity.provider || usageEvent?.provider || "",
      model: primary?.model || activity.model || usageEvent?.served || usageEvent?.model || "",
      agent: primary?.agent || activity.agent || usageEvent?.agent || "",
      source: "hook",
      hookCalls: activity.totalHookCalls,
      updatedAt: activity.lastEventAt,
    };
  }

  // 2) Any agent still executing a long tool/command -> keep pet in tool/working, NEVER idle!
  if (activeTaskCount > 0) {
    const primary = runningAgents.sort((a, b) => b.ts - a.ts)[0];
    const ageSec = (now - primary.ts) / 1000;
    return {
      status: ageSec < 8 ? "tool" : "working",
      inflight: 0,
      taskRunning: true,
      activeTaskCount,
      runningAgents: runningAgentNames,
      taskFinishedSeq: activity.taskFinishedSeq,
      taskFinishedAt: activity.taskFinishedAt,
      lastActivityAt,
      provider: primary.ht?.provider || primary.ue?.event?.provider || activity.provider || "",
      model: primary.ht?.model || primary.ue?.event?.served || activity.model || "",
      agent: primary.key !== "default" ? primary.key : (activity.agent || ""),
      source: primary.ht ? "hook" : "usage",
      hookCalls: activity.totalHookCalls,
      updatedAt: primary.ts || lastActivityAt,
    };
  }

  // 3) All agents finished -> show brief success/waiting/failed transition, then idle
  const hookAgeSec = activity.lastEventAt ? (now - activity.lastEventAt) / 1000 : Infinity;
  if (activity.hookSeen && activity.lastEventAt >= usageTs - 1500) {
    let status = "idle";
    if (activity.lastStatus === "failed") {
      if (hookAgeSec < 8) status = "failed";
    } else if (activity.lastStatus === "coding") {
      if (hookAgeSec < 3.0) status = "coding";
      else if (hookAgeSec < 6.0) status = "success";
      else if (hookAgeSec < 14) status = "waiting";
    } else if (activity.lastStatus === "success") {
      if (hookAgeSec < 3.2) status = "success";
      else if (hookAgeSec < 12) status = "waiting";
    }
    return {
      status,
      inflight: 0,
      taskRunning: false,
      activeTaskCount: 0,
      runningAgents: [],
      taskFinishedSeq: activity.taskFinishedSeq,
      taskFinishedAt: activity.taskFinishedAt,
      lastActivityAt,
      provider: activity.provider || usageEvent?.provider || "",
      model: activity.model || usageEvent?.served || usageEvent?.model || "",
      agent: activity.agent || usageEvent?.agent || "",
      source: "hook",
      hookCalls: activity.totalHookCalls,
      updatedAt: activity.lastEventAt,
    };
  }

  return {
    status: usageStatus,
    inflight: 0,
    taskRunning: false,
    activeTaskCount: 0,
    runningAgents: [],
    taskFinishedSeq: activity.taskFinishedSeq,
    taskFinishedAt: activity.taskFinishedAt,
    lastActivityAt,
    provider: usageEvent?.provider || activity.provider || "",
    model: usageEvent?.served || usageEvent?.model || activity.model || "",
    agent: usageEvent?.agent || activity.agent || "",
    source: usageEvent ? "usage" : "none",
    hookCalls: activity.totalHookCalls,
    updatedAt: usageTs || activity.lastEventAt || 0,
  };
}

// ---- Magpie Quotas & Providers ----

function findMagpieExe() {
  const candidates = [];
  if (process.env.MAGPIE_EXE) candidates.push(process.env.MAGPIE_EXE);
  if (process.platform === "win32") {
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "magpie", "magpie.com"));
      candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "magpie", "magpie.exe"));
    }
    candidates.push("magpie.com", "magpie.exe", "magpie");
  } else {
    candidates.push("magpie");
  }
  for (const c of candidates) {
    if (path.isAbsolute(c) && existsSync(c)) return c;
  }
  return process.platform === "win32" ? "magpie.com" : "magpie";
}

async function runMagpieCli(args) {
  const exe = findMagpieExe();
  try {
    const { stdout } = await execFileAsync(exe, args, {
      timeout: 12000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout || "";
  } catch {
    return "";
  }
}

export function readGatewayInfo() {
  try {
    return JSON.parse(readFileSync(path.join(MAGPIE_DIR, "gateway.json"), "utf8"));
  } catch {
    return null;
  }
}

async function fetchQuotasData() {
  const gw = readGatewayInfo();
  const addr = gw?.addr;
  if (typeof addr === "string" && /^127\.0\.0\.1:\d+$/.test(addr)) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(`http://${addr}/v1/magpie/quotas`, { signal: controller.signal });
        if (resp.ok) {
          const parsed = await resp.json();
          if (Array.isArray(parsed?.data)) return parsed.data;
          if (Array.isArray(parsed)) return parsed;
        }
      } finally {
        clearTimeout(t);
      }
    } catch {
      // fall back to CLI
    }
  }
  const out = await runMagpieCli(["quota", "--json"]);
  try {
    const parsed = JSON.parse(out || "null");
    if (Array.isArray(parsed?.data)) return parsed.data;
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return null;
}

function pct(x) {
  return typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100 ? x : null;
}

export function formatLabel(p) {
  if (p === null || p === undefined || !Number.isFinite(p)) return "?";
  return `${p === 0 ? 0 : Math.max(1, Math.round(p))}%`;
}

export function parseBalance(text) {
  if (!text) return null;
  const cleaned = String(text).trim().replace(/,/g, "");
  const m = cleaned.match(/^([$￥¥€£])?\s*(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return { sym: m[1] || "$", value: Number(m[2]) };
}

export function formatBalanceBadge(text) {
  const parsed = parseBalance(text);
  if (!parsed) return null;
  const { sym, value } = parsed;
  if (value >= 10000) return `${sym}${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${sym}${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (value >= 100) return `${sym}${Math.round(value)}`;
  if (value >= 10) return `${sym}${value.toFixed(1).replace(/\.0$/, "")}`;
  if (value > 0) return `${sym}${value.toFixed(2).replace(/0$/, "").replace(/\.$/, "")}`;
  return `${sym}0`;
}

export function hasQuotaData(row) {
  if (!row || row.off) return false;
  return (row.items || []).some((a) => (a.p !== null && a.p !== undefined) || Boolean(String(a.balance || "").trim()));
}

export function pickDisplayProvider(rows, preferred = "", pinned = "") {
  const availKeys = Object.keys(rows || {}).filter((k) => hasQuotaData(rows[k]));
  if (!availKeys.length) return preferred || "";
  if (pinned && availKeys.includes(pinned)) return pinned;
  if (preferred && availKeys.includes(preferred)) return preferred;
  const lastKey = availKeys.find((k) => rows[k].items?.some((a) => a.last));
  if (lastKey) return lastKey;
  let bestKey = "";
  let bestTs = "";
  for (const k of availKeys) {
    for (const item of rows[k].items || []) {
      const ts = String(item.lastServedAt || "");
      if (ts > bestTs) {
        bestTs = ts;
        bestKey = k;
      }
    }
  }
  return bestKey || availKeys[0];
}

function formatReset(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return ` · ${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} 重置`;
}

function readProvidersFromFiles() {
  const rows = {};
  try {
    const raw = JSON.parse(readFileSync(path.join(MAGPIE_DIR, "providers.json"), "utf8"));
    const list = Array.isArray(raw?.providers) ? raw.providers : [];
    for (const p of list) {
      const id = typeof p?.id === "string" ? p.id.trim() : "";
      if (!id) continue;
      const hasConfig = Boolean(p?.key || (Array.isArray(p?.keys) && p.keys.length) || p?.name);
      if (!hasConfig) continue;
      rows[id] = {
        id,
        name: String(p?.name || id).replace(/ custom$/, ""),
        off: Boolean(p?.off),
        items: [],
      };
    }
  } catch {
    // ignore missing or unreadable providers.json
  }

  try {
    const pluginProviders = JSON.parse(readFileSync(path.join(MAGPIE_DIR, "plugin-providers.json"), "utf8"));
    for (const p of Array.isArray(pluginProviders) ? pluginProviders : []) {
      const id = typeof p?.id === "string" ? p.id.trim() : "";
      if (!id) continue;
      if (!p?.signedIn && !rows[id]) continue;
      if (!rows[id]) {
        rows[id] = {
          id,
          name: String(p?.name || id),
          off: false,
          items: [],
        };
      } else if (!rows[id].name && p?.name) {
        rows[id].name = String(p.name);
      }
    }
  } catch {
    // ignore missing plugin-providers.json
  }
  return rows;
}

export function mergeProvidersAndQuotas(providersText, quotasData, fileRows = null) {
  const rows = {};
  if (fileRows && typeof fileRows === "object") {
    for (const [k, v] of Object.entries(fileRows)) {
      rows[k] = { id: k, name: v.name || k, off: Boolean(v.off), items: [] };
    }
  }
  for (const rawLine of String(providersText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const fields = line.split(/\s{2,}/);
    if (fields.length >= 3 && /^[\w.-]+$/.test(fields[1])) {
      rows[fields[1]] = {
        id: fields[1],
        name: fields[0].replace(/ custom$/, ""),
        off: line.includes("○ switched off"),
        items: [],
      };
    }
  }
  for (const item of Array.isArray(quotasData) ? quotasData : []) {
    const key = item?.provider;
    if (!key) continue;
    if (!rows[key]) {
      rows[key] = { id: key, name: item.name || key, off: false, items: [] };
    }
    const wins = (Array.isArray(item.windows) ? item.windows : []).filter((w) => !w?.aside);
    const nums = wins.map((w) => pct(w?.remaining)).filter((v) => v !== null);
    const p = nums.length ? Math.min(...nums) : null;
    const balance = String(item.balance || "");
    const primaryWin = wins.length
      ? wins.reduce((best, w) => {
          const bp = pct(best?.remaining);
          const wp = pct(w?.remaining);
          if (wp !== null && (bp === null || wp < bp)) return w;
          return best;
        }, wins[0])
      : null;
    const info = wins.map((w) => {
      const disp = w?.display ? ` (${w.display})` : "";
      return `${w?.name || ""} ${formatLabel(pct(w?.remaining))}${disp}${formatReset(w?.resetsAt)}`.trim();
    });
    rows[key].items.push({
      p,
      balance,
      last: Boolean(item.last),
      lastServedAt: item.lastServedAt || "",
      kind: item.kind || "",
      plan: item.plan || "",
      until: item.until || "",
      primary: primaryWin
        ? {
            name: primaryWin.name || "",
            remaining: pct(primaryWin.remaining),
            used: typeof primaryWin.used === "number" ? primaryWin.used : null,
            amount: typeof primaryWin.amount === "number" ? primaryWin.amount : null,
            limit: typeof primaryWin.limit === "number" ? primaryWin.limit : null,
            unit: primaryWin.unit || "",
            display: primaryWin.display || "",
            resetsAt: primaryWin.resetsAt || item.until || "",
          }
        : null,
      info,
      readAt: item.readAt || null,
      account: item.account || item.accountId || "",
    });
  }
  return rows;
}

export function computeCurrentPercent(row, budget) {
  const items = row?.items || [];
  if (!row || row.off || !items.length) return null;
  const item = items.length === 1 ? items[0] : items.find((a) => a.last) || items[0];
  if (!item) return null;
  if (item.p !== null && item.p !== undefined) return item.p;
  const cleaned = String(item.balance || "").replace(/,/g, "");
  const m = cleaned.match(/^[$￥¥€£]?\s*(\d+(?:\.\d+)?)$/);
  if (budget > 0 && m) {
    return Math.min(100, (Number(m[1]) / budget) * 100);
  }
  return null;
}

let quotaCache = {
  rows: {},
  note: "等待刷新",
  updatedAt: 0,
  busy: false,
};
let refreshPromise = null;
let lastQuotasCheckAt = 0;

function maybeRefreshOnMagpieQuotaFileChange() {
  const now = Date.now();
  if (now - lastQuotasCheckAt < 3000 || refreshPromise) return;
  lastQuotasCheckAt = now;
  try {
    const st = statSync(path.join(MAGPIE_DIR, "quotas.json"));
    if (st.mtimeMs > (quotaCache.updatedAt || 0) + 500) {
      refreshQuotas(true).catch(() => {});
    }
  } catch {
    // ignore missing file
  }
}

let sharedCloud = { primaryId: "", allIds: [] };

function injectSharedCloudQuota(rows, shared, cloudItem) {
  const targetId = shared?.primaryId;
  if (!cloudItem || !targetId || !rows[targetId] || rows[targetId].off) return;
  const hasNative = (rows[targetId].items || []).some(
    (a) => a.source !== "sso-cloud" && ((a.p !== null && a.p !== undefined) || Boolean(String(a.balance || "").trim())),
  );
  if (!hasNative) {
    rows[targetId].items = [structuredClone(cloudItem)];
  }
}

export async function refreshQuotas(force = false) {
  if (refreshPromise) return refreshPromise;
  const maxAge = Math.max(15, config.refresh) * 1000;
  if (!force && quotaCache.updatedAt && Date.now() - quotaCache.updatedAt < maxAge) {
    return quotaCache;
  }
  quotaCache.busy = true;
  refreshPromise = (async () => {
    try {
      const fileRows = readProvidersFromFiles();
      const [providersText, quotasData] = await Promise.all([
        Object.keys(fileRows).length ? Promise.resolve("") : runMagpieCli(["providers"]),
        fetchQuotasData(),
      ]);
      const rows = mergeProvidersAndQuotas(providersText, quotasData, fileRows);

      // Identify providers that already have native Magpie quota/balance so we never need hardcoded host exclusions
      const nativeIds = new Set(
        Object.keys(rows).filter((k) =>
          (rows[k].items || []).some((a) => (a.p !== null && a.p !== undefined) || Boolean(String(a.balance || "").trim())),
        ),
      );
      const shared = findSharedCloudProviders(MAGPIE_DIR, nativeIds);
      sharedCloud = shared;
      const cloudItem = shared.primaryId
        ? await syncCloudQuota({
            force,
            onUpdated: (freshItem) => {
              if (!freshItem) return;
              injectSharedCloudQuota(quotaCache.rows, shared, freshItem);
              rev += 1;
            },
          })
        : null;
      injectSharedCloudQuota(rows, shared, cloudItem || getCachedCloudQuota());
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const hasProviders = Object.keys(fileRows).length > 0 || Boolean(providersText);
      const note = hasProviders && quotasData !== null
        ? `${pad(now.getHours())}:${pad(now.getMinutes())} 更新`
        : quotasData !== null
          ? `${pad(now.getHours())}:${pad(now.getMinutes())} 更新 (仅额度)`
          : "部分数据不可用";
      quotaCache = {
        rows,
        note,
        updatedAt: Date.now(),
        busy: false,
      };
      rev += 1;
    } catch {
      quotaCache = {
        ...quotaCache,
        note: "读取失败",
        busy: false,
      };
    } finally {
      refreshPromise = null;
    }
    return quotaCache;
  })();
  return refreshPromise;
}

export function computeBadgeInfo(row, budget) {
  const p = computeCurrentPercent(row, budget);
  if (p !== null && p !== undefined) {
    const tone = p === 0 ? "zero" : p < 20 ? "red" : p < 50 ? "yellow" : "green";
    return { percent: p, label: formatLabel(p), tone, isBalance: false };
  }
  const items = row?.items || [];
  if (row && !row.off && items.length) {
    const item = items.length === 1 ? items[0] : items.find((a) => a.last) || items[0];
    if (item?.balance) {
      const parsed = parseBalance(item.balance);
      const short = formatBalanceBadge(item.balance);
      if (short) {
        const tone = parsed && parsed.value <= 0 ? "zero" : "green";
        return { percent: null, label: short, tone, isBalance: true, rawBalance: item.balance };
      }
    }
  }
  return { percent: null, label: "?", tone: "unknown", isBalance: false };
}

export function getFullState(desktopStatus = {}) {
  maybeRefreshOnMagpieQuotaFileChange();
  const act = getActivitySnapshot();
  const rows = quotaCache.rows || {};
  const mappedPreferred = sharedCloud.primaryId && sharedCloud.allIds.includes(act.provider)
    ? sharedCloud.primaryId
    : act.provider;
  const provider = pickDisplayProvider(rows, mappedPreferred, config.pinProvider);
  const budget = config.budgets?.[provider] || 0;
  const badge = computeBadgeInfo(rows[provider], budget);
  const activeCount = Object.keys(rows).filter((k) => hasQuotaData(rows[k])).length;

  // Detect quota depleted / recovered / low states
  const now = Date.now();
  const isDepleted = badge.tone === "zero";
  if (lastKnownDepleted && !isDepleted && badge.tone !== "unknown") {
    recoveredUntil = now + 5000;
  }
  lastKnownDepleted = isDepleted;

  let effectiveStatus = act.status || "idle";
  if (isDepleted) {
    effectiveStatus = "exhausted";
  } else if (now < recoveredUntil && effectiveStatus === "idle") {
    effectiveStatus = "recovered";
  } else if (badge.percent !== null && badge.percent > 0 && badge.percent < 20 && effectiveStatus === "idle") {
    effectiveStatus = "low_quota";
  }

  return {
    rev,
    config: getConfig(),
    skins: SKIN_NAMES,
    action: pendingAction,
    activity: {
      ...act,
      status: effectiveStatus,
      provider: act.provider || provider,
    },
    current: {
      provider,
      providerName: rows[provider]?.name || provider || "未检测到有额度供应商",
      model: act.provider === provider ? (act.model || "") : "",
      percent: badge.percent,
      label: badge.label,
      tone: badge.tone,
      isBalance: badge.isBalance,
      rawBalance: badge.rawBalance || "",
      budget,
      pinned: Boolean(config.pinProvider && config.pinProvider === provider),
    },
    quotas: {
      rows,
      count: Object.keys(rows).length,
      activeCount,
      note: quotaCache.note,
      updatedAt: quotaCache.updatedAt,
      busy: quotaCache.busy,
    },
    desktop: desktopStatus,
  };
}
