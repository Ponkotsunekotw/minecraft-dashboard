// Minecraft 26.3 (PaperMC / Java Edition) AI 自然語言轉指令轉換器

const ITEM_MAP = {
  鑽石: 'diamond',
  鑽石塊: 'diamond_block',
  鑽石劍: 'diamond_sword',
  附魔劍: 'diamond_sword',
  劍: 'diamond_sword',
  鑽石鎬: 'diamond_pickaxe',
  附魔鎬: 'diamond_pickaxe',
  鎬: 'diamond_pickaxe',
  鑽石斧: 'diamond_axe',
  斧: 'diamond_axe',
  鑽石鏟: 'diamond_shovel',
  鏟: 'diamond_shovel',
  鑽石鋤: 'diamond_hoe',
  鑽石頭盔: 'diamond_helmet',
  鑽石胸甲: 'diamond_chestplate',
  鑽石護腿: 'diamond_leggings',
  鑽石靴子: 'diamond_boots',
  獄髓錠: 'netherite_ingot',
  下界合金錠: 'netherite_ingot',
  獄髓塊: 'netherite_block',
  獄髓劍: 'netherite_sword',
  獄髓鎬: 'netherite_pickaxe',
  獄髓斧: 'netherite_axe',
  鐵錠: 'iron_ingot',
  鐵塊: 'iron_block',
  鐵劍: 'iron_sword',
  鐵鎬: 'iron_pickaxe',
  金錠: 'gold_ingot',
  金塊: 'gold_block',
  綠寶石: 'emerald',
  綠寶石塊: 'emerald_block',
  煤炭: 'coal',
  紅石: 'redstone',
  青金石: 'lapis_lazuli',
  木頭: 'oak_log',
  橡木原木: 'oak_log',
  橡木木材: 'oak_planks',
  木材: 'oak_planks',
  木板: 'oak_planks',
  石頭: 'stone',
  圓石: 'cobblestone',
  鵝卵石: 'cobblestone',
  泥土: 'dirt',
  草方塊: 'grass_block',
  沙子: 'sand',
  玻璃: 'glass',
  黑曜石: 'obsidian',
  基岩: 'bedrock',
  磚塊: 'bricks',
  石英塊: 'quartz_block',
  螢光石: 'glowstone',
  海燈籠: 'sea_lantern',
  火把: 'torch',
  工作台: 'crafting_table',
  熔爐: 'furnace',
  箱子: 'chest',
  儲物箱: 'chest',
  床: 'red_bed',
  炸藥: 'tnt',
  tnt: 'tnt',
  水桶: 'water_bucket',
  岩漿桶: 'lava_bucket',
  麵包: 'bread',
  蘋果: 'apple',
  金蘋果: 'golden_apple',
  附魔金蘋果: 'enchanted_golden_apple',
  牛排: 'cooked_beef',
  熟牛排: 'cooked_beef',
  弓: 'bow',
  附魔弓: 'bow',
  弩: 'crossbow',
  箭: 'arrow',
  盾牌: 'shield',
  鞘翅: 'elytra',
  煙火: 'firework_rocket',
  終界珍珠: 'ender_pearl',
  不死圖騰: 'totem_of_undying',
  經驗瓶: 'experience_bottle',
  指令方塊: 'command_block',
  空氣: 'air',
};

const ENTITY_MAP = {
  苦力怕: 'creeper',
  殭屍: 'zombie',
  骷髏: 'skeleton',
  蜘蛛: 'spider',
  終界使者: 'enderman',
  安德: 'enderman',
  史萊姆: 'slime',
  凋零骷髏: 'wither_skeleton',
  終界龍: 'ender_dragon',
  凋零怪: 'wither',
  鐵傀儡: 'iron_golem',
  雪傀儡: 'snow_golem',
  村民: 'villager',
  豬: 'pig',
  牛: 'cow',
  羊: 'sheep',
  雞: 'chicken',
  狼: 'wolf',
  貓: 'cat',
  馬: 'horse',
  蜜蜂: 'bee',
  閃電: 'lightning_bolt',
  經驗球: 'experience_orb',
};

