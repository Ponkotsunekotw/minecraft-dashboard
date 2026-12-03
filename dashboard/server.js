import express from 'express';
import http from 'http';
import net from 'net';
import { WebSocketServer } from 'ws';
import { spawn, execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { translateNaturalCommand } from './nl-commands.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const PLUGINS_DIR = path.join(SERVER_DIR, 'plugins');
const CLIENT_MODS_DIR = path.join(__dirname, 'client-mods');
const JAVA_EXE = path.join(ROOT_DIR, 'runtime', 'jdk-25', 'bin', 'java.exe');
const PLAYIT_EXE = path.join(ROOT_DIR, 'playit.exe');
const BACKUPS_DIR = path.join(ROOT_DIR, 'backups');
const CONFIG_PATH = path.join(__dirname, 'dashboard-config.json');
const USERS_PATH = path.join(__dirname, 'users.json');
const BANNED_IPS_PATH = path.join(__dirname, 'banned-ips.json');
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.txt');
const SERVERHUB_TOKEN_PATH = path.resolve(ROOT_DIR, '..', 'ServerHub', 'data', 'control_token.txt');

for (const dir of [BACKUPS_DIR, PLUGINS_DIR, CLIENT_MODS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function loadConfig() {
  let cfg = { port: 3000, minRam: '2G', maxRam: '4G', jarFile: 'paper-26.3-270.jar', autoStart: false };
  try {
    cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch {
    // Use defaults
  }

  let dirty = false;
  if (!cfg.sessionSecret) {
    cfg.sessionSecret = crypto.randomBytes(32).toString('hex');
    dirty = true;
  }
  if (!cfg.passwordHash) {
    const initialPassword = process.env.DASHBOARD_PASSWORD || crypto.randomBytes(9).toString('base64url');
    cfg.passwordHash = hashPassword(initialPassword);
    dirty = true;
    fs.writeFileSync(
      CREDENTIALS_PATH,
      `Minecraft Web Dashboard 登入密碼: ${initialPassword}\n(此檔案僅供初次查看，可自行刪除；密碼雜湊已安全儲存於 dashboard-config.json)\n`,
      'utf8'
    );
  }
  if (!cfg.inviteCode) {
    cfg.inviteCode = `MC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    dirty = true;
  }
  if (!cfg.serverAddress) {
    cfg.serverAddress = 'woody-eden.tun.ply.gg';
    dirty = true;
  }
  if (!cfg.playerAliases || typeof cfg.playerAliases !== 'object' || Array.isArray(cfg.playerAliases)) {
    cfg.playerAliases = { '我': 'lolicon0924', Admin: 'lolicon0924' };
    dirty = true;
  } else {
    if (!cfg.playerAliases['我']) {
      cfg.playerAliases['我'] = 'lolicon0924';
      dirty = true;
    }
    if (!cfg.playerAliases.Admin) {
      cfg.playerAliases.Admin = cfg.playerAliases['我'] || 'lolicon0924';
      dirty = true;
    }
  }
  if (dirty) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  }
  return cfg;
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

const initialCfg = loadConfig();

// --- Session & Rate Limiting ---
const SESSION_COOKIE = 'mc_dash_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const loginAttempts = new Map(); // ip -> { count, resetAt }

function signSessionToken(secret) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof data.exp === 'number' && data.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function isRequestAuthenticated(req) {
  const cfg = loadConfig();
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE] || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '');
  return verifySessionToken(token, cfg.sessionSecret);
}

// --- Server State ---
let mcProcess = null;
let serverStatus = 'offline';
let serverStartTime = null;
let onlinePlayers = new Set();
const logBuffer = [];
const MAX_LOGS = 600;
let restartRequested = false;

// --- CPU Usage Calculation ---
let prevCpuTimes = getCpuTimes();
let currentCpuPercent = 0;

function getCpuTimes() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += cpu.times[type];
    }
    idle += cpu.times.idle;
  }
  return { idle, total };
}

setInterval(() => {
  const curr = getCpuTimes();
  const idleDiff = curr.idle - prevCpuTimes.idle;
  const totalDiff = curr.total - prevCpuTimes.total;
  prevCpuTimes = curr;
  if (totalDiff > 0) {
    currentCpuPercent = Math.round(((totalDiff - idleDiff) / totalDiff) * 100);
  }
}, 2000);

// --- Network / Tailscale Detection ---
function isTailscaleIp(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function getNetworkInfo() {
  const interfaces = os.networkInterfaces();
  let tailscaleIp = null;
  const lanIps = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        if (name.toLowerCase().includes('tailscale') || isTailscaleIp(addr.address)) {
          tailscaleIp = addr.address;
        } else {
          lanIps.push({ name, address: addr.address });
        }
      }
    }
  }

  return { tailscaleIp, lanIps, hostname: os.hostname(), playitInstalled: fs.existsSync(PLAYIT_EXE) };
}

// --- Express & WebSocket Setup ---
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (!isRequestAuthenticated(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

const logWaiters = new Set();
const playerSessionStats = new Map(); // username.toLowerCase() -> { joinedAt, liveDeaths }

function getOrInitSessionStat(name) {
  const key = String(name || '').toLowerCase();
  if (!playerSessionStats.has(key)) {
    playerSessionStats.set(key, { joinedAt: null, liveDeaths: 0 });
  }
  return playerSessionStats.get(key);
}

function appendLog(line, stream = 'stdout') {
  const cleanLine = line.replace(/\r$/, '');
  if (!cleanLine) return;

  for (const fn of logWaiters) {
    try { fn(cleanLine); } catch {}
  }

  const entry = {
    id: Date.now() + Math.random(),
    time: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
    text: cleanLine,
    stream,
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOGS) {
    logBuffer.shift();
  }

  if (serverStatus === 'starting' && /Done \([\d.]+s\)! For help, type "help"/.test(cleanLine)) {
    serverStatus = 'online';
    broadcastStatus();
  }

  const joinMatch = cleanLine.match(/:\s+([A-Za-z0-9_]{1,16}) joined the game/);
  if (joinMatch) {
    const joinedName = joinMatch[1];
    onlinePlayers.add(joinedName);
    const st = getOrInitSessionStat(joinedName);
    st.joinedAt = Date.now();
    autoDespawnAfkBotForPlayer(joinedName);
    broadcastStatus();
  }

  const leaveMatch = cleanLine.match(/:\s+([A-Za-z0-9_]{1,16}) left the game/);
  if (leaveMatch) {
    const leftName = leaveMatch[1];
    onlinePlayers.delete(leftName);
    const st = getOrInitSessionStat(leftName);
    st.joinedAt = null;
    st.liveDeaths = 0;
    // 登出後延遲 1 秒快取玩家最後座標，作為離線掛機備援
    setTimeout(() => {
      try {
        const users = loadUsers();
        const uIdx = users.findIndex((u) => u.username?.toLowerCase() === leftName.toLowerCase());
        if (uIdx >= 0) {
          const uuid = resolvePlayerUuid(leftName, users[uIdx]);
          const loc = readPlayerLocationFromDat(uuid);
          if (loc) {
            users[uIdx].lastLocation = loc;
            if (uuid && !users[uIdx].uuid) users[uIdx].uuid = uuid;
            saveUsers(users);
          }
        }
      } catch {}
    }, 1000);
    broadcastStatus();
  }

  // 解析玩家死亡日誌（以玩家 ID 為主）
  const deathMsgMatch = cleanLine.match(/\[Server thread\/INFO\]:\s+([A-Za-z0-9_]{3,16})\s+(?:was slain|was shot|was blown|was killed|was burnt|was struck|was squashed|was poked|was stung|was impaled|was obliterated|fell from|hit the ground|drowned|burned to death|went up in flames|tried to swim in lava|suffocated|starved|withered|died|experienced kinetic energy|blew up)/);
  if (deathMsgMatch) {
    const deadPlayer = deathMsgMatch[1];
    if (onlinePlayers.has(deadPlayer)) {
      getOrInitSessionStat(deadPlayer).liveDeaths += 1;
    }
  }

  broadcast('log', entry);
}

function getStatusPayload() {
  const props = readServerProperties();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const cfg = loadConfig();

  return {
    status: serverStatus,
    uptimeSeconds: serverStartTime && serverStatus !== 'offline' ? Math.floor((Date.now() - serverStartTime) / 1000) : 0,
    players: Array.from(onlinePlayers),
    maxPlayers: Number(props['max-players'] || 20),
    port: Number(props['server-port'] || 25565),
    version: '26.3 (PaperMC)',
    system: {
      cpuPercent: currentCpuPercent,
      memUsedGB: +(usedMem / 1024 ** 3).toFixed(2),
      memTotalGB: +(totalMem / 1024 ** 3).toFixed(2),
      memPercent: Math.round((usedMem / totalMem) * 100),
    },
    network: getNetworkInfo(),
    config: {
      port: cfg.port,
      minRam: cfg.minRam,
      maxRam: cfg.maxRam,
      jarFile: cfg.jarFile,
    },
  };
}

function broadcastStatus() {
  broadcast('status', getStatusPayload());
}

setInterval(() => {
  if (wss.clients.size > 0) {
    broadcastStatus();
  }
}, 2000);

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'init', payload: { logs: logBuffer, status: getStatusPayload() } }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'command' && typeof msg.command === 'string') {
        sendMcCommand(msg.command);
      }
    } catch {
      // Ignore malformed messages
    }
  });
});

// --- Minecraft Process Control ---
function getMcServerPort() {
  try {
    const propPath = path.join(SERVER_DIR, 'server.properties');
    if (fs.existsSync(propPath)) {
      const m = fs.readFileSync(propPath, 'utf8').match(/^server-port\s*=\s*(\d+)/m);
      if (m) return Number(m[1]);
    }
  } catch {}
  return 25565;
}

function isTcpPortInUse(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', (err) => resolve(err.code === 'EADDRINUSE'));
    tester.once('listening', () => tester.close(() => resolve(false)));
    tester.listen(port, '0.0.0.0');
  });
}

async function startMcServer() {
  if (mcProcess || serverStatus !== 'offline') {
    return { ok: false, error: '伺服器已經在執行或啟動中' };
  }

  const cfg = loadConfig();
  const jarPath = path.join(SERVER_DIR, cfg.jarFile);
  if (!fs.existsSync(jarPath)) {
    return { ok: false, error: `找不到伺服器檔案: ${cfg.jarFile}` };
  }
  if (!fs.existsSync(JAVA_EXE)) {
    return { ok: false, error: `找不到 Java 25: ${JAVA_EXE}` };
  }

  const mcPort = getMcServerPort();
  if (await isTcpPortInUse(mcPort)) {
    const msg = `連接埠 ${mcPort} 已被其他外部進程佔用，請先關閉外部 Minecraft 伺服器`;
    appendLog(`[Dashboard] ${msg}`, 'error');
    return { ok: false, error: msg };
  }

  serverStatus = 'starting';
  serverStartTime = Date.now();
  onlinePlayers.clear();
  appendLog(`[Dashboard] 正在啟動 PaperMC 26.3 (RAM: ${cfg.minRam} ~ ${cfg.maxRam})...`, 'system');
  broadcastStatus();

  const jvmArgs = [
    `-Xms${cfg.minRam}`,
    `-Xmx${cfg.maxRam}`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1',
    '-jar',
    cfg.jarFile,
    'nogui',
  ];

  mcProcess = spawn(JAVA_EXE, jvmArgs, { cwd: SERVER_DIR });

  let stdoutBuf = '';
  mcProcess.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    const lines = stdoutBuf.split('\n');
    stdoutBuf = lines.pop() || '';
    for (const line of lines) {
      appendLog(line, 'stdout');
    }
  });

  let stderrBuf = '';
  mcProcess.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
    const lines = stderrBuf.split('\n');
    stderrBuf = lines.pop() || '';
    for (const line of lines) {
      appendLog(line, 'stderr');
    }
  });

  mcProcess.on('error', (err) => {
    appendLog(`[Dashboard] 伺服器啟動失敗: ${err.message}`, 'error');
    mcProcess = null;
    serverStatus = 'offline';
    serverStartTime = null;
    onlinePlayers.clear();
    broadcastStatus();
  });

  mcProcess.on('close', (code) => {
    if (stdoutBuf) appendLog(stdoutBuf, 'stdout');
    if (stderrBuf) appendLog(stderrBuf, 'stderr');
    appendLog(`[Dashboard] 伺服器已停止 (exit code: ${code})`, 'system');
    mcProcess = null;
    serverStatus = 'offline';
    serverStartTime = null;
    onlinePlayers.clear();
    broadcastStatus();

    if (restartRequested) {
      restartRequested = false;
      setTimeout(() => startMcServer(), 1500);
    }
  });

  return { ok: true };
}

function stopMcServer() {
  if (!mcProcess || serverStatus === 'offline') {
    return { ok: false, error: '伺服器目前未執行' };
  }
  serverStatus = 'stopping';
  appendLog('[Dashboard] 正在傳送 stop 指令以安全儲存並關閉伺服器...', 'system');
  broadcastStatus();
  mcProcess.stdin.write('stop\n');

  const procRef = mcProcess;
  setTimeout(() => {
    if (mcProcess === procRef && serverStatus === 'stopping') {
      appendLog('[Dashboard] 伺服器關閉逾時，強制終止程序', 'stderr');
      procRef.kill('SIGKILL');
    }
  }, 30000);

  return { ok: true };
}

function sendMcCommand(cmd) {
  const trimmed = cmd.trim();
  if (!trimmed) return { ok: false, error: '指令不可為空' };
  if (!mcProcess || serverStatus === 'offline') {
    return { ok: false, error: '伺服器目前未執行' };
  }
  appendLog(`> ${trimmed}`, 'command');
  mcProcess.stdin.write(trimmed + '\n');
  return { ok: true };
}

function yawToFacing(yaw) {
  const norm = ((yaw % 360) + 360) % 360;
  if (norm >= 315 || norm < 45) return 'south';
  if (norm >= 45 && norm < 135) return 'west';
  if (norm >= 135 && norm < 225) return 'north';
  return 'east';
}

function queryPlayerState(playerName, timeoutMs = 2000) {
  const name = String(playerName || '').trim();
  if (!name || !mcProcess || serverStatus === 'offline') {
    return Promise.resolve({ ok: false, error: '伺服器未執行或玩家名稱無效' });
  }
  return new Promise((resolve) => {
    let pos = null;
    let rot = null;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      logWaiters.delete(onLine);
      resolve(result);
    };

    const onLine = (line) => {
      if (line.includes('No entity was found') || line.includes('沒有找到實體')) {
        return finish({ ok: false, error: `玩家 ${name} 目前不在線上` });
      }
      const posMatch = line.match(new RegExp(`${name} has the following entity data:\\s*\\[\\s*([\\d.eE+-]+)d?,\\s*([\\d.eE+-]+)d?,\\s*([\\d.eE+-]+)d?\\s*\\]`));
      if (posMatch) {
        pos = { x: Number(posMatch[1]), y: Number(posMatch[2]), z: Number(posMatch[3]) };
      }
      const rotMatch = line.match(new RegExp(`${name} has the following entity data:\\s*\\[\\s*([\\d.eE+-]+)f?,\\s*([\\d.eE+-]+)f?\\s*\\]`));
      if (rotMatch) {
        const yaw = Number(rotMatch[1]);
        const pitch = Number(rotMatch[2]);
        rot = { yaw, pitch, facing: yawToFacing(yaw) };
      }
      if (pos && rot) {
        finish({ ok: true, player: name, ...pos, ...rot });
      }
    };

    const timer = setTimeout(() => {
      if (pos) {
        finish({ ok: true, player: name, ...pos, yaw: 0, pitch: 0, facing: 'south' });
      } else {
        finish({ ok: false, error: `查詢玩家 ${name} 座標逾時（請確認玩家是否在線上）` });
      }
    }, timeoutMs);

    logWaiters.add(onLine);
    mcProcess.stdin.write(`data get entity ${name} Pos\n`);
    mcProcess.stdin.write(`data get entity ${name} Rotation\n`);
  });
}

// --- server.properties Helpers ---
function readServerProperties() {
  const propPath = path.join(SERVER_DIR, 'server.properties');
  const props = {};
  if (!fs.existsSync(propPath)) return props;
  const lines = fs.readFileSync(propPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      props[k] = v;
    }
  }
  return props;
}

function writeServerProperties(updates) {
  const propPath = path.join(SERVER_DIR, 'server.properties');
  const lines = fs.existsSync(propPath) ? fs.readFileSync(propPath, 'utf8').split(/\r?\n/) : [];
  const handled = new Set();
  const out = lines.map((line) => {
    if (!line || line.startsWith('#')) return line;
    const idx = line.indexOf('=');
    if (idx <= 0) return line;
    const k = line.slice(0, idx).trim();
    if (Object.prototype.hasOwnProperty.call(updates, k)) {
      handled.add(k);
      return `${k}=${updates[k]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!handled.has(k)) {
      out.push(`${k}=${v}`);
    }
  }

  fs.writeFileSync(propPath, out.join('\n'), 'utf8');
}

function readJsonArray(filename) {
  const p = path.join(SERVER_DIR, filename);
  if (!fs.existsSync(p)) return [];
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return [];
  }
}

// --- Registration, Mods & Short-URL Helpers ---
const registerAttempts = new Map();

function formatUuid(rawHex) {
  return rawHex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

async function lookupMojangUuid(username) {
  const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`);
  if (res.status === 404 || res.status === 204) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Mojang API HTTP ${res.status}`);
  }
  const data = await res.json();
  return { name: data.name, uuid: formatUuid(data.id) };
}

function addPlayerToWhitelistFile(name, uuid) {
  const wlPath = path.join(SERVER_DIR, 'whitelist.json');
  const list = readJsonArray('whitelist.json');
  const exists = list.some((entry) => entry.name?.toLowerCase() === name.toLowerCase());
  if (!exists) {
    list.push({ uuid, name });
    fs.writeFileSync(wlPath, JSON.stringify(list, null, 2), 'utf8');
  }
  if (mcProcess && serverStatus === 'online') {
    sendMcCommand(`whitelist add ${name}`);
    sendMcCommand('whitelist reload');
  }
  return !exists;
}

function listDirFiles(dir, allowedExts = null) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => {
      const full = path.join(dir, f);
      if (!fs.statSync(full).isFile()) return false;
      if (!allowedExts) return true;
      return allowedExts.some((ext) => f.toLowerCase().endsWith(ext));
    })
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f));
      return {
        name: f,
        sizeMB: +(stat.size / 1024 ** 2).toFixed(2),
        updatedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function detectServerHubTunnelUrl() {
  if (!fs.existsSync(SERVERHUB_TOKEN_PATH)) return '';
  try {
    const token = fs.readFileSync(SERVERHUB_TOKEN_PATH, 'utf8').replace(/^\uFEFF/, '').trim();
    const res = await fetch('http://127.0.0.1:8799/api/servers', {
      headers: { 'X-Hub-Token': token },
    });
    if (!res.ok) return '';
    const data = await res.json();
    const servers = data.servers || [];
    const gw = servers.find((s) => s.id === 'antigravity-gateway');
    if (gw?.tunnel_url) return gw.tunnel_url;
    const dash = servers.find((s) => s.id === 'minecraft-dashboard');
    return dash?.tunnel_url || '';
  } catch {
    return '';
  }
}

async function createShortUrl(longUrl) {
  try {
    const res = await fetch('https://spoo.me/', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'MinecraftDashboard/1.0',
      },
      body: new URLSearchParams({ url: longUrl }).toString(),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.short_url) {
        return String(data.short_url).replace(/^http:\/\//i, 'https://');
      }
    }
  } catch {
    // fallback below
  }
  try {
    const res = await fetch(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(longUrl)}`);
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text.startsWith('https://') || text.startsWith('http://')) return text;
    }
  } catch {
    // fallback below
  }
  try {
    const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(longUrl)}`);
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text.startsWith('https://') || text.startsWith('http://')) return text;
    }
  } catch {
    // ignore
  }
  return '';
}

