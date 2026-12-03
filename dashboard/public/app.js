const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

let ws = null;
const cmdHistory = [];
let cmdHistoryIdx = -1;

function showToast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options,
  });
  if (res.status === 401) {
    openLoginDialog();
    throw new Error('登入階段已過期，請重新登入');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

// --- Auth Gate ---
function openLoginDialog() {
  const dlg = $('#login-dialog');
  if (!dlg.open) {
    dlg.showModal();
  }
}

$('#login-dialog').addEventListener('cancel', (e) => {
  e.preventDefault();
});

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('#login-password').value;
  const errEl = $('#login-error');
  errEl.hidden = true;
  try {
    await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password: pw }),
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '登入失敗');
      return data;
    });
    $('#login-password').value = '';
    $('#login-dialog').close();
    connectWS();
    showToast('登入成功');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

$('#btn-logout').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  if (ws) {
    ws.close();
    ws = null;
  }
  openLoginDialog();
});

// --- Sidebar Toggle (Desktop Collapse + Mobile Drawer) ---
const mobileMedia = window.matchMedia('(max-width: 768px)');

function setSidebarOpen(open) {
  const shell = $('#app-shell');
  const backdrop = $('#sidebar-backdrop');
  const toggleBtn = $('#btn-sidebar-toggle');
  if (mobileMedia.matches) {
    shell.classList.toggle('sidebar-open', open);
    backdrop.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
  } else {
    shell.classList.toggle('sidebar-collapsed', !open);
    backdrop.hidden = true;
    toggleBtn.setAttribute('aria-expanded', String(open));
  }
}

$('#btn-sidebar-toggle').addEventListener('click', () => {
  const shell = $('#app-shell');
  if (mobileMedia.matches) {
    setSidebarOpen(!shell.classList.contains('sidebar-open'));
  } else {
    setSidebarOpen(shell.classList.contains('sidebar-collapsed'));
  }
});

$('#btn-sidebar-close').addEventListener('click', () => setSidebarOpen(false));
$('#sidebar-backdrop').addEventListener('click', () => setSidebarOpen(false));

mobileMedia.addEventListener('change', (e) => {
  const shell = $('#app-shell');
  if (e.matches) {
    shell.classList.remove('sidebar-collapsed', 'sidebar-open');
    $('#sidebar-backdrop').hidden = true;
    $('#btn-sidebar-toggle').setAttribute('aria-expanded', 'false');
  } else {
    shell.classList.remove('sidebar-open');
    $('#sidebar-backdrop').hidden = true;
    $('#btn-sidebar-toggle').setAttribute('aria-expanded', String(!shell.classList.contains('sidebar-collapsed')));
  }
});

// --- Navigation Tabs ---
$$('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-item').forEach((b) => b.classList.remove('active'));
    $$('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    const tabId = btn.dataset.tab;
    $(`#tab-${tabId}`).classList.add('active');

    if (mobileMedia.matches) {
      setSidebarOpen(false);
    }

    if (tabId === 'players') loadPlayers();
    if (tabId === 'settings') loadSettings();
    if (tabId === 'files') loadFiles();
    if (tabId === 'backups') loadBackups();
    if (tabId === 'network') loadNetworkInvite();
  });
});

// --- WebSocket Connection ---
function connectWS() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.onopen = () => {
    $('#ws-dot').className = 'dot online';
    $('#ws-text').textContent = '即時連線中';
  };

  ws.onclose = () => {
    $('#ws-dot').className = 'dot offline';
    $('#ws-text').textContent = '連線中斷';
    checkAuthAndReconnect();
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'init') {
      $('#console-output').replaceChildren();
      msg.payload.logs.forEach(renderLogLine);
      updateStatusUI(msg.payload.status);
    } else if (msg.type === 'log') {
      renderLogLine(msg.payload);
    } else if (msg.type === 'status') {
      updateStatusUI(msg.payload);
    }
  };
}

async function checkAuthAndReconnect() {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const data = await res.json();
    if (data.authenticated) {
      setTimeout(connectWS, 2500);
    } else {
      openLoginDialog();
    }
  } catch {
    setTimeout(checkAuthAndReconnect, 3000);
  }
}