const ENCHANT_MAP = {
  鋒利: 'sharpness',
  不死剋星: 'smite',
  節肢剋星: 'bane_of_arthropods',
  擊退: 'knockback',
  火焰附加: 'fire_aspect',
  掠奪: 'looting',
  搶奪: 'looting',
  橫掃之刃: 'sweeping_edge',
  保護: 'protection',
  火焰保護: 'fire_protection',
  摔落保護: 'feather_falling',
  爆炸保護: 'blast_protection',
  彈射物保護: 'projectile_protection',
  水中呼吸: 'respiration',
  水下速掘: 'aqua_affinity',
  深海漫遊: 'depth_strider',
  冰霜行者: 'frost_walker',
  荊棘: 'thorns',
  效率: 'efficiency',
  絲綢之觸: 'silk_touch',
  精準採集: 'silk_touch',
  幸運: 'fortune',
  時運: 'fortune',
  耐久: 'unbreaking',
  經驗修補: 'mending',
  修補: 'mending',
  力量: 'power',
  衝擊: 'punch',
  火矢: 'flame',
  無限: 'infinity',
  忠誠: 'loyalty',
  激流: 'riptide',
  引雷: 'channeling',
  穿透: 'piercing',
  快速裝填: 'quick_charge',
};

const GAMEMODE_MAP = {
  創造: 'creative',
  創造模式: 'creative',
  生存: 'survival',
  生存模式: 'survival',
  冒險: 'adventure',
  冒險模式: 'adventure',
  旁觀: 'spectator',
  旁觀模式: 'spectator',
  觀察者: 'spectator',
};

const CN_NUM_MAP = {
  一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  I: 1, II: 2, III: 3, IV: 4, V: 5,
};

function parseLevel(raw) {
  if (!raw) return 1;
  const s = String(raw).trim().toUpperCase();
  if (CN_NUM_MAP[s]) return CN_NUM_MAP[s];
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.min(255, n) : 1;
}

function resolveTarget(raw, aliases = {}) {
  const t = String(raw || '').trim();
  if (!t || /^(大家|所有人|全部人|全體|全部玩家|所有玩家)$/.test(t)) return '@a';
  if (/^(最近|最近的玩家)$/.test(t)) return '@p';
  if (/^(所有實體|全部實體)$/.test(t)) return '@e';
  if (/^(隨機|隨機玩家)$/.test(t)) return '@r';
  if (aliases[t]) return aliases[t];
  return t;
}

function resolveItem(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^minecraft:/i, '')
    .replace(/(?:平台|地板|牆壁|牆|方塊|塊)$/, (m) => (ITEM_MAP[m] ? m : (m === '平台' || m === '地板' || m === '牆壁' || m === '牆' ? '' : m)))
    .trim();
  const lower = cleaned.toLowerCase();
  if (ITEM_MAP[cleaned]) return `minecraft:${ITEM_MAP[cleaned]}`;
  if (ITEM_MAP[lower]) return `minecraft:${ITEM_MAP[lower]}`;
  if (/^[a-z0-9_]+$/i.test(cleaned)) return `minecraft:${lower}`;
  return null;
}

function resolveEntity(raw) {
  const cleaned = String(raw || '').trim().replace(/^minecraft:/i, '').replace(/^[一\d]+\s*[隻個頭匹只]?\s*/, '');
  const lower = cleaned.toLowerCase();
  if (ENTITY_MAP[cleaned]) return `minecraft:${ENTITY_MAP[cleaned]}`;
  if (ENTITY_MAP[lower]) return `minecraft:${ENTITY_MAP[lower]}`;
  if (/^[a-z0-9_]+$/i.test(cleaned)) return `minecraft:${lower}`;
  return null;
}