async function refreshShortUrl(overrideBaseUrl = '') {
  const cfg = loadConfig();
  const detected = overrideBaseUrl ? '' : await detectServerHubTunnelUrl();
  const baseUrl = (overrideBaseUrl || detected || cfg.publicBaseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return { joinUrl: '', shortUrl: cfg.shortUrl || '' };
  }
  const joinUrl = `${baseUrl}/join`;
  let shortUrl = cfg.shortUrl || '';
  if (cfg.publicBaseUrl !== baseUrl || !shortUrl) {
    const generated = await createShortUrl(joinUrl);
    if (generated) shortUrl = generated;
  }
  cfg.publicBaseUrl = baseUrl;
  cfg.shortUrl = shortUrl;
  saveConfig(cfg);
  return { joinUrl, shortUrl };
}

// --- Public Registration & Client Mods Routes ---
const JOIN_COOKIE = 'mc_join_verified';
const JOIN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function signJoinToken(username, secret) {
  const exp = Date.now() + JOIN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`join:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function resolveAdminMappedPlayer(cfg) {
  const aliases = cfg?.playerAliases || {};
  return aliases.Admin || aliases.admin || aliases['我'] || 'lolicon0924';
}

function getVerifiedJoinUser(req) {
  const cfg = loadConfig();
  if (isRequestAuthenticated(req)) return resolveAdminMappedPlayer(cfg);
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[JOIN_COOKIE];
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', cfg.sessionSecret).update(`join:${payload}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.exp === 'number' && data.exp > Date.now() && data.u) {
      return data.u;
    }
  } catch {
    // ignore
  }
  return null;
}

