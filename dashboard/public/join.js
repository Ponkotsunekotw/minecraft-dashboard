const $ = (sel) => document.querySelector(sel);

function showToast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

// --- Auth Tab Switching ---
function switchAuthTab(mode) {
  const isLogin = mode === 'login';
  $('#tab-btn-login').classList.toggle('active', isLogin);
  $('#tab-btn-register').classList.toggle('active', !isLogin);
  $('#player-login-form').hidden = !isLogin;
  $('#player-login-form').style.display = isLogin ? 'flex' : 'none';
  $('#join-form').hidden = isLogin;
  $('#join-form').style.display = isLogin ? 'none' : 'flex';
}

$('#tab-btn-login').addEventListener('click', () => switchAuthTab('login'));
$('#tab-btn-register').addEventListener('click', () => switchAuthTab('register'));
switchAuthTab('login');

function showRegisterStage() {
  $('#stage-verified').hidden = true;
  $('#stage-verified').style.display = 'none';
  $('#stage-register').hidden = false;
  $('#btn-player-logout').hidden = true;
  $('#join-server-meta').textContent = '版本：26.3 (PaperMC) · 請先登入或註冊帳號';
}

async function enterVerifiedDashboard() {
  $('#stage-register').hidden = true;
  $('#stage-verified').hidden = false;
  $('#stage-verified').style.display = 'flex';
  $('#btn-player-logout').hidden = false;
  await Promise.all([loadPlayerProfile(), loadPublicMods()]);
}

async function loadPlayerProfile() {
  try {
    const res = await fetch('/api/player/profile', { credentials: 'same-origin' });
    if (res.status === 401) {
      showRegisterStage();
      return;
    }
    const p = await res.json();
    $('#join-server-meta').textContent = `版本：26.3 (PaperMC) · 歡迎回來，${p.username}`;
    $('#join-server-addr').textContent = p.serverAddress;

    const badge = $('#player-online-badge');
    badge.className = `status-badge ${p.online ? 'online' : 'offline'}`;
    badge.textContent = p.online ? '遊戲中 (線上)' : '離線';

    const roles = [];
    if (p.whitelisted) roles.push('白名單');
    if (p.isOp) roles.push('OP 管理員');
    $('#p-role').textContent = roles.length ? roles.join(' / ') : '一般玩家';
    $('#p-uuid').textContent = p.uuid ? `UUID: ${p.uuid.slice(0, 8)}...` : 'UUID: -';
    $('#p-server-state').textContent = `伺服器: ${p.serverStatus === 'online' ? '運行中' : '離線'}`;

    if (p.stats) {
      $('#p-playtime').textContent = `${p.stats.playHours}h`;
      $('#p-kills').textContent = String(p.stats.mobKills);
      $('#p-pkills').textContent = `玩家擊殺: ${p.stats.playerKills}`;
      $('#p-deaths').textContent = String(p.stats.deaths);
    } else {
      $('#p-playtime').textContent = '0h';
      $('#p-kills').textContent = '0';
      $('#p-pkills').textContent = '尚未有進服紀錄';
      $('#p-deaths').textContent = '0';
    }

    const xp = p.xp || { level: 0, progress: 0 };
    $('#p-xp-level').textContent = `Lv.${xp.level}`;
    $('#p-xp-progress').textContent = `進度: ${Math.round((xp.progress || 0) * 100)}%`;

    const invEl = $('#p-inventory-list');
    invEl.replaceChildren();
    const inv = Array.isArray(p.inventory) ? p.inventory : [];
    if (inv.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'hint-text';
      empty.textContent = '目前背包為空或尚無存檔紀錄';
      invEl.appendChild(empty);
    } else {
      for (const item of inv) {
        const chip = document.createElement('span');
        chip.className = 'chip-btn';
        chip.style.cursor = 'default';
        chip.textContent = `${item.name} ×${item.count}`;
        chip.title = `${item.id} (Slot ${item.slot})`;
        invEl.appendChild(chip);
      }
    }

    const opt = p.offlineSettings || {};
    $('#opt-profile').value = opt.preferredProfile || 'default';
    $('#opt-voice').value = opt.voiceGroup || '';
    $('#opt-notes').value = opt.customNotes || '';
    $('#opt-autosync').checked = opt.autoSyncMods !== false;

    updateAfkBotUI(p.afkBot);
  } catch {
    showToast('無法載入角色狀態', 'error');
  }
}

function updateAfkBotUI(bot) {
  const active = Boolean(bot && bot.active);
  const badge = $('#afk-bot-badge');
  const info = $('#afk-bot-info');
  badge.className = `status-badge ${active ? 'online' : 'offline'}`;
  badge.textContent = active ? `掛機中 (${bot.botName})` : '未啟動';
  $('#btn-afk-start').disabled = active;
  $('#btn-afk-stop').disabled = !active;
  if (active) {
    info.hidden = false;
    info.textContent = `位置：${bot.world} (${bot.x}, ${bot.y}, ${bot.z}) · 模式：${bot.attackPerSecond ? '每秒攻擊一次' : '純站立掛機'}`;
  } else {
    info.hidden = true;
  }
}