function renderLogLine(entry) {
  const container = $('#console-output');
  const line = document.createElement('div');
  line.className = 'log-line';

  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = `[${entry.time}]`;

  const textSpan = document.createElement('span');
  if (entry.stream === 'command') {
    textSpan.className = 'log-command';
  } else if (entry.stream === 'system') {
    textSpan.className = 'log-system';
  } else if (entry.stream === 'stderr' || /ERROR|Exception/i.test(entry.text)) {
    textSpan.className = 'log-error';
  } else if (/WARN/i.test(entry.text)) {
    textSpan.className = 'log-warn';
  } else {
    textSpan.className = 'log-info';
  }
  textSpan.textContent = entry.text;

  line.append(timeSpan, textSpan);
  container.appendChild(line);

  while (container.children.length > 600) {
    container.firstChild.remove();
  }

  if ($('#auto-scroll').checked) {
    container.scrollTop = container.scrollHeight;
  }
}

function formatUptime(sec) {
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function updateStatusUI(data) {
  const statusMap = {
    offline: '已離線',
    starting: '啟動中...',
    online: '運行中',
    stopping: '關閉中...',
  };

  const badge = $('#server-status-badge');
  badge.className = `status-badge ${data.status}`;
  $('#server-status-text').textContent = statusMap[data.status] || data.status;

  $('#btn-start').disabled = data.status !== 'offline';
  $('#btn-stop').disabled = data.status === 'offline' || data.status === 'stopping';
  $('#btn-restart').disabled = data.status === 'offline' || data.status === 'stopping';

  $('#kpi-players').textContent = `${data.players.length} / ${data.maxPlayers}`;
  $('#kpi-players-list').textContent = data.players.length ? data.players.join(', ') : '目前無玩家在線';

  $('#kpi-ram').textContent = `${data.system.memPercent}%`;
  $('#kpi-ram-detail').textContent = `${data.system.memUsedGB} / ${data.system.memTotalGB} GB`;

  $('#kpi-cpu').textContent = `${data.system.cpuPercent}%`;
  $('#kpi-jvm-ram').textContent = `JVM 分配: ${data.config.minRam} ~ ${data.config.maxRam}`;

  $('#kpi-uptime').textContent = formatUptime(data.uptimeSeconds);
  $('#kpi-port').textContent = `Port: ${data.port}`;

  const tsEl = $('#net-tailscale-ip');
  tsEl.textContent = data.network?.tailscaleIp ? `${data.network.tailscaleIp}:${data.port}` : '未偵測到 Tailscale 介面';

  const lanEl = $('#net-lan-ip');
  lanEl.textContent = data.network?.lanIps?.length
    ? data.network.lanIps.map((i) => `${i.address}:${data.port}`).join(' / ')
    : '未偵測到區網 IP';
}

// --- Power Controls ---
$('#btn-start').addEventListener('click', async () => {
  try {
    await api('/api/server/start', { method: 'POST' });
    showToast('正在啟動 Minecraft 伺服器...');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#btn-stop').addEventListener('click', async () => {
  try {
    await api('/api/server/stop', { method: 'POST' });
    showToast('已發送停止指令');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#btn-restart').addEventListener('click', async () => {
  try {
    await api('/api/server/restart', { method: 'POST' });
    showToast('伺服器重新啟動中...');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- Console Input ---
function sendCommand(cmd) {
  if (!cmd.trim()) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'command', command: cmd }));
    cmdHistory.unshift(cmd);
    if (cmdHistory.length > 50) cmdHistory.pop();
    cmdHistoryIdx = -1;
  } else {
    showToast('WebSocket 尚未連線', 'error');
  }
}

$('#console-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#console-input');
  sendCommand(input.value);
  input.value = '';
});

$('#console-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (cmdHistoryIdx + 1 < cmdHistory.length) {
      cmdHistoryIdx++;
      e.target.value = cmdHistory[cmdHistoryIdx];
    }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (cmdHistoryIdx > 0) {
      cmdHistoryIdx--;
      e.target.value = cmdHistory[cmdHistoryIdx];
    } else {
      cmdHistoryIdx = -1;
      e.target.value = '';
    }
  }
});

// --- Natural Language Command Bar ---
let nlPreviewTimer = null;
let nlLatestCmd = '';

async function previewNaturalCommand(showErrorToast = false) {
  const input = $('#nl-console-input');
  const bar = $('#nl-preview-bar');
  const cmdEl = $('#nl-preview-cmd');
  const descEl = $('#nl-preview-desc');
  const text = input.value.trim();

  if (!text) {
    nlLatestCmd = '';
    bar.classList.add('hidden');
    bar.classList.remove('is-error');
    return null;
  }

  try {
    const data = await api('/api/server/nl-command', {
      method: 'POST',
      body: JSON.stringify({ text, execute: false }),
    });
    nlLatestCmd = data.command || '';
    bar.classList.remove('hidden', 'is-error');
    cmdEl.textContent = `/${nlLatestCmd}`;
    descEl.textContent = data.description || '';
    return nlLatestCmd;
  } catch (err) {
    nlLatestCmd = '';
    bar.classList.remove('hidden');
    bar.classList.add('is-error');
    cmdEl.textContent = '無法轉換';
    descEl.textContent = err.message;
    if (showErrorToast) showToast(err.message, 'error');
    return null;
  }
}