app.get('/join', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'join.html'));
});

app.get('/player', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'join.html'));
});

// --- Player Users & Stats Helpers ---
function loadUsers() {
  if (!fs.existsSync(USERS_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(USERS_PATH, 'utf8'));
  } catch {
    return [];
  }
}

function saveUsers(users) {
  fs.writeFileSync(USERS_PATH, JSON.stringify(users, null, 2), 'utf8');
}

function findUser(username) {
  const lower = String(username || '').toLowerCase();
  return loadUsers().find((u) => u.username?.toLowerCase() === lower) || null;
}

function upsertUser(username, uuid, password) {
  const users = loadUsers();
  const idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  const defaultOffline = {
    autoSyncMods: true,
    preferredProfile: 'default',
    voiceGroup: '',
    customNotes: '',
  };
  if (idx >= 0) {
    users[idx].uuid = uuid;
    users[idx].passwordHash = hashPassword(password);
    users[idx].updatedAt = new Date().toISOString();
    if (!users[idx].offlineSettings) users[idx].offlineSettings = defaultOffline;
  } else {
    users.push({
      username,
      uuid,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
      offlineSettings: defaultOffline,
    });
  }
  saveUsers(users);
}

function resolvePlayerUuid(username, userRecord = null) {
  const lower = String(username || '').toLowerCase();
  if (!lower) return '';
  const sources = [
    readJsonArray('usercache.json'),
    readJsonArray('whitelist.json'),
    readJsonArray('ops.json'),
  ];
  for (const list of sources) {
    const found = list.find((item) => item?.name?.toLowerCase() === lower && item?.uuid);
    if (found) return found.uuid;
  }
  return userRecord?.uuid || '';
}

