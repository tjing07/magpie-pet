(async () => {
  const status = document.querySelector("#state");
  try {
    const info = await magpie.ready;
    let options = {};
    try {
      options = (await magpie.options?.get?.()) || {};
    } catch {
      options = {};
    }
    const port = Number(options?.port) || 38425;
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      throw new Error("插件服务端口不合法");
    }
    const base = magpie.service || `http://127.0.0.1:${port}/`;
    const target = new URL("ui", base);
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      throw new Error("本地服务地址无效");
    }
    if (info?.theme) {
      target.searchParams.set("theme", String(info.theme));
    }
    target.searchParams.set("v", String(Date.now()));

    setTimeout(() => {
      const stillHere = document.querySelector("#state");
      if (!stillHere) return;
      stillHere.textContent = "未能连接到桌面萌宠服务，请确认插件已启用后点击重试。";
      if (!document.querySelector("#retry")) {
        const retry = document.createElement("button");
        retry.id = "retry";
        retry.type = "button";
        retry.textContent = "重新连接";
        retry.addEventListener("click", () => location.reload());
        stillHere.parentNode.appendChild(retry);
      }
    }, 5500);

    location.replace(target.href);
  } catch (err) {
    if (status) {
      status.textContent = `连接失败：${err?.message || "请检查插件状态与端口占用"}`;
    }
  }
})();
