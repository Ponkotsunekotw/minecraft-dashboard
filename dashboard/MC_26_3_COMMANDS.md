# Minecraft 26.3（PaperMC / Java 版）常用指令格式整理

## 1. 玩家與目標選擇器（Target Selectors）
- `@a`：所有玩家
- `@p`：最近的玩家
- `@r`：隨機玩家
- `@e`：所有實體
- `@s`：指令執行者本人

## 2. 物品與背包
- `give <目標> minecraft:<物品ID> [數量]`（例：`give Steve minecraft:diamond 64`）
- `clear <目標> [物品ID]`（清空背包）

## 3. 方塊與建造
- `setblock <x> <y> <z> minecraft:<方塊ID>`（放置單一方塊）
- `fill <x1> <y1> <z1> <x2> <y2> <z2> minecraft:<方塊ID> [replace|hollow|outline|destroy]`（區域填充或建造空心/實心結構）

## 4. 傳送與召喚
- `tp <目標> <x> <y> <z>` / `tp <玩家A> <玩家B>`
- `summon minecraft:<實體ID> [x y z]`（例：`summon minecraft:creeper 0 70 0`）

## 5. 世界、時間、天氣與規則
- `time set <day|noon|sunset|night|midnight>`
- `weather <clear|rain|thunder>`
- `gamemode <survival|creative|adventure|spectator> [目標]`
- `gamerule <keepInventory|doDaylightCycle|mobGriefing> <true|false>`
- `effect give <目標> minecraft:<效果ID> [秒數] [等級]` / `effect clear <目標>`

## 6. 伺服器管理（PaperMC）
- `list`（線上玩家）／ `tps`（伺服器效能）／ `save-all`（儲存世界）
- `op <玩家>` / `deop <玩家>` / `whitelist add <玩家>`
- `kick <玩家> [原因]` / `ban <玩家> [原因]` / `say <公告內容>`