function readPlayerStats(uuid, username = '') {
  let base = {
    playHours: 0,
    playMinutes: 0,
    deaths: 0,
    mobKills: 0,
    playerKills: 0,
    jumps: 0,
  };
  let foundFile = false;

  if (uuid) {
    const candidates = [
      path.join(SERVER_DIR, 'world', 'players', 'stats', `${uuid}.json`),
      path.join(SERVER_DIR, 'world', 'stats', `${uuid}.json`),
    ];
    const statsPath = candidates.find((p) => fs.existsSync(p));
    if (statsPath) {
      try {
        const raw = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
        const custom = raw?.stats?.['minecraft:custom'] || {};
        const playTicks = Number(custom['minecraft:play_time'] || 0);
        const playMinutes = Math.floor(playTicks / 20 / 60);
        base = {
          playHours: +(playMinutes / 60).toFixed(1),
          playMinutes,
          deaths: Number(custom['minecraft:deaths'] || 0),
          mobKills: Number(custom['minecraft:mob_kills'] || 0),
          playerKills: Number(custom['minecraft:player_kills'] || 0),
          jumps: Number(custom['minecraft:jump'] || 0),
        };
        foundFile = true;
      } catch {}
    }
  }

  // 結合記憶體中由玩家 ID 追蹤的即時在線時數與死亡數
  const sess = username ? playerSessionStats.get(username.toLowerCase()) : null;
  if (sess?.joinedAt) {
    const extraMins = Math.floor((Date.now() - sess.joinedAt) / 60000);
    base.playMinutes += extraMins;
    base.playHours = +(base.playMinutes / 60).toFixed(1);
    base.deaths += sess.liveDeaths || 0;
    foundFile = true;
  }

  return foundFile ? base : null;
}

// --- Minimal Gzipped NBT Reader for playerdata/<uuid>.dat ---
function readNbtTagValue(buf, state, type) {
  switch (type) {
    case 1: { const v = buf.readInt8(state.o); state.o += 1; return v; }
    case 2: { const v = buf.readInt16BE(state.o); state.o += 2; return v; }
    case 3: { const v = buf.readInt32BE(state.o); state.o += 4; return v; }
    case 4: { const v = buf.readBigInt64BE(state.o); state.o += 8; return v; }
    case 5: { const v = buf.readFloatBE(state.o); state.o += 4; return v; }
    case 6: { const v = buf.readDoubleBE(state.o); state.o += 8; return v; }
    case 7: { const len = buf.readInt32BE(state.o); state.o += 4 + len; return null; }
    case 8: {
      const len = buf.readUInt16BE(state.o);
      state.o += 2;
      const v = buf.toString('utf8', state.o, state.o + len);
      state.o += len;
      return v;
    }
    case 9: {
      const elemType = buf.readUInt8(state.o);
      const len = buf.readInt32BE(state.o + 1);
      state.o += 5;
      const arr = [];
      for (let i = 0; i < len; i++) {
        arr.push(readNbtTagValue(buf, state, elemType));
      }
      return arr;
    }
    case 10: {
      const obj = {};
      while (state.o < buf.length) {
        const t = buf.readUInt8(state.o++);
        if (t === 0) break;
        const nLen = buf.readUInt16BE(state.o);
        state.o += 2;
        const name = buf.toString('utf8', state.o, state.o + nLen);
        state.o += nLen;
        obj[name] = readNbtTagValue(buf, state, t);
      }
      return obj;
    }
    case 11: {
      const len = buf.readInt32BE(state.o);
      state.o += 4;
      const arr = [];
      for (let i = 0; i < len; i++) {
        arr.push(buf.readInt32BE(state.o));
        state.o += 4;
      }
      return arr;
    }
    case 12: { const len = buf.readInt32BE(state.o); state.o += 4 + len * 8; return null; }
    default:
      throw new Error(`Unknown NBT tag type ${type}`);
  }
}

function readPlayerNbtData(uuid) {
  if (!uuid) return null;
  const candidates = [
    path.join(SERVER_DIR, 'world', 'players', 'data', `${uuid}.dat`),
    path.join(SERVER_DIR, 'world', 'playerdata', `${uuid}.dat`),
  ];
  const datPath = candidates.find((p) => fs.existsSync(p));
  if (!datPath) return null;
  try {
    const raw = zlib.gunzipSync(fs.readFileSync(datPath));
    const state = { o: 0 };
    const rootType = raw.readUInt8(state.o++);
    if (rootType !== 10) return null;
    const rootNameLen = raw.readUInt16BE(state.o);
    state.o += 2 + rootNameLen;
    const root = readNbtTagValue(raw, state, 10);

    let location = null;
    if (Array.isArray(root?.Pos) && root.Pos.length >= 3) {
      const dimMap = {
        'minecraft:overworld': 'world',
        'minecraft:the_nether': 'world_nether',
        'minecraft:the_end': 'world_the_end',
      };
      location = {
        x: +Number(root.Pos[0]).toFixed(2),
        y: +Number(root.Pos[1]).toFixed(2),
        z: +Number(root.Pos[2]).toFixed(2),
        yaw: Array.isArray(root.Rotation) ? +Number(root.Rotation[0]).toFixed(2) : 0,
        pitch: Array.isArray(root.Rotation) ? +Number(root.Rotation[1]).toFixed(2) : 0,
        world: dimMap[root.Dimension] || 'world',
      };
    }

    const xp = {
      level: Number(root?.XpLevel || 0),
      progress: +Number(root?.XpP || 0).toFixed(3),
      total: Number(root?.XpTotal || 0),
    };

    const rawInv = Array.isArray(root?.Inventory) ? root.Inventory : [];
    const inventory = rawInv
      .filter((item) => item && item.id)
      .map((item) => {
        const rawId = String(item.id);
        return {
          slot: Number(item.Slot ?? 0),
          id: rawId,
          name: rawId.replace(/^minecraft:/, ''),
          count: Number(item.count ?? item.Count ?? 1),
        };
      })
      .sort((a, b) => a.slot - b.slot);

    let respawnPoint = null;
    if (Array.isArray(root?.respawn?.pos) && root.respawn.pos.length >= 3) {
      respawnPoint = {
        x: Number(root.respawn.pos[0]),
        y: Number(root.respawn.pos[1]),
        z: Number(root.respawn.pos[2]),
        dimension: String(root.respawn.dimension || 'minecraft:overworld'),
      };
    } else if (typeof root?.SpawnX === 'number' && typeof root?.SpawnY === 'number' && typeof root?.SpawnZ === 'number') {
      respawnPoint = {
        x: root.SpawnX,
        y: root.SpawnY,
        z: root.SpawnZ,
        dimension: String(root.SpawnDimension || 'minecraft:overworld'),
      };
    }

    return { location, xp, inventory, respawnPoint };
  } catch {
    return null;
  }
}

