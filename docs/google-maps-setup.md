# Google 圖層設定（Map Tiles API）

手冊的「Google 衛星／混合／地圖」與「Google 3D 實景」都走 Google 官方 **Map Tiles API**，需要你自己的 API 金鑰。

## 步驟

1. 到 Google Cloud Console 建立（或選擇）專案，**綁定帳單帳戶**。
2. 「API 和服務」→ 啟用 **Map Tiles API**。
3. 「憑證」→ 建立 API 金鑰，然後**限制金鑰**：
   - API 限制：只允許 Map Tiles API。
   - 應用程式限制：HTTP 參照網址，填你部署的網址，例如 `https://<你的帳號>.github.io/*`。
     （本機測試可以暫時加 `http://localhost:8080/*`；用 `file://` 開不會帶 referrer，限制後會被拒。）
4. 打開手冊 → 右上「圖層」→ 貼上金鑰 → 儲存 → 點 Google 圖層。

金鑰只存在那台裝置瀏覽器的 localStorage，不會寫進程式碼。**不要把金鑰 commit 進 repo。**

## 計價

Map Tiles API 依請求量計費、有免費額度，2D 與 3D 是不同 SKU。用之前先看 Google Maps Platform 的計價頁，並在 Cloud Console 設**預算警示**與**每日配額上限**。

## 運作方式（給開發者）

- 2D：`POST https://tile.googleapis.com/v1/createSession?key=…`（body 帶 `mapType`、`language: zh-TW`、`region: TW`，混合加 `layerTypes:['layerRoadmap'], overlay:false`）→ 用回傳的 `session` 取 `/v1/2dtiles/{z}/{x}/{y}?session=…&key=…`，拼成一張貼圖貼在 AWS 高程網格上。版權字串來自 `/tile/v1/viewport`。
- 3D：`3d-tiles-renderer@0.5.4` 的 `TilesRenderer` ＋ `GoogleCloudAuthPlugin`（`autoRefreshToken`）＋ `GLTFExtensionsPlugin`（Draco）＋ `ReorientationPlugin`（以島中心為原點、Y 朝上）。外層 group 縮放 1/10 對齊「1 單位 = 10 m」；海平面先用 `GEOID_M = 19` 估計，載入後在外海打射線自動校正到 y = 0。
- 兩者都必須在畫面上顯示 Google 標示（右下 `#attr`）。

## 疑難排解

| 症狀 | 可能原因 |
|---|---|
| 「Google 拒絕建立工作階段（403）」 | 沒啟用 Map Tiles API、沒綁帳單，或 referrer 限制不符 |
| 「連不到圖磚伺服器」 | 在 claude.ai 頁面裡開（CSP 擋外部連線），或網路問題 |
| 3D 實景一片空白 | 金鑰問題，或要等一下讓圖磚串流；靠近島嶼會越來越清楚 |
| 3D 實景比標記高或低 | 海平面校正失敗，調 `CONFIG.GEOID_M` |