async function loadPublicMods() {
  const container = $('#public-mods-list');
  container.replaceChildren();
  try {
    const res = await fetch('/api/public/mods', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('未驗證');
    const mods = await res.json();
    if (!mods || mods.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = '目前無需額外下載模組（純原版客戶端即可連線）';
      container.appendChild(empty);
      return;
    }
    mods.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'list-row';
      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.textContent = m.name;
      const subEl = document.createElement('div');
      subEl.style.fontSize = '12px';
      subEl.style.color = 'var(--text-secondary)';
      subEl.textContent = `${m.sizeMB} MB`;
      info.append(nameEl, subEl);

      const link = document.createElement('a');
      link.href = `/api/public/mods/download/${encodeURIComponent(m.name)}`;
      link.className = 'btn btn-primary btn-sm';
      link.style.textDecoration = 'none';
      link.textContent = '⬇ 下載';
      row.append(info, link);
      container.appendChild(row);
    });
  } catch {
    const err = document.createElement('div');
    err.className = 'empty-state';
    err.textContent = '無法載入模組清單';
    container.appendChild(err);
  }
}

// --- Login ---
$('#player-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-player-login');
  const errEl = $('#player-login-error');
  errEl.hidden = true;
  btn.disabled = true;
  btn.textContent = '登入中...';

  try {
    const res = await fetch('/api/public/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('#login-username').value.trim(),
        password: $('#login-password').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '登入失敗');
    $('#login-password').value = '';
    showToast(`歡迎回來，${data.name}`);
    await enterVerifiedDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = '登入玩家中心';
  }
});

// --- Register ---
$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-join-submit');
  const errEl = $('#join-error');
  errEl.hidden = true;
  btn.disabled = true;
  btn.textContent = '註冊驗證中...';

  try {
    const res = await fetch('/api/public/register', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $('#join-username').value.trim(),
        inviteCode: $('#join-code').value.trim(),
        password: $('#join-password').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '註冊失敗');
    $('#join-code').value = '';
    $('#join-password').value = '';
    showToast('註冊成功！已加入白名單');
    await enterVerifiedDashboard();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = '✓ 註冊並加入白名單';
  }
});

// --- Logout ---
$('#btn-player-logout').addEventListener('click', async () => {
  await fetch('/api/public/logout', { method: 'POST', credentials: 'same-origin' });
  showRegisterStage();
  showToast('已登出');
});

// --- Save Offline Mod Settings ---
$('#btn-save-offline-settings').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/player/settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offlineSettings: {
          preferredProfile: $('#opt-profile').value,
          voiceGroup: $('#opt-voice').value.trim(),
          customNotes: $('#opt-notes').value.trim(),
          autoSyncMods: $('#opt-autosync').checked,
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '儲存失敗');
    showToast('離線模組設定已儲存');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- Change Password ---
$('#change-password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await fetch('/api/player/password', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: $('#cp-current').value,
        newPassword: $('#cp-new').value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '更新失敗');
    $('#cp-current').value = '';
    $('#cp-new').value = '';
    showToast('個人密碼已更新');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('#btn-copy-addr').addEventListener('click', async () => {
  const addr = $('#join-server-addr').textContent;
  await navigator.clipboard.writeText(addr);
  showToast('已複製伺服器位址');
});

// --- AFK Bot Controls ---
$('#btn-afk-start').addEventListener('click', async () => {
  const btn = $('#btn-afk-start');
  btn.disabled = true;
  try {
    const res = await fetch('/api/player/afk/start', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attackPerSecond: $('#chk-afk-attack').checked }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '啟動失敗');
    updateAfkBotUI(data.afkBot);
    showToast(`已從您的最後座標啟動掛機分身 ${data.afkBot.botName}`);
  } catch (err) {
    btn.disabled = false;
    showToast(err.message, 'error');
  }
});

$('#btn-afk-stop').addEventListener('click', async () => {
  try {
    const res = await fetch('/api/player/afk/stop', {
      method: 'POST',
      credentials: 'same-origin',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '停止失敗');
    updateAfkBotUI(data.afkBot);
    showToast('已停止掛機分身');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Initialize
(async () => {
  try {
    const info = await fetch('/api/public/info', { credentials: 'same-origin' }).then((r) => r.json());
    if (info.verified) {
      await enterVerifiedDashboard();
    } else {
      showRegisterStage();
    }
  } catch {
    showRegisterStage();
  }
})();