function readWorldSpawnPoint() {
  const levelDat = path.join(SERVER_DIR, 'world', 'level.dat');
  if (!fs.existsSync(levelDat)) return null;
  try {
    const raw = zlib.gunzipSync(fs.readFileSync(levelDat));
    const state = { o: 0 };
    const rootType = raw.readUInt8(state.o++);
    if (rootType !== 10) return null;
    const rootNameLen = raw.readUInt16BE(state.o);
    state.o += 2 + rootNameLen;
    const root = readNbtTagValue(raw, state, 10);
    const data = root?.Data;
    if (Array.isArray(data?.spawn?.pos) && data.spawn.pos.length >= 3) {
      return {
        x: Number(data.spawn.pos[0]),
        y: Number(data.spawn.pos[1]),
        z: Number(data.spawn.pos[2]),
        dimension: String(data.spawn.dimension || 'minecraft:overworld'),
      };
    }
    if (typeof data?.SpawnX === 'number' && typeof data?.SpawnY === 'number' && typeof data?.SpawnZ === 'number') {
      return {
        x: data.SpawnX,
        y: data.SpawnY,
        z: data.SpawnZ,
        dimension: 'minecraft:overworld',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function readPlayerLocationFromDat(uuid) {
  return readPlayerNbtData(uuid)?.location || null;
}

function makeBotName(username) {
  return `AFK_${username}`.slice(0, 16);
}

function autoDespawnAfkBotForPlayer(username) {
  const users = loadUsers();
  const idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  if (idx < 0) return;
  const bot = users[idx].afkBot;
  if (bot && bot.active && bot.botName) {
    if (mcProcess && serverStatus === 'online') {
      appendLog(`[Dashboard] 偵測到玩家 ${username} 上線，自動解除掛機假人 ${bot.botName}`, 'system');
      sendMcCommand(`player remove ${bot.botName}`);
    }
    users[idx].afkBot = { ...bot, active: false, stoppedAt: new Date().toISOString() };
    saveUsers(users);
  }
}

app.get('/api/public/info', (req, res) => {
  const verifiedUser = getVerifiedJoinUser(req);
  if (!verifiedUser) {
    return res.json({
      verified: false,
      version: '26.3 (PaperMC)',
    });
  }
  const cfg = loadConfig();
  const mods = listDirFiles(CLIENT_MODS_DIR);
  res.json({
    verified: true,
    username: verifiedUser,
    serverAddress: cfg.serverAddress || 'woody-eden.tun.ply.gg',
    version: '26.3 (PaperMC)',
    modsCount: mods.length,
  });
});

app.get('/api/public/mods', (req, res) => {
  if (!getVerifiedJoinUser(req)) {
    return res.status(401).json({ ok: false, error: '請先完成白名單註冊驗證' });
  }
  res.json(listDirFiles(CLIENT_MODS_DIR));
});

app.get('/api/public/mods/download/:filename', (req, res) => {
  if (!getVerifiedJoinUser(req)) {
    return res.status(401).json({ ok: false, error: '請先完成白名單註冊驗證' });
  }
  const safeName = path.basename(req.params.filename || '');
  const target = path.join(CLIENT_MODS_DIR, safeName);
  if (!safeName || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return res.status(404).json({ ok: false, error: '找不到指定的模組檔案' });
  }
  res.download(target, safeName);
});

const LOCKOUT_MAX_ATTEMPTS = 3;
const LOCKOUT_WINDOW_MS = 60 * 60 * 1000;

function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function loadBannedIps() {
  if (!fs.existsSync(BANNED_IPS_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(BANNED_IPS_PATH, 'utf8'));
  } catch {
    return [];
  }
}

function saveBannedIps(list) {
  fs.writeFileSync(BANNED_IPS_PATH, JSON.stringify(list, null, 2), 'utf8');
}

function isIpPermanentlyBanned(ip) {
  return loadBannedIps().some((entry) => entry.ip === ip);
}

function banIpPermanently(ip, reason) {
  const list = loadBannedIps();
  if (!list.some((entry) => entry.ip === ip)) {
    list.push({ ip, reason, bannedAt: new Date().toISOString() });
    saveBannedIps(list);
  }
}

function recordFailedAttempt(store, ip, reason) {
  const now = Date.now();
  const rec = store.get(ip);
  const next = !rec || rec.resetAt <= now
    ? { count: 1, resetAt: now + LOCKOUT_WINDOW_MS }
    : { count: rec.count + 1, resetAt: rec.resetAt };
  store.set(ip, next);
  if (next.count >= LOCKOUT_MAX_ATTEMPTS) {
    banIpPermanently(ip, reason);
    store.delete(ip);
  }
  return next.count;
}

function isServerHubLocalRequest(req) {
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) {
    return false;
  }
  const remote = req.socket?.remoteAddress || '';
  if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
    return false;
  }
  if (!fs.existsSync(SERVERHUB_TOKEN_PATH)) return false;
  const expected = fs.readFileSync(SERVERHUB_TOKEN_PATH, 'utf8').replace(/^\uFEFF/, '').trim();
  const provided = String(req.headers['x-hub-token'] || '').trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.get('/api/internal/bans', (req, res) => {
  if (!isServerHubLocalRequest(req)) {
    return res.status(403).json({ ok: false, error: '僅限本機 ServerHub 存取' });
  }
  res.json({ ok: true, bans: loadBannedIps() });
});

app.post('/api/internal/bans/unban', (req, res) => {
  if (!isServerHubLocalRequest(req)) {
    return res.status(403).json({ ok: false, error: '僅限本機 ServerHub 存取' });
  }
  const targetIp = String(req.body?.ip || '').trim();
  if (!targetIp) {
    return res.status(400).json({ ok: false, error: '請指定要解鎖的 IP（或 all）' });
  }
  if (targetIp === 'all') {
    saveBannedIps([]);
    loginAttempts.clear();
    registerAttempts.clear();
    return res.json({ ok: true, remaining: [] });
  }
  const next = loadBannedIps().filter((entry) => entry.ip !== targetIp);
  saveBannedIps(next);
  loginAttempts.delete(targetIp);
  registerAttempts.delete(targetIp);
  res.json({ ok: true, remaining: next });
});

app.post('/api/public/register', async (req, res) => {
  const ip = getClientIp(req);
  if (isIpPermanentlyBanned(ip)) {
    return res.status(403).json({ ok: false, error: '此 IP 已被永久封鎖，請聯繫管理員於 ServerHub 本機解鎖' });
  }

  const inviteCode = String(req.body?.inviteCode || '').trim();
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();

  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    return res.status(400).json({ ok: false, error: '無效的 Minecraft ID（須為 3-16 碼英數字或底線）' });
  }
  if (password.length < 6) {
    return res.status(400).json({ ok: false, error: '個人密碼至少須為 6 個字元' });
  }

  const cfg = loadConfig();
  if (!inviteCode || inviteCode !== cfg.inviteCode) {
    const count = recordFailedAttempt(registerAttempts, ip, '註冊通關密碼連續錯誤 3 次');
    const left = Math.max(0, LOCKOUT_MAX_ATTEMPTS - count);
    return res.status(left > 0 ? 401 : 403).json({
      ok: false,
      error: left > 0 ? `通關密碼錯誤（剩餘 ${left} 次機會）` : '錯誤次數已達上限，此 IP 已被永久封鎖（僅限 ServerHub 解鎖）',
    });
  }
  registerAttempts.delete(ip);

  try {
    const profile = await lookupMojangUuid(username);
    if (!profile) {
      return res.status(404).json({ ok: false, error: `找不到正版 Minecraft Java 帳號：${username}` });
    }
    const added = addPlayerToWhitelistFile(profile.name, profile.uuid);
    upsertUser(profile.name, profile.uuid, password);
    const joinToken = signJoinToken(profile.name, cfg.sessionSecret);
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(JOIN_COOKIE, joinToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: JOIN_TTL_MS,
      path: '/',
    });
    res.json({
      ok: true,
      name: profile.name,
      alreadyWhitelisted: !added,
      serverAddress: cfg.serverAddress || 'woody-eden.tun.ply.gg',
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: `查詢 Mojang 帳號失敗：${err.message}` });
  }
});

app.post('/api/public/login', (req, res) => {
  const ip = getClientIp(req);
  if (isIpPermanentlyBanned(ip)) {
    return res.status(403).json({ ok: false, error: '此 IP 已被永久封鎖，請聯繫管理員於 ServerHub 本機解鎖' });
  }

  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const user = findUser(username);

  if (!user || !verifyPassword(password, user.passwordHash)) {
    const count = recordFailedAttempt(registerAttempts, ip, '用戶面板登入連續錯誤 3 次');
    const left = Math.max(0, LOCKOUT_MAX_ATTEMPTS - count);
    return res.status(left > 0 ? 401 : 403).json({
      ok: false,
      error: left > 0 ? `帳號或密碼錯誤（剩餘 ${left} 次機會）` : '錯誤次數已達上限，此 IP 已被永久封鎖（僅限 ServerHub 解鎖）',
    });
  }

  registerAttempts.delete(ip);
  const cfg = loadConfig();
  const joinToken = signJoinToken(user.username, cfg.sessionSecret);
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(JOIN_COOKIE, joinToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: JOIN_TTL_MS,
    path: '/',
  });
  res.json({ ok: true, name: user.username });
});

