# Minecraft 26.3 Dashboard & Player Center

專為 PaperMC 26.3 設計的網頁管理面板與玩家自助中心，整合伺服器控制、AI 中文自然語言指令轉換、玩家狀態查詢、離線掛機分身與熱備份功能。

## 技術方案
- **後端**：Node.js（dashboard/server.js），透過子進程標準輸入/輸出託管 paper-26.3-270.jar，並直接解析 Minecraft 26.3 新版 NBT 存檔（world/players/data/<uuid>.dat）與統計檔（world/players/stats/<uuid>.json）。
- **前端**：原生 HTML / CSS / JavaScript + WebSocket 即時控制台日誌串流。
- **AI 指令轉換（dashboard/nl-commands.js）**：支援中文自然語言轉 Minecraft 26.3 指令（含 Data Components 附魔語法、玩家綽號對應 playerAliases、主動查詢玩家座標與朝向計算建造範圍）。

## 安裝與使用
`ash
cd dashboard
npm install
node server.js
`
- **管理面板**：http://127.0.0.1:3000/（或經由 Antigravity-Gateway 存取 /mc/）
- **玩家中心／註冊頁**：http://127.0.0.1:3000/join（或 /join）

## 與作者其他專案聯動
- **[Antigravity-Gateway](https://github.com/Ponkotsunekotw/Antigravity-Gateway)**：負責將公網 Tunnel 流量分流至 /mc/ 與 /join。
- **[ServerHub](https://github.com/Ponkotsunekotw/ServerHub)**：託管 minecraft-dashboard 並同步最新公網 Tunnel 網址與短網址。

## 給其他 AI 助手的協作指南
- Minecraft 26.3 的玩家存檔與統計路徑為 world/players/data/<uuid>.dat 與 world/players/stats/<uuid>.json（非舊版 playerdata/ / stats/）。
- 執行世界熱備份時，務必先 save-off → save-all，並於壓縮時排除 session.lock，最後於 inally 執行 save-on。
- **機密規範**：users.json、dashboard-config.json、whitelist.json、world/ 與任何含 -key 的檔案皆已排除，新建機密檔請命名含 -key。