$('#nl-console-input').addEventListener('input', () => {
  clearTimeout(nlPreviewTimer);
  nlPreviewTimer = setTimeout(() => {
    previewNaturalCommand(false);
  }, 180);
});

$('#btn-nl-preview').addEventListener('click', () => {
  previewNaturalCommand(true);
});

$('#btn-nl-apply').addEventListener('click', () => {
  if (!nlLatestCmd) return;
  const consoleInput = $('#console-input');
  consoleInput.value = nlLatestCmd;
  consoleInput.focus();
  showToast('已填入指令欄，可直接修改後送出');
});

$('#nl-console-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cmd = await previewNaturalCommand(true);
  if (!cmd) return;
  sendCommand(cmd);
  showToast(`已送出執行：/${cmd}`);
});

$$('.chip-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.cmd) sendCommand(btn.dataset.cmd);
  });
});

// --- Players Tab ---
async function loadPlayers() {
  try {
    const data = await api('/api/players');
    renderPlayerList('#online-players-list', data.online.map((name) => ({ name })), { showKick: true, clickable: true });
    renderPlayerList('#whitelist-list', data.whitelist, { showWhitelistRemove: true, clickable: true });
    const opsAndBans = [
      ...data.ops.map((o) => ({ name: `[OP] ${o.name}` })),
      ...data.banned.map((b) => ({ name: `[BAN] ${b.name}` })),
    ];
    renderPlayerList('#ops-list', opsAndBans);
    await loadAliases();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadAliases() {
  try {
    const data = await api('/api/players/aliases');
    renderAliasesList(data.aliases || {});
  } catch {
    // ignore
  }
}

function renderAliasesList(aliases) {
  const el = $('#aliases-list');
  if (!el) return;
  el.replaceChildren();
  const entries = Object.entries(aliases);
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '尚未設定綽號對應';
    el.appendChild(empty);
    return;
  }
  for (const [alias, player] of entries) {
    const row = document.createElement('div');
    row.className = 'list-item';

    const label = document.createElement('span');
    label.textContent = `${alias}  →  ${player}`;
    row.appendChild(label);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-sm';
    editBtn.textContent = '編輯';
    editBtn.addEventListener('click', () => {
      $('#input-alias-name').value = alias;
      $('#input-alias-player').value = player;
      $('#input-alias-player').focus();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = '刪除';
    delBtn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/players/aliases/${encodeURIComponent(alias)}`, { method: 'DELETE' });
        renderAliasesList(res.aliases || {});
        showToast(`已刪除綽號「${alias}」`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    row.appendChild(actions);
    el.appendChild(row);
  }
}

$('#form-player-alias')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const alias = $('#input-alias-name').value.trim();
  const player = $('#input-alias-player').value.trim();
  if (!alias || !player) return;
  try {
    const res = await api('/api/players/aliases', {
      method: 'PUT',
      body: JSON.stringify({ alias, player }),
    });
    renderAliasesList(res.aliases || {});
    $('#input-alias-name').value = '';
    $('#input-alias-player').value = '';
    showToast(`已儲存綽號對應：${alias} → ${player}`);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function renderPlayerList(selector, items, opts = {}) {
  const el = $(selector);
  el.replaceChildren();
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '目前沒有資料';
    el.appendChild(empty);
    return;
  }
  const { showKick = false, showWhitelistRemove = false, clickable = false } = typeof opts === 'boolean' ? { showKick: opts } : opts;
  items.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = item.name;
    if (clickable) {
      nameSpan.style.cursor = 'pointer';
      nameSpan.style.textDecoration = 'underline dotted';
      nameSpan.title = '點擊帶入「快速玩家操作」';
      nameSpan.addEventListener('click', () => {
        const input = $('#player-action-name');
        input.value = item.name;
        input.focus();
        showToast(`已選擇玩家：${item.name}`);
      });
    }
    row.appendChild(nameSpan);

    if (showKick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-danger btn-sm';
      btn.textContent = '踢出 (Kick)';
      btn.onclick = () => runPlayerAction('kick', item.name);
      row.appendChild(btn);
    }
    if (showWhitelistRemove) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-danger btn-sm';
      btn.textContent = '移除白名單';
      btn.onclick = () => runPlayerAction('whitelistRemove', item.name);
      row.appendChild(btn);
    }
    el.appendChild(row);
  });
}

async function runPlayerAction(action, player) {
  try {
    const res = await api('/api/players/action', {
      method: 'POST',
      body: JSON.stringify({ action, player }),
    });
    if (action === 'returnSpawnpoint' && res.spawnPoint) {
      const sp = res.spawnPoint;
      showToast(`已傳送 ${player} 回重生點 (${sp.x}, ${sp.y}, ${sp.z})`);
    } else {
      showToast(`已執行 ${action} -> ${player}`);
    }
    setTimeout(loadPlayers, 600);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('#btn-refresh-players').addEventListener('click', loadPlayers);

$$('[data-paction]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const name = $('#player-action-name').value.trim();
    if (!name) return showToast('請先輸入玩家 ID', 'error');
    runPlayerAction(btn.dataset.paction, name);
  });
});

// --- Settings Tab ---
async function loadSettings() {
  try {
    const { properties, jvm } = await api('/api/settings');
    const form = $('#settings-form');
    for (const [k, v] of Object.entries(properties)) {
      const input = form.elements[k];
      if (!input) continue;
      if (input.type === 'checkbox') {
        input.checked = v === 'true';
      } else {
        input.value = v;
      }
    }
    if (form.elements.minRam) form.elements.minRam.value = jvm.minRam;
    if (form.elements.maxRam) form.elements.maxRam.value = jvm.maxRam;
    if (form.elements.newPassword) form.elements.newPassword.value = '';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('#btn-save-settings').addEventListener('click', async () => {
  const form = $('#settings-form');
  const properties = {};
  const propKeys = [
    'motd', 'server-port', 'max-players', 'gamemode', 'difficulty',
    'view-distance', 'simulation-distance', 'level-seed',
    'white-list', 'online-mode', 'pvp', 'enable-command-block',
  ];
  propKeys.forEach((k) => {
    const el = form.elements[k];
    if (!el) return;
    properties[k] = el.type === 'checkbox' ? String(el.checked) : el.value;
  });

  const jvm = {
    minRam: form.elements.minRam.value.trim() || '2G',
    maxRam: form.elements.maxRam.value.trim() || '4G',
  };
  const newPassword = form.elements.newPassword.value.trim();

  try {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ properties, jvm, ...(newPassword ? { newPassword } : {}) }),
    });
    if (form.elements.newPassword) form.elements.newPassword.value = '';
    showToast('設定已儲存！');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- Files & Mods Tab ---
async function uploadMultipart(url, fileInput, extraFields = {}) {
  const file = fileInput.files[0];
  if (!file) throw new Error('請先選擇檔案');
  const formData = new FormData();
  formData.append('file', file);
  for (const [k, v] of Object.entries(extraFields)) {
    formData.append(k, String(v));
  }
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    body: formData,
  });
  if (res.status === 401) {
    openLoginDialog();
    throw new Error('登入階段已過期');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `上傳失敗 (${res.status})`);
  return data;
}

async function loadFiles() {
  try {
    const data = await api('/api/files');
    renderFileRows('#client-mods-list', data.clientMods, (name) => deleteFile(`/api/files/client-mod/${encodeURIComponent(name)}`));
    renderFileRows('#plugins-list', data.plugins, (name) => deleteFile(`/api/files/plugin/${encodeURIComponent(name)}`));
    renderServerJars(data.serverJars, data.activeJar);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderFileRows(selector, items, onDelete) {
  const el = $(selector);
  el.replaceChildren();
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '目前沒有檔案';
    el.appendChild(empty);
    return;
  }
  items.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const left = document.createElement('span');
    left.textContent = `${f.name} (${f.sizeMB} MB)`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-danger btn-sm';
    btn.textContent = '刪除';
    btn.onclick = () => onDelete(f.name);
    row.append(left, btn);
    el.appendChild(row);
  });
}

function renderServerJars(items, activeJar) {
  const el = $('#server-jars-list');
  el.replaceChildren();
  if (!items || items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '目前沒有伺服器核心';
    el.appendChild(empty);
    return;
  }
  items.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const isActive = f.name === activeJar;
    const left = document.createElement('span');
    left.textContent = `${f.name} (${f.sizeMB} MB)${isActive ? ' · [使用中]' : ''}`;
    row.appendChild(left);

    if (!isActive) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = '設為使用中';
      btn.onclick = async () => {
        try {
          await api('/api/files/server-jar/activate', {
            method: 'POST',
            body: JSON.stringify({ filename: f.name }),
          });
          showToast(`已切換核心為 ${f.name}（重啟伺服器生效）`);
          loadFiles();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
      row.appendChild(btn);
    }
    el.appendChild(row);
  });
}

async function deleteFile(url) {
  try {
    await api(url, { method: 'DELETE' });
    showToast('檔案已刪除');
    loadFiles();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('#form-upload-client-mod').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await uploadMultipart('/api/files/client-mod', $('#input-client-mod'));
    $('#input-client-mod').value = '';
    showToast(`已上傳玩家必須模組：${res.filename}`);
    loadFiles();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#form-upload-plugin').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await uploadMultipart('/api/files/plugin', $('#input-plugin'));
    $('#input-plugin').value = '';
    showToast(`已上傳伺服器外掛：${res.filename}`);
    loadFiles();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#form-upload-server-jar').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await uploadMultipart('/api/files/server-jar', $('#input-server-jar'), {
      activate: $('#chk-activate-jar').checked,
    });
    $('#input-server-jar').value = '';
    showToast(`已上傳伺服器核心：${res.filename}`);
    loadFiles();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- Network Invite & Short URL ---
async function loadNetworkInvite() {
  try {
    const data = await api('/api/network/invite');
    $('#input-invite-code').value = data.inviteCode || '';
    $('#input-server-address').value = data.serverAddress || '';
    $('#input-public-base-url').value = data.publicBaseUrl || (location.origin.startsWith('https://') ? location.origin : '');
    $('#net-join-url').textContent = data.joinUrl || (location.origin + '/join');
    $('#net-short-url').textContent = data.shortUrl || '尚未產生（點擊「更新短網址」）';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('#invite-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/network/invite', {
      method: 'PUT',
      body: JSON.stringify({
        inviteCode: $('#input-invite-code').value.trim(),
        serverAddress: $('#input-server-address').value.trim(),
        publicBaseUrl: $('#input-public-base-url').value.trim(),
      }),
    });
    $('#net-join-url').textContent = data.joinUrl || '-';
    $('#net-short-url').textContent = data.shortUrl || '尚未產生';
    showToast('註冊頁設定與短網址已更新');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#btn-regen-shorturl').addEventListener('click', async () => {
  try {
    const base = $('#input-public-base-url').value.trim() || (location.origin.startsWith('https://') ? location.origin : '');
    const data = await api('/api/network/shorturl', {
      method: 'POST',
      body: JSON.stringify({ publicBaseUrl: base }),
    });
    $('#net-join-url').textContent = data.joinUrl || '-';
    $('#net-short-url').textContent = data.shortUrl || '尚未產生（需有公開 HTTPS 網址）';
    showToast(data.shortUrl ? '短網址已更新' : '請先填入公開 Base URL', data.shortUrl ? 'success' : 'error');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#btn-copy-shorturl').addEventListener('click', async () => {
  const txt = $('#net-short-url').textContent;
  if (!txt.startsWith('http')) return showToast('目前尚未產生短網址', 'error');
  await navigator.clipboard.writeText(txt);
  showToast('已複製短網址');
});

$('#btn-copy-joinurl').addEventListener('click', async () => {
  const txt = $('#net-join-url').textContent;
  if (!txt.startsWith('http')) return showToast('目前沒有完整網址', 'error');
  await navigator.clipboard.writeText(txt);
  showToast('已複製註冊頁網址');
});

// --- Backups Tab ---
async function loadBackups() {
  try {
    const files = await api('/api/backups');
    const el = $('#backups-list');
    el.replaceChildren();
    if (files.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = '尚無備份檔案';
      el.appendChild(empty);
      return;
    }
    files.forEach((f) => {
      const row = document.createElement('div');
      row.className = 'list-row';
      const left = document.createElement('span');
      left.textContent = f.name;
      const right = document.createElement('span');
      right.style.color = 'var(--text-secondary)';
      right.textContent = `${f.sizeMB} MB · ${new Date(f.createdAt).toLocaleString('zh-TW')}`;
      row.append(left, right);
      el.appendChild(row);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('#btn-create-backup').addEventListener('click', async () => {
  const btn = $('#btn-create-backup');
  btn.disabled = true;
  btn.textContent = '備份中...';
  try {
    const res = await api('/api/backups', { method: 'POST' });
    showToast(`備份完成：${res.name}`);
    loadBackups();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '＋ 立即備份世界';
  }
});

// --- playit.gg ---
$('#btn-start-playit').addEventListener('click', async () => {
  try {
    await api('/api/network/playit/start', { method: 'POST' });
    showToast('已啟動 playit.exe！請查看本機跳出的視窗完成一次性帳號綁定。');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Initialize
(async () => {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const data = await res.json();
    if (data.authenticated) {
      connectWS();
    } else {
      openLoginDialog();
    }
  } catch {
    openLoginDialog();
  }
})();