app.post('/api/public/logout', (req, res) => {
  res.clearCookie(JOIN_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/player/profile', (req, res) => {
  const username = getVerifiedJoinUser(req);
  if (!username) {
    return res.status(401).json({ ok: false, error: '請先登入用戶面板' });
  }
  const cfg = loadConfig();
  const user = findUser(username);
  const wl = readJsonArray('whitelist.json');
  const ops = readJsonArray('ops.json');
  const wlEntry = wl.find((w) => w.name?.toLowerCase() === username.toLowerCase());
  const uuid = resolvePlayerUuid(username, user);
  const isOp = ops.some((o) => o.name?.toLowerCase() === username.toLowerCase());
  const isOnline = Array.from(onlinePlayers).some((p) => p.toLowerCase() === username.toLowerCase());
  const nbt = readPlayerNbtData(uuid);

  res.json({
    ok: true,
    username,
    uuid,
    online: isOnline,
    whitelisted: Boolean(wlEntry),
    isOp,
    serverStatus,
    serverAddress: cfg.serverAddress || 'woody-eden.tun.ply.gg',
    stats: readPlayerStats(uuid, username),
    xp: nbt?.xp || { level: 0, progress: 0, total: 0 },
    inventory: nbt?.inventory || [],
    lastLocation: nbt?.location || user?.lastLocation || null,
    afkBot: user?.afkBot || { active: false },
    offlineSettings: user?.offlineSettings || {
      autoSyncMods: true,
      preferredProfile: 'default',
      voiceGroup: '',
      customNotes: '',
    },
  });
});

app.post('/api/player/afk/start', (req, res) => {
  const username = getVerifiedJoinUser(req);
  if (!username) {
    return res.status(401).json({ ok: false, error: '請先登入用戶面板' });
  }
  if (!mcProcess || serverStatus !== 'online') {
    return res.status(400).json({ ok: false, error: 'Minecraft 伺服器目前離線，請先啟動伺服器' });
  }
  const isOnline = Array.from(onlinePlayers).some((p) => p.toLowerCase() === username.toLowerCase());
  if (isOnline) {
    return res.status(400).json({ ok: false, error: '您目前已在遊戲中，請先登出遊戲再啟動離線掛機' });
  }

  const users = loadUsers();
  let idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  if (idx < 0 && isRequestAuthenticated(req)) {
    users.push({
      username,
      uuid: resolvePlayerUuid(username),
      passwordHash: '',
      createdAt: new Date().toISOString(),
      offlineSettings: { autoSyncMods: true, preferredProfile: 'default', voiceGroup: '', customNotes: '' },
    });
    idx = users.length - 1;
  }
  if (idx < 0) {
    return res.status(404).json({ ok: false, error: '找不到用戶資料' });
  }
  if (users[idx].afkBot?.active) {
    return res.status(400).json({ ok: false, error: `每人限申請一個假人，您的假人 ${users[idx].afkBot.botName} 已在掛機中` });
  }

  const realUuid = resolvePlayerUuid(users[idx].username, users[idx]);
  if (realUuid && realUuid !== users[idx].uuid) {
    users[idx].uuid = realUuid;
  }
  const loc = readPlayerLocationFromDat(realUuid) || users[idx].lastLocation || null;
  if (!loc) {
    return res.status(400).json({ ok: false, error: '找不到您的座標紀錄，請先進入伺服器遊玩一次並登出後再申請' });
  }
  users[idx].lastLocation = loc;

  const botName = makeBotName(users[idx].username);
  const attackPerSecond = req.body?.attackPerSecond !== false;

  sendMcCommand(`player spawn ${botName} ${loc.x} ${loc.y} ${loc.z} ${loc.world}`);
  setTimeout(() => {
    if (mcProcess && serverStatus === 'online') {
      sendMcCommand(`player ${botName} look ${loc.yaw} ${loc.pitch}`);
      if (attackPerSecond) {
        sendMcCommand(`player ${botName} attack interval 20`);
      }
    }
  }, 800);

  const afkBot = {
    active: true,
    botName,
    attackPerSecond,
    ...loc,
    startedAt: new Date().toISOString(),
  };
  users[idx].afkBot = afkBot;
  saveUsers(users);
  res.json({ ok: true, afkBot });
});

app.post('/api/player/afk/stop', (req, res) => {
  const username = getVerifiedJoinUser(req);
  if (!username) {
    return res.status(401).json({ ok: false, error: '請先登入用戶面板' });
  }
  const users = loadUsers();
  const idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  if (idx < 0 || !users[idx].afkBot?.active) {
    return res.status(400).json({ ok: false, error: '目前沒有運行中的掛機假人' });
  }
  const botName = users[idx].afkBot.botName;
  if (mcProcess && serverStatus === 'online') {
    sendMcCommand(`player remove ${botName}`);
  }
  users[idx].afkBot = { ...users[idx].afkBot, active: false, stoppedAt: new Date().toISOString() };
  saveUsers(users);
  res.json({ ok: true, afkBot: users[idx].afkBot });
});

app.put('/api/player/password', (req, res) => {
  const username = getVerifiedJoinUser(req);
  if (!username) {
    return res.status(401).json({ ok: false, error: '請先登入用戶面板' });
  }
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '').trim();
  if (newPassword.length < 6) {
    return res.status(400).json({ ok: false, error: '新密碼至少須為 6 個字元' });
  }

  const users = loadUsers();
  const idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  if (idx < 0 || !verifyPassword(currentPassword, users[idx].passwordHash)) {
    return res.status(401).json({ ok: false, error: '目前密碼錯誤' });
  }
  users[idx].passwordHash = hashPassword(newPassword);
  users[idx].updatedAt = new Date().toISOString();
  saveUsers(users);
  res.json({ ok: true });
});

app.put('/api/player/settings', (req, res) => {
  const username = getVerifiedJoinUser(req);
  if (!username) {
    return res.status(401).json({ ok: false, error: '請先登入用戶面板' });
  }
  const incoming = req.body?.offlineSettings;
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ ok: false, error: '無效的設定格式' });
  }
  const users = loadUsers();
  let idx = users.findIndex((u) => u.username?.toLowerCase() === username.toLowerCase());
  if (idx < 0 && isRequestAuthenticated(req)) {
    users.push({
      username,
      uuid: resolvePlayerUuid(username),
      passwordHash: '',
      createdAt: new Date().toISOString(),
      offlineSettings: { autoSyncMods: true, preferredProfile: 'default', voiceGroup: '', customNotes: '' },
    });
    idx = users.length - 1;
  }
  if (idx < 0) {
    return res.status(404).json({ ok: false, error: '找不到用戶資料（請重新註冊綁定密碼）' });
  }
  users[idx].offlineSettings = {
    autoSyncMods: Boolean(incoming.autoSyncMods),
    preferredProfile: String(incoming.preferredProfile || 'default').slice(0, 40),
    voiceGroup: String(incoming.voiceGroup || '').slice(0, 40),
    customNotes: String(incoming.customNotes || '').slice(0, 300),
  };
  users[idx].updatedAt = new Date().toISOString();
  saveUsers(users);
  res.json({ ok: true, offlineSettings: users[idx].offlineSettings });
});