function parseCount(raw) {
  if (!raw) return 1;
  const s = String(raw).trim();
  if (/組/.test(s)) {
    const m = s.match(/(\d+)/);
    return (m ? Number(m[1]) : 1) * 64;
  }
  if (/^(一|1)\s*[把個顆件塊根瓶張只隻]?$/.test(s)) return 1;
  const n = Number(s.replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.min(2304, n) : 1;
}

function offsetCoord(base, delta) {
  if (base.startsWith('~')) {
    const baseNum = Number(base.slice(1) || 0);
    const d = baseNum + delta;
    return d === 0 ? '~' : `~${d}`;
  }
  return String(Number(base) + delta);
}

function parseEnchantedItem(rawItemPhrase) {
  let phrase = String(rawItemPhrase || '').trim();
  const enchants = {};
  const enchantKeys = Object.keys(ENCHANT_MAP).sort((a, b) => b.length - a.length);
  const keyPat = enchantKeys.join('|');
  const re = new RegExp(`(${keyPat})\\s*([一二兩三四五六七八九十]|IV|III|II|I|V|\\d+)?`, 'gi');

  let matchedAny = false;
  phrase = phrase.replace(re, (_full, name, lvl) => {
    matchedAny = true;
    const id = `minecraft:${ENCHANT_MAP[name]}`;
    enchants[id] = parseLevel(lvl);
    return ' ';
  });

  if (!matchedAny) {
    const item = resolveItem(phrase);
    return item ? { item, enchants: null } : null;
  }

  const leftOver = phrase.replace(/(?:的|附魔|等級|級)/g, '').trim();
  let item = resolveItem(leftOver);
  if (!item) {
    if (/劍/.test(rawItemPhrase)) item = 'minecraft:diamond_sword';
    else if (/鎬/.test(rawItemPhrase)) item = 'minecraft:diamond_pickaxe';
    else if (/斧/.test(rawItemPhrase)) item = 'minecraft:diamond_axe';
    else if (/弓/.test(rawItemPhrase)) item = 'minecraft:bow';
    else if (/胸甲|盔甲/.test(rawItemPhrase)) item = 'minecraft:diamond_chestplate';
    else if (/頭盔/.test(rawItemPhrase)) item = 'minecraft:diamond_helmet';
    else if (/護腿/.test(rawItemPhrase)) item = 'minecraft:diamond_leggings';
    else if (/靴子/.test(rawItemPhrase)) item = 'minecraft:diamond_boots';
  }
  if (!item) return null;
  return { item, enchants };
}

function buildSpatialFillInFront(state, width, depth, height, block, opts = {}) {
  const px = Math.floor(state.x);
  const py = Math.floor(state.y);
  const pz = Math.floor(state.z);
  const facing = state.facing || 'south';

  // 前方單位向量 (fx, fz) 與 右方單位向量 (rx, rz)
  let fx = 0, fz = 1, rx = -1, rz = 0; // south (+Z)
  if (facing === 'north') { fx = 0; fz = -1; rx = 1; rz = 0; }
  else if (facing === 'east') { fx = 1; fz = 0; rx = 0; rz = 1; }
  else if (facing === 'west') { fx = -1; fz = 0; rx = 0; rz = -1; }

  const startDist = opts.startDist ?? 2;
  const halfLeft = -Math.floor(width / 2);
  const halfRight = halfLeft + width - 1;

  const c1x = px + fx * startDist + rx * halfLeft;
  const c1z = pz + fz * startDist + rz * halfLeft;
  const c2x = px + fx * (startDist + depth - 1) + rx * halfRight;
  const c2z = pz + fz * (startDist + depth - 1) + rz * halfRight;

  const x1 = Math.min(c1x, c2x);
  const x2 = Math.max(c1x, c2x);
  const z1 = Math.min(c1z, c2z);
  const z2 = Math.max(c1z, c2z);

  const y1 = opts.atFeetLevel ? py - 1 : py;
  const y2 = y1 + Math.max(1, height) - 1;
  const mode = opts.hollow ? ' hollow' : '';

  return `fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${block}${mode}`;
}

async function tryGeminiTranslate(text, { aliases, playerState }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const sys = [
      '你是 Minecraft 26.3 (PaperMC / Java Edition) 指令轉換助手。',
      '請將使用者的中文自然語言精確轉換為單行可執行的伺服器主控台指令（不要加開頭 /）。',
      '注意：附魔需使用 1.20.5+ / 26.3 Data Components 語法，例如：give lolicon0924 minecraft:diamond_sword[minecraft:enchantments={"minecraft:sharpness":5}] 1',
      `已知玩家綽號對照表：${JSON.stringify(aliases)}`,
      playerState ? `目前查詢到玩家即時狀態：${JSON.stringify(playerState)}` : '',
      '請只回傳 JSON：{"command":"...","description":"..."}，不要加 Markdown 標記。',
    ].filter(Boolean).join('\n');

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `${sys}\n\n使用者指令：${text}` }] }],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = raw.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    if (parsed?.command) {
      return {
        ok: true,
        command: String(parsed.command).replace(/^\/+/, '').trim(),
        description: String(parsed.description || 'AI 智慧轉換'),
        playerState: playerState || null,
      };
    }
  } catch {
    // ignore fallback
  }
  return null;
}

