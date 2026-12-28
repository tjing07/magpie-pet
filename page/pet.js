(() => {
  const params = new URLSearchParams(location.search);
  let token = params.get("token") || "";
  let pid = params.get("pid") || "";
  if (token) {
    try {
      sessionStorage.setItem("magpie_pet_token", token);
      if (pid) sessionStorage.setItem("magpie_pet_pid", pid);
      history.replaceState(null, "", location.pathname);
    } catch {
      // ignore
    }
  } else {
    try {
      token = sessionStorage.getItem("magpie_pet_token") || "";
      pid = sessionStorage.getItem("magpie_pet_pid") || "";
    } catch {
      // ignore
    }
  }

  const $ = (id) => document.getElementById(id);
  const stage = $("pet-stage");
  const popover = $("card-popover");
  const ctxMenu = $("ctx-menu");

  const BASE_STAGE_W = 220;
  const BASE_STAGE_H = 212;
  const BASE_COMPACT_W = 236;
  const BASE_COMPACT_H = 226;
  const SCALE_PRESETS = [
    ["80%", 80],
    ["100%", 100],
    ["130%", 130],
    ["160%", 160],
  ];

  const DEMO_ACTIONS = [
    ["散步走动 🐾", "walk"],
    ["摸摸头 ♥", "petted"],
    ["思考中", "thinking"],
    ["敲键盘", "working"],
    ["写代码", "coding"],
    ["挥手提醒", "waiting"],
    ["调用工具", "tool"],
    ["任务成功", "success"],
    ["任务失败", "failed"],
    ["额度较低", "low_quota"],
    ["躺平睡觉", "exhausted"],
    ["额度恢复", "recovered"],
    ["恢复空闲", "idle"],
  ];

  function postHost(msg) {
    const raw = JSON.stringify(msg);
    try {
      // WebView2 (Windows), WKWebView (macOS) and WebKitGTK (Linux) message bridges.
      if (window.chrome?.webview?.postMessage) window.chrome.webview.postMessage(raw);
      else if (window.webkit?.messageHandlers?.magpiePet) window.webkit.messageHandlers.magpiePet.postMessage(raw);
      else window.__magpiePetPost?.(raw);
    } catch {
      // running in normal browser preview
    }
  }

  async function api(path, body = null) {
    const resp = await fetch(path, {
      method: body !== null ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Magpie-Pet-Token": token,
      },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  const rig = new window.CatRig(stage, { skin: 0, badgeText: "?", badgeTone: "unknown" });

  let state = null;
  let cardOpen = false;
  let ctxOpen = false;
  let cardOpenedAt = 0;
  let overPet = false;
  let overCard = false;
  let autoHideTimer = null;
  let lastActionSeq = -1;
  let overrideState = "";
  let overrideUntil = 0;
  let lastSyncOk = Date.now();
  let initializedPos = false;
  let lastTop = null;
  let lastScale = 100;
  let appliedScale = false;
  let lastResetPosKey = "";
  let initialAssetVersion = "";

  // ---- Desktop Horizontal Walking Controller ----
  let walkActive = false;
  let walkTimer = null;
  let walkDir = -1; // -1: left, +1: right
  let walkPhase = 0; // 0: outbound to far side, 1: returning to exact origin
  let walkStartX = 0;
  let walkStartY = 0;
  let walkStartCenterX = 0;
  let walkStartBottomY = 0;
  let walkStartScale = 100;
  let walkTurnX = 24;
  let walkManual = false;
  let walkX = 0;
  let walkY = 0;
  let walkLastTick = 0;
  let walkHasPos = false;
  let idleSince = Date.now();
  let nextAutoWalkAt = Date.now() + 60000;
  let lastTaskFinishedSeq = -1;
  let lastFinishWalkAt = 0;

  // Size of the monitor the pet currently sits on, in logical (CSS) pixels, as reported by the
  // host. Pet coordinates are relative to that monitor's top-left corner, so walking stays on
  // the display the pet is on, even with several monitors of different sizes or scales.
  let hostScreen = null;
  window.__onHostDisplay = (sw, sh, mx, my) => {
    const w = Number(sw);
    const h = Number(sh);
    if (w > 0 && h > 0) hostScreen = { sw: w, sh: h, mx: Number(mx) || 0, my: Number(my) || 0 };
  };

  function getScreenBounds(winW, winH) {
    const sw = hostScreen?.sw || Number(window.screen?.width) || 1920;
    const sh = hostScreen?.sh || Number(window.screen?.height) || 1080;
    return {
      sw,
      sh,
      maxX: Math.max(0, sw - winW),
      maxY: Math.max(0, sh - winH - 36),
    };
  }

  function getDefaultPos() {
    const { winW, winH } = getCompactSize();
    const { sw, sh } = getScreenBounds(winW, winH);
    return [Math.max(0, sw - winW - 28), Math.max(0, sh - winH - 64)];
  }

  function syncCurrentPosFromConfig(pos) {
    if (Array.isArray(pos) && pos.length === 2) {
      walkX = Math.round(Number(pos[0]) || 0);
      walkY = Math.round(Number(pos[1]) || 0);
      walkHasPos = true;
    } else if (!walkHasPos) {
      const [dx, dy] = getDefaultPos();
      walkX = dx;
      walkY = dy;
      walkHasPos = true;
    }
  }

  function readLiveOriginPos() {
    // The host reports the live window position through __onHostMoved (and answers `hello` on
    // load). window.screenX/screenY are virtual-screen coordinates across all monitors, which
    // do not match the monitor-relative numbers the host expects back, so they are not used.
    if (!walkHasPos) syncCurrentPosFromConfig(state?.config?.pos);
    return [Math.round(walkX), Math.round(walkY)];
  }

  function getReturnTargetPos() {
    const { winW, winH } = getCompactSize();
    const { maxX, maxY } = getScreenBounds(winW, winH);
    if (lastScale === walkStartScale) {
      return [
        Math.max(0, Math.min(maxX, Math.round(walkStartX))),
        Math.max(0, Math.min(maxY, Math.round(walkStartY))),
      ];
    }
    // If scaled mid-walk, preserve the same bottom-center anchor within screen bounds
    const tx = Math.max(0, Math.min(maxX, Math.round(walkStartCenterX - winW / 2)));
    const ty = Math.max(0, Math.min(maxY, Math.round(walkStartBottomY - winH)));
    return [tx, ty];
  }

  function stopWalk(savePos = false) {
    if (!walkActive && !walkTimer) return;
    walkActive = false;
    walkManual = false;
    if (walkTimer) {
      clearInterval(walkTimer);
      walkTimer = null;
    }
    rig.setFacing(-1);
    if (overrideState === "walk") {
      overrideState = "";
      overrideUntil = 0;
    }
    applyRigState();
    idleSince = Date.now();
    nextAutoWalkAt = Date.now() + 28000 + Math.random() * 18000;
    if (savePos && walkHasPos) {
      api("/api/pet-sync", { pid: Number(pid) || undefined, pos: [Math.round(walkX), Math.round(walkY)] }).catch(() => {});
    }
  }

  function startWalk(isManual = true) {
    if (cardOpen) closeCard();
    if (ctxOpen) closeCtx();
    const [originX, originY] = readLiveOriginPos();
    const { winW, winH } = getCompactSize();
    const { maxX, maxY } = getScreenBounds(winW, winH);

    // Record exact starting coordinates (never overwritten during the walk)
    walkStartX = Math.max(0, Math.min(maxX, originX));
    walkStartY = Math.max(0, Math.min(maxY, originY));
    walkStartCenterX = walkStartX + winW / 2;
    walkStartBottomY = walkStartY + winH;
    walkStartScale = lastScale;

    walkX = walkStartX;
    walkY = walkStartY;
    walkHasPos = true;

    const marginX = 24;
    const leftBound = Math.min(marginX, maxX);
    const rightBound = Math.max(leftBound, maxX - marginX);
    const midX = (leftBound + rightBound) / 2;

    // Walk toward the farther side of the screen, then turn around and return to exact origin
    if (walkStartX >= midX) {
      walkDir = -1;
      walkTurnX = leftBound;
    } else {
      walkDir = 1;
      walkTurnX = rightBound;
    }
    // Ensure a meaningful outbound travel distance even if started near center
    if (Math.abs(walkTurnX - walkStartX) < 120) {
      walkDir = -walkDir;
      walkTurnX = walkDir < 0 ? leftBound : rightBound;
    }

    walkPhase = 0;
    walkManual = Boolean(isManual);
    walkActive = true;
    walkLastTick = performance.now();
    overrideState = "walk";
    overrideUntil = Date.now() + 60000;
    rig.setFacing(walkDir);
    applyRigState();

    if (walkTimer) clearInterval(walkTimer);
    walkTimer = setInterval(() => {
      if (!walkActive) return;
      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.01, (now - walkLastTick) / 1000));
      walkLastTick = now;

      const { winW: curW, winH: curH } = getCompactSize();
      const { maxX: curMaxX, maxY: curMaxY } = getScreenBounds(curW, curH);
      const [retX, retY] = getReturnTargetPos();

      // Keep Y aligned with origin (adjusting smoothly if scaled mid-walk)
      walkY = Math.max(0, Math.min(curMaxY, retY));

      const speed = 150; // smooth ~150 logical px/s stroll
      walkX += walkDir * speed * dt;
      overrideUntil = Date.now() + 5000;

      if (walkPhase === 0) {
        const turnX = Math.max(0, Math.min(curMaxX, walkTurnX));
        if ((walkDir < 0 && walkX <= turnX) || (walkDir > 0 && walkX >= turnX)) {
          walkX = turnX;
          walkDir = retX >= walkX ? 1 : -1;
          walkPhase = 1;
          rig.setFacing(walkDir);
        }
      } else {
        if ((walkDir < 0 && walkX <= retX) || (walkDir > 0 && walkX >= retX)) {
          walkX = retX;
          walkY = retY;
          postHost({ type: "move", x: retX, y: retY });
          stopWalk(true);
          return;
        }
      }

      const clampedX = Math.max(0, Math.min(curMaxX, Math.round(walkX)));
      postHost({ type: "move", x: clampedX, y: Math.round(walkY) });
    }, 33);
  }

  function getCompactSize(scale = lastScale) {
    const s = Math.max(60, Math.min(200, Math.round(Number(scale) || 100))) / 100;
    return {
      stageW: Math.round(BASE_STAGE_W * s),
      stageH: Math.round(BASE_STAGE_H * s),
      winW: Math.max(124, Math.round(BASE_COMPACT_W * s)),
      winH: Math.max(124, Math.round(BASE_COMPACT_H * s)),
    };
  }

  function applyScale(nextScale, shouldResize = true) {
    const s = Math.max(60, Math.min(200, Math.round(Number(nextScale) || 100)));
    const changed = !appliedScale || s !== lastScale;
    lastScale = s;
    appliedScale = true;
    const { stageW, stageH } = getCompactSize(s);
    document.documentElement.style.setProperty("--pet-w", `${stageW}px`);
    document.documentElement.style.setProperty("--pet-h", `${stageH}px`);
    if (changed && shouldResize) {
      resizeWindowForPanel();
    }
  }

  function cancelAutoHide() {
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
  }

  function scheduleAutoHide(delayMs = 380) {
    if (!cardOpen) return;
    if (Date.now() - cardOpenedAt < 200) return;
    cancelAutoHide();
    autoHideTimer = setTimeout(() => {
      autoHideTimer = null;
      if (cardOpen && !overPet && !overCard) {
        closeCard();
      }
    }, delayMs);
  }

  // Global cursor eye tracking + reliable outside-window detection bridged from Go host
  window.__setGlobalGaze = (nx, ny, inside) => {
    rig.setGaze(nx, ny);
    if (inside === false) {
      overPet = false;
      overCard = false;
      if (cardOpen) scheduleAutoHide(320);
      if (ctxOpen) closeCtx();
    } else if (inside === true && cardOpen && (overPet || overCard)) {
      cancelAutoHide();
    }
  };

  // Host moved callback after native drag
  window.__onHostMoved = (x, y, w, h) => {
    // Save compact bottom-anchor coordinate so restoring keeps kitten at the same spot
    const { winW, winH } = getCompactSize();
    const compactX = Math.round(x + (w - winW) / 2);
    const compactY = Math.round(y + h - winH);
    walkX = compactX;
    walkY = compactY;
    walkHasPos = true;
    // The host's first report (answering `hello`) describes its own default placement; keep it
    // out of the saved config so the position restore below is not overwritten before it runs.
    if (!initializedPos) return;
    const screen = hostScreen ? [hostScreen.mx, hostScreen.my] : undefined;
    api("/api/pet-sync", { pid: Number(pid) || undefined, pos: [compactX, compactY], screen }).catch(() => {});
  };

  // Ask the host for the current monitor size and window position (it answers with
  // __onHostDisplay and __onHostMoved).
  postHost({ type: "hello" });

  function resizeWindowForPanel() {
    const { winW, winH } = getCompactSize();
    if (cardOpen) {
      requestAnimationFrame(() => {
        const panelH = Math.ceil(popover.getBoundingClientRect().height || 340);
        const totalW = Math.max(350, winW);
        const totalH = Math.min(820, panelH + winH + 10);
        postHost({ type: "resize", width: totalW, height: totalH, anchorBottom: true });
      });
    } else if (ctxOpen) {
      requestAnimationFrame(() => {
        const menuH = Math.ceil(ctxMenu.getBoundingClientRect().height || 260);
        const totalW = Math.max(292, winW);
        const totalH = Math.min(820, menuH + winH + 12);
        postHost({ type: "resize", width: totalW, height: totalH, anchorBottom: true });
      });
    } else {
      postHost({ type: "resize", width: winW, height: winH, anchorBottom: true });
    }
  }

  function openCard() {
    if (walkActive) stopWalk(true);
    ctxOpen = false;
    ctxMenu.hidden = true;
    cardOpen = true;
    cardOpenedAt = Date.now();
    cancelAutoHide();
    popover.hidden = false;
    renderCard();
    resizeWindowForPanel();
    // Sync latest quota snapshot immediately if cache is older than 8s so badge & detail stay identical
    const updatedAt = Number(state?.quotas?.updatedAt || 0);
    if (!updatedAt || Date.now() - updatedAt > 8000) {
      api("/api/refresh", {})
        .then((fresh) => {
          state = fresh;
          applyRigState();
          if (cardOpen) {
            renderCard();
            resizeWindowForPanel();
          }
        })
        .catch(() => {});
    }
  }

  function closeCard() {
    cancelAutoHide();
    if (!cardOpen) return;
    cardOpen = false;
    overCard = false;
    popover.hidden = true;
    resizeWindowForPanel();
  }

  function openCtx() {
    if (walkActive) stopWalk(true);
    cardOpen = false;
    popover.hidden = true;
    ctxOpen = true;
    ctxMenu.hidden = false;
    renderCtx();
    resizeWindowForPanel();
  }

  function closeCtx() {
    if (!ctxOpen) return;
    ctxOpen = false;
    ctxMenu.hidden = true;
    resizeWindowForPanel();
  }

  function triggerPreview(name, ms = 4800) {
    if (name === "walk") {
      startWalk(true);
      return;
    }
    if (walkActive) stopWalk(true);
    if (name === "idle") {
      overrideState = "";
      overrideUntil = 0;
    } else {
      overrideState = name;
      overrideUntil = Date.now() + ms;
    }
    applyRigState();
    if (cardOpen) renderCard();
  }

  function effectivePetStatus() {
    if (overrideState && Date.now() < overrideUntil) return overrideState;
    if (overrideState) overrideState = "";
    return state?.activity?.status || "idle";
  }

  function applyRigState() {
    if (!state) return;
    const cfg = state.config || {};
    const cur = state.current || {};
    rig.setSkin(cfg.skin || 0);
    rig.setBadge(cur.label || "?", cur.tone || "unknown");
    rig.setState(effectivePetStatus());
  }

  function fmtNum(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "";
    const n = Number(v);
    if (Math.abs(n - Math.round(n)) < 1e-6) return Math.round(n).toLocaleString("en-US");
    return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  function fmtCountdown(iso, prefix = "重置") {
    if (!iso) return "";
    const ms = Date.parse(iso) - Date.now();
    if (!Number.isFinite(ms)) return "";
    if (ms <= 0) return `${prefix} 即将到来`;
    const secs = Math.floor(ms / 1000);
    const days = Math.floor(secs / 86400);
    const hours = Math.floor((secs % 86400) / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    if (days > 0) return `${prefix} ${days}天${hours}h`;
    if (hours > 0) return `${prefix} ${hours}h${mins}m`;
    return `${prefix} ${Math.max(1, mins)}m`;
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function unitCN(u) {
    const s = String(u || "").toLowerCase();
    if (s === "credit" || s === "credits") return "积分";
    if (s === "request" || s === "requests") return "次";
    return u || "";
  }

  function parseBal(str) {
    const m = String(str || "").trim().replace(/,/g, "").match(/^([$￥¥€£])?\s*(\d+(?:\.\d+)?)$/);
    return m ? { sym: m[1] || "$", val: Number(m[2]) } : null;
  }

  function formatPctInt(p) {
    if (p === null || p === undefined || !Number.isFinite(Number(p))) return null;
    const n = Number(p);
    return n === 0 ? 0 : Math.max(1, Math.round(n));
  }

  function hasQuota(row) {
    if (!row || row.off) return false;
    return (row.items || []).some((a) => (a.p !== null && a.p !== undefined) || Boolean(String(a.balance || "").trim()));
  }

  function renderCard() {
    if (!state || !cardOpen) return;
    const rows = state.quotas?.rows || {};
    const activeKey = state.current?.provider || "";
    const pinnedKey = state.config?.pinProvider || "";
    const budgets = state.config?.budgets || {};
    const activeModel = state.current?.model || "";

    const keys = Object.keys(rows)
      .filter((k) => hasQuota(rows[k]))
      .sort((a, b) => (a === activeKey ? -1 : b === activeKey ? 1 : 0));

    $("card-title-text").textContent = `Magpie 额度 · ${keys.length} 家`;

    const list = $("card-list");
    list.innerHTML = "";
    if (!keys.length) {
      list.innerHTML = `<div class="q-empty">暂无可用额度数据</div>`;
      return;
    }

    for (const key of keys) {
      const row = rows[key];
      const isActive = key === activeKey;
      const isPinned = key === pinnedKey;
      const items = row.items || [];
      const item = items.length === 1 ? items[0] : items.find((i) => i.last) || items[0] || {};
      const pri = item.primary || null;
      const budget = Number(budgets[key] || 0);

      let pct = item.p;
      const bal = parseBal(item.balance);
      if ((pct === null || pct === undefined) && bal && budget > 0) {
        pct = Math.min(100, (bal.val / budget) * 100);
      }

      const remPctInt = formatPctInt(pct);
      const usedPctInt = remPctInt !== null ? Math.max(0, 100 - remPctInt) : null;

      let health = "ok";
      if (pct !== null && pct !== undefined) {
        health = pct <= 0 ? "zero" : pct < 20 ? "low" : pct < 50 ? "mid" : "ok";
      } else if (bal && bal.val <= 0) {
        health = "zero";
      }

      let bigVal = "—";
      let subVal = "";
      let usedText = "";
      let ratio = 100;
      if (pri && pri.limit > 0) {
        const limit = Number(pri.limit);
        const usedAmt = pri.amount !== null && pri.amount !== undefined
          ? Number(pri.amount)
          : pri.remaining !== null && pri.remaining !== undefined
            ? limit * (1 - Number(pri.remaining) / 100)
            : 0;
        const remAmt = Math.max(0, limit - usedAmt);
        const effectiveRemPct = remPctInt !== null ? remPctInt : formatPctInt((remAmt / limit) * 100);
        const effectiveUsedPct = Math.max(0, 100 - effectiveRemPct);
        bigVal = `剩余 ${effectiveRemPct}%`;
        subVal = `${fmtNum(remAmt)} ${unitCN(pri.unit)}`.trim();
        usedText = `已用 ${effectiveUsedPct}% (${fmtNum(usedAmt)}/${fmtNum(limit)})`;
        ratio = effectiveRemPct;
      } else if (bal) {
        if (budget > 0 && remPctInt !== null) {
          bigVal = `剩余 ${remPctInt}%`;
          subVal = `${bal.sym}${fmtNum(bal.val)}`;
          usedText = `已用 ${usedPctInt}%`;
          ratio = remPctInt;
        } else {
          bigVal = `${bal.sym}${fmtNum(bal.val)}`;
          usedText = isActive ? "当前吊牌展示" : "点击设为吊牌";
          ratio = bal.val > 0 ? 100 : 0;
        }
      } else if (remPctInt !== null) {
        bigVal = `剩余 ${remPctInt}%`;
        usedText = `已用 ${usedPctInt}%`;
        ratio = remPctInt;
      }

      let pill = "";
      if (pri?.resetsAt) {
        const pref = pri.resetsAt === item.until && item.until ? "到期" : "重置";
        pill = fmtCountdown(pri.resetsAt, pref);
      } else if (item.until) {
        pill = fmtCountdown(item.until, "到期");
      }
      if (!pill) pill = isPinned ? "吊牌固定" : isActive ? "当前" : "余额可用";

      const metaParts = [];
      if (pri?.name) metaParts.push(pri.name);
      if (isActive && activeModel) metaParts.push(activeModel);
      const upd = fmtTime(item.readAt);
      if (upd) metaParts.push(`更新 ${upd}`);

      const card = document.createElement("div");
      card.className = `q-card${isActive ? " active" : ""}`;
      card.innerHTML = `
        <div class="q-row1">
          <div class="q-name">${isActive ? '<span class="q-dot"></span>' : ""}<span class="q-title-txt"></span>${isActive ? '<span class="q-active-tag">徽章</span>' : ""}</div>
          <span class="q-pill ${health}"></span>
        </div>
        <div class="q-row2">
          <div><span class="q-big ${health}"></span>${subVal ? '<span class="q-subval"></span>' : ""}</div>
          <span class="q-used"></span>
        </div>
        <div class="q-bar ${health}"><div class="q-bar-fill ${health}" style="width:${Math.max(ratio > 0 ? 4 : 0, Math.round(ratio))}%"></div></div>
        <div class="q-meta"></div>
      `;
      card.querySelector(".q-title-txt").textContent = row.name || key;
      card.querySelector(".q-pill").textContent = pill;
      card.querySelector(".q-big").textContent = bigVal;
      if (subVal) card.querySelector(".q-subval").textContent = subVal;
      card.querySelector(".q-used").textContent = usedText;
      card.querySelector(".q-meta").textContent = metaParts.join(" · ") || "点击切换小老虎吊牌";

      card.addEventListener("click", async () => {
        const nextPin = isPinned ? "" : key;
        try {
          state = await api("/api/pet-sync", { pid: Number(pid) || undefined, pinProvider: nextPin });
          applyRigState();
          renderCard();
        } catch {
          // ignore
        }
      });
      list.appendChild(card);
    }
  }

  function renderCtx() {
    if (!state || !ctxOpen) return;
    const cfg = state.config || {};
    const skins = state.skins || window.CAT_PALETTES.map((p) => p.name);
    const skinsEl = $("ctx-skins");
    skinsEl.innerHTML = "";
    skins.forEach((name, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ctx-btn${idx === (cfg.skin || 0) ? " active" : ""}`;
      btn.textContent = name;
      btn.addEventListener("click", async () => {
        closeCtx();
        rig.setSkin(idx);
        triggerPreview("success", 1800);
        try {
          state = await api("/api/pet-sync", { pid: Number(pid) || undefined, skin: idx });
          applyRigState();
        } catch {
          // ignore
        }
      });
      skinsEl.appendChild(btn);
    });

    const scalesEl = $("ctx-scales");
    if (scalesEl) {
      scalesEl.innerHTML = "";
      const curScale = Math.max(60, Math.min(200, Math.round(Number(cfg.scale) || 100)));
      SCALE_PRESETS.forEach(([label, val]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `ctx-btn${val === curScale ? " active" : ""}`;
        btn.textContent = label;
        btn.addEventListener("click", async () => {
          closeCtx();
          applyScale(val, true);
          try {
            state = await api("/api/pet-sync", { pid: Number(pid) || undefined, scale: val });
            applyRigState();
          } catch {
            // ignore
          }
        });
        scalesEl.appendChild(btn);
      });
    }

    const actsEl = $("ctx-actions");
    actsEl.innerHTML = "";
    DEMO_ACTIONS.forEach(([label, key]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctx-btn";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        closeCtx();
        triggerPreview(key, 4800);
      });
      actsEl.appendChild(btn);
    });

    $("ctx-top").textContent = cfg.top === false ? "置顶: 关" : "置顶: 开";
    const awBtn = $("ctx-autowalk");
    if (awBtn) {
      awBtn.textContent = cfg.autoWalk ? "自动走动: 开" : "自动走动: 关";
      awBtn.classList.toggle("active", Boolean(cfg.autoWalk));
    }
  }

  // ---- Interactive Mouse Gestures on the 60 FPS Cat ----
  let downPos = null;
  let dragged = false;
  let clickTimer = null;
  let petLastX = null;
  let petDir = 0;
  let petFlips = 0;
  let petTs = 0;

  stage.addEventListener("mouseenter", () => {
    overPet = true;
    cancelAutoHide();
    rig.setHover(true);
  });

  stage.addEventListener("mouseleave", () => {
    overPet = false;
    rig.setHover(false);
    petLastX = null;
    petFlips = 0;
    if (cardOpen && !overCard) scheduleAutoHide(380);
  });

  popover.addEventListener("mouseenter", () => {
    overCard = true;
    cancelAutoHide();
  });

  popover.addEventListener("mouseleave", () => {
    overCard = false;
    if (cardOpen && !overPet) scheduleAutoHide(380);
  });

  document.addEventListener("mouseleave", () => {
    overPet = false;
    overCard = false;
    if (cardOpen) scheduleAutoHide(320);
  });

  window.addEventListener("blur", () => {
    overPet = false;
    overCard = false;
    if (cardOpen) closeCard();
    if (ctxOpen) closeCtx();
  });

  stage.addEventListener("mousemove", (e) => {
    const rect = stage.getBoundingClientRect();
    const rx = e.clientX - rect.left;
    const ry = e.clientY - rect.top;

    // Local cursor gaze when hovering directly over the kitten
    const gx = (rx - rect.width / 2) / (rect.width / 2);
    const gy = (ry - rect.height * 0.45) / (rect.height / 2);
    rig.setGaze(gx, gy);

    // If left mouse held and moved >= 5px, hand off to native Win32 smooth drag!
    if (downPos && (e.buttons & 1)) {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) >= 5) {
        dragged = true;
        downPos = null;
        if (walkActive) stopWalk(false);
        if (cardOpen) closeCard();
        if (ctxOpen) closeCtx();
        postHost({ type: "drag" });
        return;
      }
    }

    // Head-petting gesture detection on the upper ~62% of the tiger (ignored while walking)
    const now = Date.now();
    if (!walkActive && ry < rect.height * 0.62) {
      if (now - petTs > 1500) {
        petFlips = 0;
        petDir = 0;
        petLastX = rx;
        petTs = now;
      } else if (petLastX !== null) {
        const dx = rx - petLastX;
        if (Math.abs(dx) >= 13) {
          const dir = dx > 0 ? 1 : -1;
          if (petDir && dir !== petDir) petFlips += 1;
          petDir = dir;
          petLastX = rx;
          petTs = now;
          if (petFlips >= 2 && overrideState !== "petted") {
            petFlips = 0;
            triggerPreview("petted", 3200);
          }
        }
      }
    }
  });

  stage.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    downPos = { x: e.clientX, y: e.clientY };
    dragged = false;
  });

  stage.addEventListener("mouseup", (e) => {
    if (e.button !== 0) return;
    if (dragged) {
      dragged = false;
      downPos = null;
      return;
    }
    downPos = null;
    if (ctxOpen) {
      closeCtx();
      return;
    }
    if (clickTimer) clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      clickTimer = null;
      rig.poke();
      if (cardOpen) closeCard();
      else openCard();
    }, 200);
  });

  stage.addEventListener("dblclick", (e) => {
    e.preventDefault();
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
    }
    rig.poke();
    triggerPreview("success", 2200);
  });

  stage.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (ctxOpen) closeCtx();
    else openCtx();
  });

  // Card & Context Menu Buttons
  $("btn-card-close").addEventListener("click", closeCard);
  $("btn-card-refresh").addEventListener("click", async () => {
    const btn = $("btn-card-refresh");
    btn.textContent = "…";
    try {
      state = await api("/api/refresh", {});
      applyRigState();
      renderCard();
    } catch {
      // ignore
    } finally {
      btn.textContent = "刷新";
    }
  });

  const ctxAutoWalkBtn = $("ctx-autowalk");
  if (ctxAutoWalkBtn) {
    ctxAutoWalkBtn.addEventListener("click", async () => {
      const nextAuto = !Boolean(state?.config?.autoWalk);
      closeCtx();
      if (!nextAuto && walkActive) stopWalk(true);
      try {
        state = await api("/api/pet-sync", { pid: Number(pid) || undefined, autoWalk: nextAuto });
        applyRigState();
      } catch {
        // ignore
      }
    });
  }

  $("ctx-top").addEventListener("click", async () => {
    const nextTop = state?.config?.top === false;
    closeCtx();
    postHost({ type: "top", top: nextTop });
    try {
      state = await api("/api/pet-sync", { pid: Number(pid) || undefined, top: nextTop });
    } catch {
      // ignore
    }
  });

  $("ctx-quit").addEventListener("click", async () => {
    closeCtx();
    try {
      await api("/api/pet-sync", { pid: Number(pid) || undefined, desktopEnabled: false });
    } catch {
      // ignore
    }
    postHost({ type: "quit" });
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (cardOpen) closeCard();
      if (ctxOpen) closeCtx();
    }
  });

  // ---- Service Sync Loop ----
  async function pollState() {
    try {
      const qs = pid ? `?pid=${encodeURIComponent(pid)}` : "";
      const next = await api(`/api/pet-state${qs}`);
      lastSyncOk = Date.now();
      if (next.assetVersion) {
        if (!initialAssetVersion) {
          initialAssetVersion = next.assetVersion;
        } else if (next.assetVersion !== initialAssetVersion) {
          location.reload();
          return;
        }
      }
      state = next;

      const cfg = next.config || {};
      if (cfg.desktopEnabled === false) {
        postHost({ type: "quit" });
        return;
      }

      if (lastTop !== Boolean(cfg.top)) {
        lastTop = Boolean(cfg.top);
        postHost({ type: "top", top: lastTop });
      }

      applyScale(cfg.scale !== undefined ? cfg.scale : 100, true);

      // Apply saved position once on launch, or reset when sidebar asks for reset-pos
      const posKey = Array.isArray(cfg.pos) ? cfg.pos.join(",") : "null";
      if (!initializedPos) {
        initializedPos = true;
        lastResetPosKey = posKey;
        syncCurrentPosFromConfig(cfg.pos);
        if (Array.isArray(cfg.pos) && cfg.pos.length === 2) {
          // Place on the monitor the position was saved on (falls back to the current one).
          postHost({ type: "place", x: cfg.pos[0], y: cfg.pos[1], screen: Array.isArray(cfg.screen) ? cfg.screen : null });
        }
      } else if (posKey === "null" && lastResetPosKey !== "null") {
        lastResetPosKey = posKey;
        if (walkActive) stopWalk(false);
        const [dx, dy] = getDefaultPos();
        walkX = dx;
        walkY = dy;
        walkHasPos = true;
        postHost({ type: "reset-pos" });
      } else if (posKey !== "null") {
        lastResetPosKey = posKey;
        if (!walkActive) syncCurrentPosFromConfig(cfg.pos);
      }

      const act = next.action || {};
      const seq = Number(act.seq || 0);
      if (lastActionSeq === -1) {
        lastActionSeq = seq;
      } else if (seq > lastActionSeq) {
        lastActionSeq = seq;
        if (act.name) triggerPreview(act.name, 4800);
      }

      // 1) Task-finished walk reminder: trigger ONE round-trip walk when ALL Magpie agents finish
      //    and settle cleanly (never fires on boot, never fires while another agent is still running).
      const activityInfo = next.activity || {};
      const finSeq = Number(activityInfo.taskFinishedSeq || 0);
      const finAt = Number(activityInfo.taskFinishedAt || 0);
      const activeTasks = Number(activityInfo.activeTaskCount || 0);
      const isTaskBusy = Boolean(
        Number(activityInfo.inflight || 0) > 0 ||
        activeTasks > 0 ||
        activityInfo.taskRunning ||
        (activityInfo.status && activityInfo.status !== "idle")
      );
      if (lastTaskFinishedSeq === -1) {
        lastTaskFinishedSeq = finSeq;
      } else if (finSeq > lastTaskFinishedSeq) {
        lastTaskFinishedSeq = finSeq;
        const freshFinish = !finAt || Date.now() - finAt < 15000;
        const canFinishWalk =
          cfg.walkOnFinish !== false &&
          freshFinish &&
          !walkActive &&
          !cardOpen &&
          !ctxOpen &&
          !dragged &&
          !activityInfo.taskRunning &&
          activeTasks === 0 &&
          Number(activityInfo.inflight || 0) === 0 &&
          Date.now() - lastFinishWalkAt > 12000;
        if (canFinishWalk) {
          lastFinishWalkAt = Date.now();
          startWalk(true);
        }
      }

      // 2) Idle auto-walk: strictly prohibited whenever any agent task is running (including
      //    multi-minute tool/command execution up to 30m), inflight > 0, or activity occurred within 90s.
      const lastActAt = Number(activityInfo.lastActivityAt || 0);
      const quietMs = lastActAt ? Date.now() - lastActAt : Infinity;
      if (isTaskBusy || quietMs < 90000) {
        idleSince = Date.now();
        if (walkActive && !walkManual && walkPhase === 0) {
          const [retX] = getReturnTargetPos();
          walkDir = retX >= walkX ? 1 : -1;
          walkPhase = 1;
          rig.setFacing(walkDir);
        }
      } else if (
        cfg.autoWalk &&
        !walkActive &&
        !cardOpen &&
        !ctxOpen &&
        !overrideState &&
        Date.now() >= nextAutoWalkAt &&
        Date.now() - idleSince >= 30000
      ) {
        startWalk(false);
      }

      applyRigState();
      if (cardOpen) renderCard();
      if (ctxOpen) renderCtx();
    } catch {
      if (Date.now() - lastSyncOk > 18000) {
        postHost({ type: "quit" });
        return;
      }
    }
    setTimeout(pollState, 750);
  }

  pollState();
})();