// --- Public Auth & Health Routes ---
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'minecraft-dashboard' });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ authenticated: isRequestAuthenticated(req) });
});

app.post('/api/auth/login', (req, res) => {
  const ip = getClientIp(req);
  if (isIpPermanentlyBanned(ip)) {
    return res.status(403).json({ ok: false, error: '此 IP 已被永久封鎖，請於 ServerHub 本機解鎖' });
  }

  const password = String(req.body?.password || '');
  const cfg = loadConfig();
  if (!verifyPassword(password, cfg.passwordHash)) {
    const count = recordFailedAttempt(loginAttempts, ip, 'Dashboard 登入密碼連續錯誤 3 次');
    const left = Math.max(0, LOCKOUT_MAX_ATTEMPTS - count);
    return res.status(left > 0 ? 401 : 403).json({
      ok: false,
      error: left > 0 ? `密碼錯誤（剩餘 ${left} 次機會）` : '錯誤次數已達上限，此 IP 已被永久封鎖（僅限 ServerHub 解鎖）',
    });
  }

  loginAttempts.delete(ip);
  const token = signSessionToken(cfg.sessionSecret);
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

// --- Auth Middleware for Protected APIs ---
app.use('/api', (req, res, next) => {
  if (!isRequestAuthenticated(req)) {
    return res.status(401).json({ ok: false, error: '未授權，請先登入' });
  }
  next();
});

// --- Protected REST API Routes ---
app.get('/api/status', (req, res) => {
  res.json(getStatusPayload());
});

app.post('/api/server/start', async (req, res) => {
  const result = await startMcServer();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/server/stop', (req, res) => {
  restartRequested = false;
  const result = stopMcServer();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/server/restart', async (req, res) => {
  if (serverStatus === 'offline') {
    const result = await startMcServer();
    return res.status(result.ok ? 200 : 400).json(result);
  }
  restartRequested = true;
  const result = stopMcServer();
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/server/command', (req, res) => {
  const result = sendMcCommand(req.body?.command || '');
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/server/nl-command', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  const execute = Boolean(req.body?.execute);
  const cfg = loadConfig();
  const translated = await translateNaturalCommand(text, {
    aliases: cfg.playerAliases || { '我': 'lolicon0924' },
    queryPlayerState,
  });
  if (!translated.ok) {
    return res.status(400).json({ ok: false, error: translated.error });
  }
  if (!execute) {
    return res.json({
      ok: true,
      executed: false,
      command: translated.command,
      description: translated.description,
      playerState: translated.playerState || null,
    });
  }
  const execRes = sendMcCommand(translated.command);
  if (!execRes.ok) {
    return res.status(400).json({
      ok: false,
      executed: false,
      command: translated.command,
      description: translated.description,
      error: execRes.error,
    });
  }
  return res.json({
    ok: true,
    executed: true,
    command: translated.command,
    description: translated.description,
    playerState: translated.playerState || null,
  });
});

app.get('/api/players/aliases', (req, res) => {
  const cfg = loadConfig();
  res.json({ ok: true, aliases: cfg.playerAliases || {} });
});

app.put('/api/players/aliases', (req, res) => {
  const alias = String(req.body?.alias || '').trim();
  const player = String(req.body?.player || '').trim();
  if (!alias || !player) {
    return res.status(400).json({ ok: false, error: '綽號與玩家 ID 皆不可為空' });
  }
  if (!/^[A-Za-z0-9_]{1,16}$/.test(player)) {
    return res.status(400).json({ ok: false, error: '玩家 ID 格式不正確（限 1-16 字元英數底線）' });
  }
  const cfg = loadConfig();
  cfg.playerAliases = { ...(cfg.playerAliases || {}), [alias]: player };
  saveConfig(cfg);
  res.json({ ok: true, aliases: cfg.playerAliases });
});

app.delete('/api/players/aliases/:alias', (req, res) => {
  const alias = decodeURIComponent(String(req.params.alias || '')).trim();
  const cfg = loadConfig();
  if (!alias || !cfg.playerAliases || !(alias in cfg.playerAliases)) {
    return res.status(404).json({ ok: false, error: '找不到指定的綽號對應' });
  }
  delete cfg.playerAliases[alias];
  saveConfig(cfg);
  res.json({ ok: true, aliases: cfg.playerAliases });
});

app.get('/api/settings', (req, res) => {
  const cfg = loadConfig();
  res.json({
    properties: readServerProperties(),
    jvm: { minRam: cfg.minRam, maxRam: cfg.maxRam },
  });
});

app.put('/api/settings', (req, res) => {
  const { properties, jvm, newPassword } = req.body || {};
  if (properties && typeof properties === 'object') {
    writeServerProperties(properties);
  }
  const current = loadConfig();
  let cfgDirty = false;
  if (jvm && typeof jvm === 'object') {
    if (jvm.minRam) { current.minRam = String(jvm.minRam); cfgDirty = true; }
    if (jvm.maxRam) { current.maxRam = String(jvm.maxRam); cfgDirty = true; }
  }
  if (typeof newPassword === 'string' && newPassword.trim().length >= 6) {
    current.passwordHash = hashPassword(newPassword.trim());
    cfgDirty = true;
  }
  if (cfgDirty) saveConfig(current);
  broadcastStatus();
  res.json({ ok: true });
});

app.get('/api/players', (req, res) => {
  res.json({
    online: Array.from(onlinePlayers),
    whitelist: readJsonArray('whitelist.json'),
    ops: readJsonArray('ops.json'),
    banned: readJsonArray('banned-players.json'),
  });
});

app.post('/api/players/action', (req, res) => {
  const { action, player } = req.body || {};
  if (!player || !/^[A-Za-z0-9_]{1,16}$/.test(player)) {
    return res.status(400).json({ ok: false, error: '無效的 Minecraft 玩家名稱' });
  }
  if (action === 'returnSpawnpoint') {
    const uuid = resolvePlayerUuid(player);
    const nbt = readPlayerNbtData(uuid);
    const sp = nbt?.respawnPoint || readWorldSpawnPoint();
    if (!sp) {
      return res.status(400).json({ ok: false, error: `無法取得 ${player} 的重生點或世界出生點座標` });
    }
    const dim = sp.dimension || 'minecraft:overworld';
    const cmd = `execute in ${dim} run tp ${player} ${sp.x} ${sp.y} ${sp.z}`;
    const result = sendMcCommand(cmd);
    return res.status(result.ok ? 200 : 400).json({ ...result, command: cmd, spawnPoint: sp });
  }
  const cmdMap = {
    kick: `kick ${player}`,
    op: `op ${player}`,
    deop: `deop ${player}`,
    ban: `ban ${player}`,
    pardon: `pardon ${player}`,
    whitelistAdd: `whitelist add ${player}`,
    whitelistRemove: `whitelist remove ${player}`,
    giveXp30: `xp add ${player} 30 levels`,
    setSpawnpoint: `spawnpoint ${player}`,
  };
  const cmd = cmdMap[action];
  if (!cmd) {
    return res.status(400).json({ ok: false, error: '不支援的操作' });
  }
  const result = sendMcCommand(cmd);
  res.status(result.ok ? 200 : 400).json(result);
});

app.get('/api/backups', (req, res) => {
  const files = fs.readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const stat = fs.statSync(path.join(BACKUPS_DIR, f));
      return {
        name: f,
        sizeMB: +(stat.size / 1024 ** 2).toFixed(2),
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(files);
});

function waitForSaveComplete(timeoutMs = 2500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      logWaiters.delete(onLine);
      resolve();
    };
    const onLine = (line) => {
      if (line.includes('Saved the game') || line.includes('已儲存遊戲')) {
        setTimeout(finish, 150);
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    logWaiters.add(onLine);
  });
}

app.post('/api/backups', async (req, res) => {
  const worldFolders = ['world', 'world_nether', 'world_the_end'].filter((dir) =>
    fs.existsSync(path.join(SERVER_DIR, dir))
  );
  if (worldFolders.length === 0) {
    return res.status(400).json({ ok: false, error: '尚未產生世界資料夾（請先啟動伺服器一次）' });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outName = `world-backup-${stamp}.zip`;
  const outPath = path.join(BACKUPS_DIR, outName);
  const wasOnline = Boolean(mcProcess && serverStatus === 'online');

  if (wasOnline) {
    sendMcCommand('save-off');
    sendMcCommand('save-all');
    await waitForSaveComplete(2500);
  }

  try {
    await new Promise((resolve, reject) => {
      execFile(
        'tar.exe',
        ['-a', '-cf', outPath, '--exclude=session.lock', '--exclude=*/session.lock', ...worldFolders],
        { cwd: SERVER_DIR },
        (err, _stdout, stderr) => {
          if (err) {
            return reject(new Error(stderr?.trim() || err.message));
          }
          resolve();
        }
      );
    });
    res.json({ ok: true, name: outName });
  } catch (err) {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {}
    res.status(500).json({ ok: false, error: `備份失敗: ${err.message}` });
  } finally {
    if (wasOnline && mcProcess && serverStatus === 'online') {
      sendMcCommand('save-on');
    }
  }
});

app.post('/api/network/playit/start', (req, res) => {
  if (!fs.existsSync(PLAYIT_EXE)) {
    return res.status(404).json({ ok: false, error: '找不到 playit.exe' });
  }
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '""', 'playit.exe'], {
      cwd: ROOT_DIR,
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
    child.unref();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- File Upload Helpers (Server Jars, Plugins, Client Mods) ---
function makeMulter(destDir, allowedExts, maxSizeMB) {
  return multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, destDir),
      filename: (req, file, cb) => {
        const clean = path.basename(file.originalname).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
        cb(null, clean);
      },
    }),
    limits: { fileSize: maxSizeMB * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const lower = file.originalname.toLowerCase();
      if (allowedExts.some((ext) => lower.endsWith(ext))) {
        cb(null, true);
      } else {
        cb(new Error(`僅支援 ${allowedExts.join(', ')} 檔案格式`));
      }
    },
  });
}