/**
 * 將中文自然語言轉換為 Minecraft 26.3 Java/PaperMC 指令（支援綽號與主動查詢玩家狀態）
 * @param {string} input
 * @param {{ aliases?: Record<string, string>, queryPlayerState?: (name: string) => Promise<any> }} options
 */
export async function translateNaturalCommand(input, options = {}) {
  const text = String(input || '').trim();
  const aliases = options.aliases || { 我: 'lolicon0924' };
  const queryPlayerState = options.queryPlayerState;

  if (!text) {
    return { ok: false, error: '請輸入自然語言描述' };
  }

  const rawCmd = text.replace(/^\/+/, '');
  if (/^(give|tp|teleport|fill|setblock|gamemode|weather|time|effect|summon|op|deop|whitelist|kick|ban|pardon|say|gamerule|clear|kill|difficulty|list|tps|save-all|data)\b/i.test(rawCmd)) {
    return { ok: true, command: rawCmd, description: '標準 Minecraft 指令' };
  }

  // 1. 常用快捷管理指令
  if (/^(儲存世界|存檔|全部存檔|保存世界)$/.test(text)) return { ok: true, command: 'save-all', description: '立即儲存所有世界區塊' };
  if (/^(查看玩家|線上玩家|誰在線上|有誰在線)$/.test(text)) return { ok: true, command: 'list', description: '列出目前線上玩家' };
  if (/^(查看效能|伺服器效能|查看tps|tps)$/.test(text)) return { ok: true, command: 'tps', description: '查看 PaperMC 伺服器 TPS 效能' };

  // 2. 天氣與時間
  if (/晴天|放晴|清除天氣|停雨/.test(text)) return { ok: true, command: 'weather clear', description: '將天氣切換為晴天' };
  if (/雷雨|雷暴|打雷|閃電雨/.test(text)) return { ok: true, command: 'weather thunder', description: '將天氣切換為雷雨' };
  if (/下雨|雨天|降雨/.test(text)) return { ok: true, command: 'weather rain', description: '將天氣切換為下雨' };
  if (/白天|早上|清晨|日出/.test(text)) return { ok: true, command: 'time set day', description: '將時間設為白天 (day)' };
  if (/中午|正午/.test(text)) return { ok: true, command: 'time set noon', description: '將時間設為正午 (noon)' };
  if (/黃昏|傍晚|日落/.test(text)) return { ok: true, command: 'time set sunset', description: '將時間設為黃昏 (sunset)' };
  if (/半夜|午夜/.test(text)) return { ok: true, command: 'time set midnight', description: '將時間設為午夜 (midnight)' };
  if (/晚上|夜晚|黑夜|天黑/.test(text)) return { ok: true, command: 'time set night', description: '將時間設為夜晚 (night)' };

  // 3. 遊戲規則
  if (/死亡不掉落/.test(text)) {
    const val = /關閉|取消|不要|false/.test(text) ? 'false' : 'true';
    return { ok: true, command: `gamerule keepInventory ${val}`, description: `${val === 'true' ? '開啟' : '關閉'}死亡不掉落` };
  }
  if (/日夜循環|時間流動/.test(text)) {
    const val = /關閉|暫停|停止|固定|false/.test(text) ? 'false' : 'true';
    return { ok: true, command: `gamerule doDaylightCycle ${val}`, description: `${val === 'true' ? '開啟' : '關閉'}日夜時間循環` };
  }
  if (/生物破壞|防爆|苦力怕破壞/.test(text)) {
    const val = /關閉|禁止|不要|防爆|false/.test(text) ? 'false' : 'true';
    return { ok: true, command: `gamerule mobGriefing ${val}`, description: `${val === 'true' ? '允許' : '禁止'}生物破壞地形` };
  }

  // 4. 遊戲模式
  const gmMatch = text.match(/(?:把|將|讓)?\s*([^\s,，]+)\s*(?:改成|切換成|切換為|設為|變成|改為)\s*(創造模式|生存模式|冒險模式|旁觀模式|創造|生存|冒險|旁觀|觀察者)/);
  if (gmMatch) {
    const target = resolveTarget(gmMatch[1], aliases);
    const mode = GAMEMODE_MAP[gmMatch[2]];
    if (mode) return { ok: true, command: `gamemode ${mode} ${target}`, description: `將 ${target} 切換為 ${mode} 模式` };
  }

  // 5. 相對玩家位置與朝向建造（例：「在我面前建造一個 30x30 的石頭平台」）
  const relBuildMatch = text.match(/在\s*([^\s]+?)\s*(?:的)?\s*(面前|前方|前面|腳下)\s*(?:建造|蓋|生成|鋪)(?:一個|一塊|一座)?(空心)?\s*(\d+)\s*[xX×*]\s*(\d+)(?:\s*[xX×*]\s*(\d+))?\s*(?:的)?\s*(.+)$/);
  if (relBuildMatch) {
    const [, rawWho, relDir, hollow, wStr, dStr, hStr, blockRaw] = relBuildMatch;
    const player = resolveTarget(rawWho, aliases);
    const block = resolveItem(blockRaw);
    if (!block) return { ok: false, error: `無法辨識方塊名稱：「${blockRaw}」` };
    if (player.startsWith('@')) return { ok: false, error: `請指定具體玩家名稱或綽號（目前對象為 ${player}）` };
    if (typeof queryPlayerState !== 'function') {
      return { ok: false, error: '目前環境未提供即時玩家座標查詢功能' };
    }
    const state = await queryPlayerState(player);
    if (!state?.ok) {
      return { ok: false, error: state?.error || `無法取得玩家 ${player} 的目前位置與朝向` };
    }
    const w = Math.min(100, Math.max(1, Number(wStr)));
    const d = Math.min(100, Math.max(1, Number(dStr)));
    const h = hStr ? Math.min(64, Math.max(1, Number(hStr))) : 1;
    const atFeetLevel = relDir === '腳下' || /平台|地板/.test(blockRaw) || !hStr;
    const startDist = relDir === '腳下' ? -Math.floor(d / 2) : 2;
    const cmd = buildSpatialFillInFront(state, w, d, h, block, {
      hollow: Boolean(hollow),
      atFeetLevel,
      startDist,
    });
    return {
      ok: true,
      command: cmd,
      description: `依據 ${player} 座標 (${Math.floor(state.x)}, ${Math.floor(state.y)}, ${Math.floor(state.z)}) 朝向 ${state.facing}，於${relDir}建造 ${w}×${d}${h > 1 ? `×${h}` : ''} ${block}`,
      playerState: state,
    };
  }

  // 6. 絕對/波浪座標建造與放置
  const coordPat = '(?:~?-?\\d+|~)';
  const buildRe = new RegExp(`在\\s*(${coordPat})\\s+(${coordPat})\\s+(${coordPat})\\s*(?:建造|蓋|生成|填充)(空心)?\\s*(\\d+)\\s*[xX×*]\\s*(\\d+)(?:\\s*[xX×*]\\s*(\\d+))?\\s*(?:的)?\\s*(.+)$`);
  const buildM = text.match(buildRe);
  if (buildM) {
    const [, x1, y1, z1, hollow, wStr, hStr, dStr, blockRaw] = buildM;
    const block = resolveItem(blockRaw);
    if (!block) return { ok: false, error: `無法辨識方塊名稱：「${blockRaw}」` };
    const w = Math.max(1, Number(wStr));
    const h = dStr ? Math.max(1, Number(hStr)) : 1;
    const d = dStr ? Math.max(1, Number(dStr)) : Math.max(1, Number(hStr));
    const x2 = offsetCoord(x1, w - 1);
    const y2 = offsetCoord(y1, h - 1);
    const z2 = offsetCoord(z1, d - 1);
    const mode = hollow ? ' hollow' : '';
    return { ok: true, command: `fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${block}${mode}`, description: `於 (${x1}, ${y1}, ${z1}) 建造 ${w}×${h}×${d} ${block}` };
  }

  const fillRe = new RegExp(`(?:把|將)?\\s*(${coordPat})\\s+(${coordPat})\\s+(${coordPat})\\s*(?:到|至|~)\\s*(${coordPat})\\s+(${coordPat})\\s+(${coordPat})\\s*(?:填滿|填充|改成|變成)\\s*(.+)$`);
  const fillM = text.match(fillRe);
  if (fillM) {
    const [, x1, y1, z1, x2, y2, z2, blockRaw] = fillM;
    const block = resolveItem(blockRaw);
    if (!block) return { ok: false, error: `無法辨識方塊名稱：「${blockRaw}」` };
    return { ok: true, command: `fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${block}`, description: `填充區域為 ${block}` };
  }

  const setblockRe = new RegExp(`在\\s*(${coordPat})\\s+(${coordPat})\\s+(${coordPat})\\s*(?:放置|放一個|放|擺放|擺)\\s*(.+)$`);
  const setblockM = text.match(setblockRe);
  if (setblockM) {
    const [, x, y, z, blockRaw] = setblockM;
    const block = resolveItem(blockRaw);
    if (!block) return { ok: false, error: `無法辨識方塊名稱：「${blockRaw}」` };
    return { ok: true, command: `setblock ${x} ${y} ${z} ${block}`, description: `在 (${x}, ${y}, ${z}) 放置 ${block}` };
  }

  // 7. 傳送 (tp)
  const tpCoordRe = new RegExp(`(?:把|將)?\\s*([^\\s]+)?\\s*(?:傳送|移動|帶|tp)\\s*(?:到|至)?\\s*(${coordPat}\\s+${coordPat}\\s+${coordPat})$`);
  const tpCoordM = text.match(tpCoordRe);
  if (tpCoordM) {
    const target = resolveTarget(tpCoordM[1] || '@a', aliases);
    const coords = tpCoordM[2].trim().replace(/\s+/g, ' ');
    return { ok: true, command: `tp ${target} ${coords}`, description: `將 ${target} 傳送至座標 (${coords})` };
  }
  const tpPlayerM = text.match(/(?:把|將)?\s*([^\s]+)\s*(?:傳送|移動|帶|tp)\s*(?:到|至)\s*([^\s]+)$/);
  if (tpPlayerM) {
    const src = resolveTarget(tpPlayerM[1], aliases);
    const dst = resolveTarget(tpPlayerM[2], aliases);
    return { ok: true, command: `tp ${src} ${dst}`, description: `將 ${src} 傳送到 ${dst} 身邊` };
  }

  // 8. 召喚實體 (summon)
  const summonCoordRe = new RegExp(`在\\s*(${coordPat}\\s+${coordPat}\\s+${coordPat})\\s*(?:召喚|生成|叫出)\\s*(.+)$`);
  const summonCoordM = text.match(summonCoordRe);
  if (summonCoordM) {
    const coords = summonCoordM[1].trim().replace(/\s+/g, ' ');
    const ent = resolveEntity(summonCoordM[2]);
    if (!ent) return { ok: false, error: `無法辨識生物／實體名稱：「${summonCoordM[2]}」` };
    return { ok: true, command: `summon ${ent} ${coords}`, description: `於 (${coords}) 召喚 ${ent}` };
  }
  const summonM = text.match(/^(?:召喚|生成|叫出)\s*(.+)$/);
  if (summonM) {
    const ent = resolveEntity(summonM[1]);
    if (!ent) return { ok: false, error: `無法辨識生物／實體名稱：「${summonM[1]}」` };
    return { ok: true, command: `summon ${ent}`, description: `召喚 ${ent}` };
  }

  // 9. 給予物品與附魔物品 (give + 26.3 Data Components)
  // 支援：「給我一把鋒利五附魔劍」、「給 Steve 64個鑽石」、「給 我 2組 橡木木材」
  const aliasKeys = Object.keys(aliases).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const aliasAlt = aliasKeys.length ? `${aliasKeys.join('|')}|` : '';
  const giveRe = new RegExp(`^(?:給|給予|發給|發放)\\s*(${aliasAlt}大家|所有人|全部人|[^\\s]+)\\s*(.+)$`);
  const giveMatch = text.match(giveRe);
  if (giveMatch) {
    const target = resolveTarget(giveMatch[1], aliases);
    let rest = giveMatch[2].trim();
    let count = 1;

    const countPrefix = rest.match(/^(\d+\s*(?:組|個|顆|把|件|塊|根|瓶|張)?|一組|一\s*[把個顆件塊根瓶張])\s*(?:的)?\s*(.+)$/);
    if (countPrefix) {
      count = parseCount(countPrefix[1]);
      rest = countPrefix[2].trim();
    } else {
      const countSuffix = rest.match(/^(.+?)\s+(\d+)\s*(?:組|個|顆|把|件|塊|根|瓶|張)?$/);
      if (countSuffix) {
        count = parseCount(countSuffix[2]);
        rest = countSuffix[1].trim();
      }
    }

    const parsed = parseEnchantedItem(rest);
    if (!parsed) return { ok: false, error: `無法辨識物品名稱：「${rest}」` };
    if (parsed.enchants && Object.keys(parsed.enchants).length > 0) {
      const comp = `[minecraft:enchantments=${JSON.stringify(parsed.enchants)}]`;
      return {
        ok: true,
        command: `give ${target} ${parsed.item}${comp} ${count}`,
        description: `給予 ${target} ${count} 個附魔 ${parsed.item}`,
      };
    }
    return {
      ok: true,
      command: `give ${target} ${parsed.item} ${count}`,
      description: `給予 ${target} ${count} 個 ${parsed.item}`,
    };
  }

  // 10. 治療 / 清空 / 管理
  const healM = text.match(/^(?:治療|補血|回血|治癒)\s*(.+)$/);
  if (healM) {
    const target = resolveTarget(healM[1], aliases);
    return { ok: true, command: `effect give ${target} minecraft:instant_health 1 10`, description: `立即治療 ${target}` };
  }
  const clearInvM = text.match(/^(?:清空|清除)\s*([^\s]+)\s*(?:的)?(?:背包|物品)$/);
  if (clearInvM) {
    const target = resolveTarget(clearInvM[1], aliases);
    return { ok: true, command: `clear ${target}`, description: `清空 ${target} 的背包` };
  }
  const opM = text.match(/^(?:把|將|給)?\s*([^\s]+)\s*(?:設為管理員|升為管理員|給\s*op|設為\s*op)$/i);
  if (opM) {
    const target = resolveTarget(opM[1], aliases);
    return { ok: true, command: `op ${target}`, description: `賦予 ${target} 管理員權限` };
  }
  const sayM = text.match(/^(?:公告|廣播|全服廣播|說)[:：]?\s*(.+)$/);
  if (sayM) return { ok: true, command: `say ${sayM[1].trim()}`, description: '發送全服公告訊息' };

  // 11. 若環境有設定 GEMINI_API_KEY，嘗試交由 Gemini AI 理解複雜自然語言
  const aiRes = await tryGeminiTranslate(text, { aliases, playerState: null });
  if (aiRes) return aiRes;

  return {
    ok: false,
    error: '無法辨識此自然語言指令。可嘗試：「給我一把鋒利五附魔劍」、「在我面前建造一個 30x30 的石頭平台」、「給 Steve 64個鑽石」、「切換成晴天」',
  };
}
