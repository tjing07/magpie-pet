import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "./state.mjs";

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST_BINARIES = {
  win32: "magpie-pet-desktop.exe",
  darwin: "magpie-pet-desktop-macos",
  linux: "magpie-pet-desktop-linux",
};
const HOST_ENGINES = {
  win32: "webview2-native",
  darwin: "wkwebview-native",
  linux: "webkitgtk-native",
};
const HOST_BINARY = HOST_BINARIES[process.platform] || "";
const NATIVE_EXE = HOST_BINARY ? path.join(PLUGIN_ROOT, "bin", HOST_BINARY) : "";
const HOST_ENGINE = HOST_ENGINES[process.platform] || "unsupported";
const PID_FILE = path.join(DATA_DIR, "desktop.pid");

let lastError = "";
let lastHeartbeatAt = 0;
let trackedPid = 0;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function readPidFile() {
  try {
    const obj = JSON.parse(readFileSync(PID_FILE, "utf8"));
    const pid = Number(obj?.pid);
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    return 0;
  }
}

function writePidFile(pid, port) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(PID_FILE, JSON.stringify({ pid, port, startedAt: Date.now() }), "utf8");
  } catch {
    // ignore
  }
}

function clearPidFile() {
  try {
    rmSync(PID_FILE, { force: true });
  } catch {
    // ignore
  }
}

export function noteDesktopHeartbeat(pid) {
  const n = Number(pid);
  if (Number.isInteger(n) && n > 0) trackedPid = n;
  lastHeartbeatAt = Date.now();
  lastError = "";
}

export function isDesktopRunning() {
  if (lastHeartbeatAt && Date.now() - lastHeartbeatAt < 5000) {
    return true;
  }
  const pid = trackedPid || readPidFile();
  if (pid && isPidAlive(pid)) {
    trackedPid = pid;
    return true;
  }
  if (pid && !isPidAlive(pid)) {
    trackedPid = 0;
    clearPidFile();
  }
  return false;
}

export function getDesktopStatus() {
  const running = isDesktopRunning();
  const nativeReady = Boolean(NATIVE_EXE) && existsSync(NATIVE_EXE);
  return {
    running,
    pid: running ? trackedPid || readPidFile() : 0,
    lastHeartbeatAt,
    engine: HOST_ENGINE,
    ready: nativeReady,
    error: lastError,
  };
}

export function startDesktop({ port, token }) {
  if (isDesktopRunning()) {
    lastError = "";
    return { ok: true, alreadyRunning: true, ...getDesktopStatus() };
  }

  if (!NATIVE_EXE || !existsSync(NATIVE_EXE)) {
    lastError = NATIVE_EXE
      ? `未找到桌面萌宠程序: ${NATIVE_EXE}`
      : `当前平台不支持桌面悬浮窗: ${process.platform}`;
    return { ok: false, ...getDesktopStatus() };
  }

  try {
    const child = spawn(NATIVE_EXE, ["--service", `http://127.0.0.1:${port}`], {
      cwd: PLUGIN_ROOT,
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        MAGPIE_PET_TOKEN: token,
        MAGPIE_PET_MANAGED: "1",
      },
    });
    child.on("error", (err) => {
      lastError = `启动桌面萌宠失败: ${err?.message || err}`;
    });
    if (child.pid) {
      trackedPid = child.pid;
      writePidFile(child.pid, port);
    }
    child.unref();
    lastError = "";
    return { ok: true, started: true, ...getDesktopStatus() };
  } catch (err) {
    lastError = `启动桌面萌宠异常: ${err?.message || err}`;
    return { ok: false, ...getDesktopStatus() };
  }
}

export function stopDesktop() {
  const pid = trackedPid || readPidFile();
  lastHeartbeatAt = 0;
  trackedPid = 0;
  clearPidFile();
  if (pid && isPidAlive(pid)) {
    setTimeout(() => {
      if (isPidAlive(pid)) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // ignore
        }
      }
    }, 1500).unref();
  }
  return { ok: true, ...getDesktopStatus() };
}