const uploadServerJar = makeMulter(SERVER_DIR, ['.jar'], 250);
const uploadPlugin = makeMulter(PLUGINS_DIR, ['.jar'], 150);
const uploadClientMod = makeMulter(CLIENT_MODS_DIR, ['.jar', '.zip', '.mrpack'], 500);

app.get('/api/files', (req, res) => {
  const cfg = loadConfig();
  res.json({
    activeJar: cfg.jarFile,
    serverJars: listDirFiles(SERVER_DIR, ['.jar']),
    plugins: listDirFiles(PLUGINS_DIR, ['.jar']),
    clientMods: listDirFiles(CLIENT_MODS_DIR),
  });
});

app.post('/api/files/server-jar', uploadServerJar.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: '未收到檔案' });
  const activate = req.body?.activate === 'true';
  if (activate) {
    const cfg = loadConfig();
    cfg.jarFile = req.file.filename;
    saveConfig(cfg);
    broadcastStatus();
  }
  res.json({ ok: true, filename: req.file.filename, activated: activate });
});

app.post('/api/files/server-jar/activate', (req, res) => {
  const safeName = path.basename(req.body?.filename || '');
  if (!safeName || !fs.existsSync(path.join(SERVER_DIR, safeName))) {
    return res.status(404).json({ ok: false, error: '找不到指定的伺服器核心' });
  }
  const cfg = loadConfig();
  cfg.jarFile = safeName;
  saveConfig(cfg);
  broadcastStatus();
  res.json({ ok: true, activeJar: safeName });
});

app.post('/api/files/plugin', uploadPlugin.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: '未收到檔案' });
  res.json({ ok: true, filename: req.file.filename });
});

app.delete('/api/files/plugin/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  const target = path.join(PLUGINS_DIR, safeName);
  if (!safeName || !fs.existsSync(target)) {
    return res.status(404).json({ ok: false, error: '找不到外掛檔案' });
  }
  fs.unlinkSync(target);
  res.json({ ok: true });
});

app.post('/api/files/client-mod', uploadClientMod.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: '未收到檔案' });
  res.json({ ok: true, filename: req.file.filename });
});

app.delete('/api/files/client-mod/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  const target = path.join(CLIENT_MODS_DIR, safeName);
  if (!safeName || !fs.existsSync(target)) {
    return res.status(404).json({ ok: false, error: '找不到模組檔案' });
  }
  fs.unlinkSync(target);
  res.json({ ok: true });
});

app.get('/api/network/invite', async (req, res) => {
  const detected = await detectServerHubTunnelUrl();
  const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const reqProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const hostBase = reqHost.includes('trycloudflare.com') ? `${reqProto === 'https' ? 'https' : 'https'}://${reqHost}` : '';
  const liveBase = detected || hostBase;
  if (liveBase && liveBase !== loadConfig().publicBaseUrl) {
    await refreshShortUrl(liveBase).catch(() => {});
  }
  const cfg = loadConfig();
  res.json({
    inviteCode: cfg.inviteCode,
    serverAddress: cfg.serverAddress || 'woody-eden.tun.ply.gg',
    publicBaseUrl: cfg.publicBaseUrl || '',
    joinUrl: cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/join` : '',
    shortUrl: cfg.shortUrl || '',
  });
});

app.put('/api/network/invite', async (req, res) => {
  const cfg = loadConfig();
  if (typeof req.body?.inviteCode === 'string' && req.body.inviteCode.trim()) {
    cfg.inviteCode = req.body.inviteCode.trim();
  }
  if (typeof req.body?.serverAddress === 'string' && req.body.serverAddress.trim()) {
    cfg.serverAddress = req.body.serverAddress.trim();
  }
  saveConfig(cfg);
  if (typeof req.body?.publicBaseUrl === 'string' && req.body.publicBaseUrl.trim()) {
    await refreshShortUrl(req.body.publicBaseUrl.trim());
  }
  const updated = loadConfig();
  res.json({
    ok: true,
    inviteCode: updated.inviteCode,
    serverAddress: updated.serverAddress,
    publicBaseUrl: updated.publicBaseUrl || '',
    joinUrl: updated.publicBaseUrl ? `${updated.publicBaseUrl}/join` : '',
    shortUrl: updated.shortUrl || '',
  });
});

app.post('/api/network/shorturl', async (req, res) => {
  const baseUrl = String(req.body?.publicBaseUrl || '').trim();
  const result = await refreshShortUrl(baseUrl);
  res.json({ ok: true, ...result });
});

app.use((err, req, res, next) => {
  if (err) {
    return res.status(400).json({ ok: false, error: err.message || '請求處理失敗' });
  }
  next();
});

// --- Start Dashboard ---
const port = initialCfg.port || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Minecraft Web Dashboard running at http://localhost:${port}`);
  for (const delayMs of [5000, 12000, 25000]) {
    setTimeout(() => {
      refreshShortUrl().catch(() => {});
    }, delayMs);
  }
  if (initialCfg.autoStart) {
    startMcServer();
  }
});
