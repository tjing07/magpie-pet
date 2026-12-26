(() => {
  const token = document.querySelector('meta[name="magpie-pet-token"]')?.content || "";
  const bootId = document.querySelector('meta[name="magpie-pet-boot"]')?.content || "";
  const themeParam = new URLSearchParams(location.search).get("theme");
  if (themeParam === "dark" || themeParam === "light") {
    document.documentElement.dataset.theme = themeParam;
  }

  const $ = (id) => document.getElementById(id);
  const STATUS_TEXT = {
    idle: "空闲",
    walk: "散步走动",
    blink: "眨眼",
    thinking: "思考中…",
    working: "执行任务",
    coding: "生成代码",
    waiting: "等待输入",
    tool: "调用工具",
    success: "任务成功",
    failed: "任务失败",
    low_quota: "额度较低",
    exhausted: "额度耗尽",
    recovered: "额度恢复",
    petted: "被摸摸头 ♥",
  };

  const STATE_TO_POSE = {
    idle: "idle",
    walk: "walk",
    blink: "blink",
    thinking: "thinking",
    working: "working",
    coding: "coding",
    waiting: "waiting",
    tool: "tool",
    success: "success",
    failed: "failed",
    low_quota: "low_quota",
    exhausted: "exhausted",
    recovered: "success",
    petted: "petted",
  };

  let state = null;
  let polling = null;
  let showAllProviders = false;
  let localPreviewState = "";
  let localPreviewTimer = null;
  let scaleDragging = false;
  let scaleSaveTimer = null;

  function updateScaleUI(scale) {
    const s = Math.max(60, Math.min(200, Math.round(Number(scale) || 100)));
    const w = Math.round((220 * s) / 100);
    const h = Math.round((212 * s) / 100);
    const valEl = $("scale-val");
    if (valEl) valEl.textContent = `${s}%`;
    const descEl = $("scale-desc");
    if (descEl) descEl.textContent = `当前 ${s}%（${w} × ${h} px）· 修改后即时同步给桌宠`;
    document.querySelectorAll("#scale-presets [data-scale]").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.getAttribute("data-scale")) === s);
    });
  }

  async function saveScale(val) {
    const s = Math.max(60, Math.min(200, Math.round(Number(val) || 100)));
    updateScaleUI(s);
    try {
      state = await api("api/config", {
        method: "POST",
        body: JSON.stringify({ scale: s }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  }

  const previewRig = $("pet-rig-host") && window.CatRig
    ? new window.CatRig($("pet-rig-host"), { skin: 0, badgeText: "?", badgeTone: "unknown" })
    : null;

  if (previewRig) {
    const wrap = $("pet-avatar-wrap");
    wrap.addEventListener("mousemove", (e) => {
      const r = wrap.getBoundingClientRect();
      previewRig.setGaze((e.clientX - r.left - r.width / 2) / (r.width / 2), (e.clientY - r.top - r.height * 0.45) / (r.height / 2));
    });
    wrap.addEventListener("mouseleave", () => previewRig.setGaze(0, 0));
    wrap.addEventListener("click", () => previewRig.poke());
  }

  async function api(path, options = {}) {
    const resp = await fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        "X-Magpie-Pet-Token": token,
        ...(options.headers || {}),
      },
    });
    if (resp.status === 403) {
      // Plugin host restarted with fresh session tokens & possibly updated UI -> reload automatically
      location.reload();
      throw new Error("插件已更新，正在刷新页面…");
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
    return data;
  }

  function collarTone(p) {
    if (p === null || p === undefined) return "tone-unknown";
    if (p === 0) return "tone-zero";
    if (p < 20) return "tone-red";
    if (p < 50) return "tone-yellow";
    return "tone-green";
  }

  function barTone(p) {
    if (p < 20) return "bar-red";
    if (p < 50) return "bar-yellow";
    return "bar-green";
  }

  function showAlert(msg) {
    const box = $("alert-box");
    if (!msg) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.hidden = false;
    box.textContent = msg;
  }

  function renderSkins(skins, currentSkin) {
    const grid = $("skin-grid");
    const sig = skins.join("|");
    if (grid.dataset.sig !== sig) {
      grid.dataset.sig = sig;
      grid.innerHTML = "";
      skins.forEach((name, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "skin-tile";
        btn.dataset.skin = String(idx);
        const avatar = document.createElement("div");
        avatar.className = "skin-rig-host";
        if (window.CatRig) {
          new window.CatRig(avatar, { skin: idx, badgeText: "57%", badgeTone: "green", static: true });
        }
        const label = document.createElement("span");
        label.textContent = name;
        btn.append(avatar, label);
        btn.addEventListener("click", async () => {
          try {
            state = await api("api/config", {
              method: "POST",
              body: JSON.stringify({ skin: idx }),
            });
            render();
          } catch (err) {
            showAlert(err.message);
          }
        });
        grid.appendChild(btn);
      });
    }
    Array.from(grid.children).forEach((el, idx) => {
      el.classList.toggle("active", idx === currentSkin);
    });
  }

  function hasQuotaRow(row) {
    if (!row || row.off) return false;
    return (row.items || []).some((a) => (a.p !== null && a.p !== undefined) || Boolean(String(a.balance || "").trim()));
  }

  function renderProviders(s) {
    const list = $("provider-list");
    const rows = s.quotas?.rows || {};
    const activeKey = s.current?.provider || "";
    const pinnedKey = s.config?.pinProvider || "";
    const budgets = s.config?.budgets || {};
    const allKeys = Object.keys(rows);
    const filteredKeys = showAllProviders ? allKeys : allKeys.filter((k) => hasQuotaRow(rows[k]));
    const keys = filteredKeys.sort((a, b) => {
      if (a === activeKey) return -1;
      if (b === activeKey) return 1;
      if (Boolean(rows[a].off) !== Boolean(rows[b].off)) return rows[a].off ? 1 : -1;
      return (rows[a].name || a).localeCompare(rows[b].name || b);
    });

    const activeCount = allKeys.filter((k) => hasQuotaRow(rows[k])).length;
    $("provider-count").textContent = showAllProviders
      ? `(${keys.length} / ${allKeys.length})`
      : `(${activeCount} 家有额度)`;
    if (!keys.length) {
      list.innerHTML = `<div class="empty">${s.quotas?.busy ? "正在连接 Magpie…" : "暂无可用额度数据"}</div>`;
      return;
    }

    list.innerHTML = "";
    for (const key of keys) {
      const row = rows[key];
      const isActive = key === activeKey;
      const isPinned = pinnedKey === key;
      const hasData = hasQuotaRow(row);
      const items = Array.isArray(row.items) ? row.items : [];
      const primary = items.length === 1 ? items[0] : items.find((i) => i.last) || items[0] || null;
      const hasBalanceOnly = items.some((i) => i.balance && (i.p === null || i.p === undefined));
      const budget = Number(budgets[key] || 0);

      let pctVal = primary?.p ?? null;
      if (pctVal === null && hasBalanceOnly && budget > 0 && primary?.balance) {
        const m = String(primary.balance).replace(/,/g, "").match(/^[$￥¥€£]?\s*(\d+(?:\.\d+)?)$/);
        if (m) pctVal = Math.min(100, (Number(m[1]) / budget) * 100);
      }

      const card = document.createElement("div");
      card.className = `provider-row${isActive ? " active" : ""}${row.off ? " off" : ""}`;

      const head = document.createElement("div");
      head.className = "provider-head";

      const title = document.createElement("div");
      title.className = "provider-title";
      const dot = document.createElement("span");
      dot.className = "dot";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = row.name || key;
      const idSpan = document.createElement("span");
      idSpan.className = "muted small mono";
      idSpan.textContent = key;
      title.append(dot, nameSpan, idSpan);
      if (isActive) {
        const tag = document.createElement("span");
        tag.className = "pill pill-on";
        tag.textContent = isPinned ? "吊牌固定" : "吊牌当前";
        title.appendChild(tag);
      }

      const right = document.createElement("div");
      right.className = "provider-val";
      if (row.off) {
        const offSpan = document.createElement("span");
        offSpan.className = "muted small";
        offSpan.textContent = "已停用";
        right.appendChild(offSpan);
      } else {
        if (pctVal !== null && Number.isFinite(pctVal)) {
          const barWrap = document.createElement("div");
          barWrap.className = "bar-wrap";
          const barFill = document.createElement("div");
          barFill.className = `bar-fill ${barTone(pctVal)}`;
          barFill.style.width = `${Math.max(2, Math.min(100, Math.round(pctVal)))}%`;
          barWrap.appendChild(barFill);
          right.appendChild(barWrap);
        }
        const vals = items
          .filter((a) => a.balance || (a.p !== null && a.p !== undefined))
          .map((a) => a.balance || `${a.p === 0 ? 0 : Math.max(1, Math.round(a.p))}%`);
        const valText = document.createElement("span");
        valText.textContent = vals.length ? vals.join(" / ") : "— 暂无额度";
        right.appendChild(valText);

        if (hasData) {
          const btnPin = document.createElement("button");
          btnPin.type = "button";
          btnPin.className = "btn btn-sm";
          btnPin.textContent = isPinned ? "取消固定" : "设为吊牌";
          btnPin.addEventListener("click", async () => {
            try {
              state = await api("api/config", {
                method: "POST",
                body: JSON.stringify({ pinProvider: isPinned ? "" : key }),
              });
              render();
            } catch (err) {
              showAlert(err.message);
            }
          });
          right.appendChild(btnPin);
        }

        if (hasBalanceOnly) {
          const btnBudget = document.createElement("button");
          btnBudget.type = "button";
          btnBudget.className = "btn btn-sm";
          btnBudget.textContent = budget > 0 ? `预算 ${budget}` : "设总预算";
          btnBudget.addEventListener("click", async () => {
            const input = prompt(`设置「${row.name || key}」总预算（与余额同单位，填 0 取消换算并直接显示余额）：`, budget > 0 ? String(budget) : "");
            if (input === null) return;
            const num = Number(input.trim());
            if (!Number.isFinite(num) || num < 0) {
              showAlert("请输入大于等于 0 的有效数字");
              return;
            }
            try {
              state = await api("api/config", {
                method: "POST",
                body: JSON.stringify({ budgets: { [key]: num } }),
              });
              render();
            } catch (err) {
              showAlert(err.message);
            }
          });
          right.appendChild(btnBudget);
        }
      }

      head.append(title, right);
      card.appendChild(head);

      const subLines = [];
      if (isActive && s.current?.model) {
        subLines.push(`最近使用模型：${s.current.model}${budget > 0 ? ` · 已按总预算 ${budget} 换算 (${s.current.label})` : ""}`);
      }
      for (const item of items) {
        for (const info of item.info || []) subLines.push(info);
      }
      if (subLines.length) {
        const sub = document.createElement("div");
        sub.className = "provider-sub";
        for (const line of subLines) {
          const d = document.createElement("div");
          d.textContent = line;
          sub.appendChild(d);
        }
        card.appendChild(sub);
      }

      list.appendChild(card);
    }
  }

  function render() {
    if (!state) return;
    const s = state;
    const cfg = s.config || {};
    const desktop = s.desktop || {};
    const act = s.activity || {};
    const cur = s.current || {};

    showAlert(desktop.error || "");

    // Top desktop pill + toggle button
    const pill = $("desktop-pill");
    const toggleBtn = $("btn-desktop-toggle");
    if (desktop.running) {
      pill.className = "pill pill-on";
      pill.textContent = desktop.pid ? `桌面悬浮中 · PID ${desktop.pid}` : "桌面悬浮中";
      toggleBtn.textContent = "关闭桌面萌宠";
      toggleBtn.className = "btn btn-danger";
    } else if (cfg.desktopEnabled) {
      pill.className = "pill pill-thinking";
      pill.textContent = "等待启动…";
      toggleBtn.textContent = "重新启动萌宠";
      toggleBtn.className = "btn btn-primary";
    } else {
      pill.className = "pill pill-muted";
      pill.textContent = "桌面萌宠已关闭";
      toggleBtn.textContent = "开启桌面萌宠";
      toggleBtn.className = "btn btn-primary";
    }

    // Activity badge + animated preview (uses real 12-pose AI sprites)
    const st = localPreviewState || act.status || "idle";
    const badge = $("activity-badge");
    const badgeToneCls = ["failed", "low_quota"].includes(st)
      ? "pill-failed"
      : ["success", "recovered", "petted"].includes(st)
        ? "pill-success"
        : ["thinking", "working", "coding", "waiting", "tool"].includes(st)
          ? "pill-thinking"
          : "pill-idle";
    badge.className = `pill ${badgeToneCls}`;
    badge.textContent = act.inflight > 0 && !localPreviewState
      ? `${STATUS_TEXT[st] || st} (${act.inflight})`
      : (STATUS_TEXT[st] || st);

    const wrap = $("pet-avatar-wrap");
    wrap.className = `pet-avatar-wrap anim-${st}`;

    const skinIdx = cfg.skin || 0;
    if (previewRig) {
      previewRig.setSkin(skinIdx);
      previewRig.setBadge(cur.label || "?", cur.tone || "unknown");
      previewRig.setState(st);
    }
    $("pet-skin-name").textContent = (s.skins && s.skins[skinIdx]) || `皮肤 #${skinIdx + 1}`;

    $("cur-provider").textContent = cur.pinned ? `${cur.providerName || "—"} (已固定)` : (cur.providerName || "—");
    $("cur-model").textContent = cur.model || (cur.rawBalance ? `余额 ${cur.rawBalance}` : "—");
    const srcLabel = act.source === "hook"
      ? `Gateway Hook 实时监听 (已捕获 ${act.hookCalls || 0} 次请求)`
      : act.source === "usage"
        ? "Magpie Usage 日志（等待新请求触发 Hook）"
        : "等待 Magpie 活动";
    $("cur-source").textContent = act.agent ? `${act.agent} · ${srcLabel}` : srcLabel;

    $("quota-note").textContent = s.quotas?.note || "";

    // Controls
    $("opt-desktop").checked = Boolean(cfg.desktopEnabled);
    $("opt-top").checked = Boolean(cfg.top);
    const optAutoWalk = $("opt-autowalk");
    if (optAutoWalk) optAutoWalk.checked = Boolean(cfg.autoWalk);
    const optWalkFinish = $("opt-walkfinish");
    if (optWalkFinish) optWalkFinish.checked = cfg.walkOnFinish !== false;
    const refreshInput = $("opt-refresh");
    if (document.activeElement !== refreshInput) {
      refreshInput.value = String(cfg.refresh || 60);
    }
    const scale = Math.max(60, Math.min(200, Math.round(Number(cfg.scale) || 100)));
    const scaleInput = $("opt-scale");
    if (scaleInput && !scaleDragging) {
      scaleInput.value = String(scale);
    }
    updateScaleUI(scale);
    $("pos-desc").textContent = Array.isArray(cfg.pos)
      ? `当前坐标 (${cfg.pos[0]}, ${cfg.pos[1]}) · 可在桌面直接拖动小老虎`
      : "右下角默认位置（桌面可直接拖动小老虎）";

    renderSkins(s.skins || [], skinIdx);
    renderProviders(s);
  }

  async function sync() {
    try {
      state = await api("api/state");
      render();
    } catch (err) {
      showAlert(`无法连接插件服务：${err.message}`);
    }
  }

  // Bind UI actions
  $("btn-refresh").addEventListener("click", async () => {
    const btn = $("btn-refresh");
    btn.disabled = true;
    btn.textContent = "刷新中…";
    try {
      state = await api("api/refresh", { method: "POST" });
      render();
    } catch (err) {
      showAlert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "刷新额度";
    }
  });

  $("btn-desktop-toggle").addEventListener("click", async () => {
    const running = Boolean(state?.desktop?.running);
    const action = running ? "stop" : "start";
    try {
      state = await api("api/desktop", {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  });

  $("opt-desktop").addEventListener("change", async (e) => {
    const enabled = e.target.checked;
    try {
      state = await api("api/desktop", {
        method: "POST",
        body: JSON.stringify({ action: enabled ? "start" : "stop" }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  });

  $("opt-top").addEventListener("change", async (e) => {
    try {
      state = await api("api/config", {
        method: "POST",
        body: JSON.stringify({ top: e.target.checked }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  });

  const optWalkFinishEl = $("opt-walkfinish");
  if (optWalkFinishEl) {
    optWalkFinishEl.addEventListener("change", async (e) => {
      try {
        state = await api("api/config", {
          method: "POST",
          body: JSON.stringify({ walkOnFinish: e.target.checked }),
        });
        render();
      } catch (err) {
        showAlert(err.message);
      }
    });
  }

  const optAutoWalkEl = $("opt-autowalk");
  if (optAutoWalkEl) {
    optAutoWalkEl.addEventListener("change", async (e) => {
      try {
        state = await api("api/config", {
          method: "POST",
          body: JSON.stringify({ autoWalk: e.target.checked }),
        });
        render();
      } catch (err) {
        showAlert(err.message);
      }
    });
  }

  const btnWalkNow = $("btn-walk-now");
  if (btnWalkNow) {
    btnWalkNow.addEventListener("click", async () => {
      localPreviewState = "walk";
      if (localPreviewTimer) clearTimeout(localPreviewTimer);
      localPreviewTimer = setTimeout(() => {
        localPreviewState = "";
        render();
      }, 6000);
      render();
      try {
        state = await api("api/action", {
          method: "POST",
          body: JSON.stringify({ name: "walk" }),
        });
        render();
      } catch (err) {
        showAlert(err.message);
      }
    });
  }

  $("btn-save-refresh").addEventListener("click", async () => {
    const val = Number($("opt-refresh").value);
    if (!Number.isFinite(val) || val < 15 || val > 3600) {
      showAlert("刷新间隔需在 15 到 3600 秒之间");
      return;
    }
    try {
      state = await api("api/config", {
        method: "POST",
        body: JSON.stringify({ refresh: Math.round(val) }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  });

  const optScale = $("opt-scale");
  if (optScale) {
    optScale.addEventListener("pointerdown", () => { scaleDragging = true; });
    optScale.addEventListener("pointerup", () => { scaleDragging = false; });
    optScale.addEventListener("input", (e) => {
      const val = Number(e.target.value);
      updateScaleUI(val);
      if (scaleSaveTimer) clearTimeout(scaleSaveTimer);
      scaleSaveTimer = setTimeout(() => {
        scaleSaveTimer = null;
        saveScale(val);
      }, 140);
    });
    optScale.addEventListener("change", (e) => {
      scaleDragging = false;
      if (scaleSaveTimer) {
        clearTimeout(scaleSaveTimer);
        scaleSaveTimer = null;
      }
      saveScale(Number(e.target.value));
    });
  }

  document.querySelectorAll("#scale-presets [data-scale]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = Number(btn.getAttribute("data-scale"));
      if (optScale) optScale.value = String(val);
      saveScale(val);
    });
  });

  $("btn-reset-pos").addEventListener("click", async () => {
    try {
      state = await api("api/desktop", {
        method: "POST",
        body: JSON.stringify({ action: "reset-pos" }),
      });
      render();
    } catch (err) {
      showAlert(err.message);
    }
  });

  $("opt-show-all").addEventListener("change", (e) => {
    showAllProviders = Boolean(e.target.checked);
    render();
  });

  document.querySelectorAll("[data-pet-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const name = btn.getAttribute("data-pet-action");
      localPreviewState = name;
      if (localPreviewTimer) clearTimeout(localPreviewTimer);
      localPreviewTimer = setTimeout(() => {
        localPreviewState = "";
        render();
      }, 4800);
      render();
      try {
        state = await api("api/action", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        render();
      } catch (err) {
        showAlert(err.message);
      }
    });
  });

  async function checkBoot() {
    if (!bootId) return;
    try {
      const resp = await fetch("health", { cache: "no-store" });
      if (!resp.ok) return;
      const data = await resp.json().catch(() => ({}));
      if (data.bootId && data.bootId !== bootId) {
        location.reload();
      }
    } catch {
      // service restarting; retry on next tick
    }
  }

  sync();
  polling = setInterval(sync, 1500);
  setInterval(checkBoot, 4000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkBoot();
  });
  window.addEventListener("beforeunload", () => clearInterval(polling));
})();
