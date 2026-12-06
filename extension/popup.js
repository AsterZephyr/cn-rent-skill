const pill = document.getElementById("status-pill");
const msgEl = document.getElementById("status-msg");
const portInput = document.getElementById("port");
const tokenInput = document.getElementById("token");
const verEl = document.getElementById("ver");
const form = document.getElementById("cfg-form");
const retryBtn = document.getElementById("retry-btn");

function renderStatus(st) {
  if (!st) return;
  verEl.textContent = `v${st.version || "-"}`;
  if (st.port && document.activeElement !== portInput) {
    portInput.value = String(st.port);
  }
  if (st.authenticated) {
    pill.textContent = "已连接";
    pill.className = "pill online";
    msgEl.textContent = `已连接到本机 127.0.0.1:${st.port}，可以运行 cn-rent scan。`;
    msgEl.className = "msg ok";
  } else if (st.connected) {
    pill.textContent = "校验中";
    pill.className = "pill warn";
    msgEl.textContent = "正在验证配对 Token...";
    msgEl.className = "msg";
  } else {
    pill.textContent = "未连接";
    pill.className = "pill offline";
    if (st.lastError) {
      msgEl.textContent = st.lastError;
      msgEl.className = "msg err";
    } else {
      msgEl.textContent = "请运行 cn-rent bridge start，粘贴配对 Token 后保存。";
      msgEl.className = "msg";
    }
  }
  if (st.hasToken && !tokenInput.value) {
    tokenInput.placeholder = "已保存 Token（留空保持不变，或粘贴新值覆盖）";
  }
}

function refresh() {
  chrome.runtime.sendMessage({ type: "get_status" }, (resp) => {
    if (chrome.runtime.lastError) return;
    renderStatus(resp);
  });
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const port = Number.parseInt(portInput.value, 10) || 17890;
  let token = tokenInput.value.trim();
  if (!token) {
    const stored = await chrome.storage.local.get("cn_rent_bridge_config");
    const prev = stored.cn_rent_bridge_config || {};
    token = prev.token || "";
  }
  chrome.runtime.sendMessage({ type: "save_config", port, token }, () => {
    tokenInput.value = "";
    setTimeout(refresh, 300);
    setTimeout(refresh, 1000);
  });
});

retryBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "reconnect" }, () => {
    setTimeout(refresh, 300);
    setTimeout(refresh, 1000);
  });
});

refresh();
setInterval(refresh, 2000);
