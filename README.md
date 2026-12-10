# 小琉球 3D 互動旅遊手冊

與許婉婷於1/29-2/3去小琉球玩

2027/1/29–2/3 東港＋小琉球個人行程的 3D 互動手冊。Three.js 單頁網頁，不需要框架。

- 一張 3D 實景地圖：真實比例的小琉球＋東港＋台灣本島遠景，衛星影像貼在真實高程上，立體的建築、樹木、海浪
- 左側日期選單：「地圖」總覽 6 天路線，或點某一天看當天安排
- 路線沿真實道路（OpenStreetMap）計算；拖曳排序、最短路徑與環島最佳化即時重算
- 雕刻地標、會轉的燈塔光束、游動海龜、沿真實航線來回的交通船
- 景點詳情：可左右滑的照片（已下載成靜態檔）、停留時間、潮汐提醒、交通貼士
- 電影導覽：自動運鏡逐站播放
- 地圖式操作：拖曳平移、滾輪／雙指縮放、右鍵或雙指旋轉、雙指上下滑調整俯仰

## 快速開始

```bash
python tools/serve.py
# 瀏覽器打開 http://localhost:8080
```

> Windows 請不要用 `python -m http.server`：它會把 `.js` 回成 text/plain，瀏覽器會拒絕載入，畫面一片空白。

想要一個可以直接傳給別人的單一檔案：`python tools/build_single.py` → `dist/xiaoliuqiu-3d-guide.html`（開啟時需要網路）。

部署：整個資料夾推到 GitHub，開 GitHub Pages 即可（純靜態）。

## 文件

| 檔案 | 內容 |
|---|---|
| `CLAUDE.md` | 架構、資料模型、約束、測試方式（給 Claude Code） |
| `docs/roadmap.md` | 待辦與優先順序 |
| `docs/itinerary.md` | 6 天行程表 |
| `docs/research-notes.md` | 座標來源、已修正的錯誤、住宿、冬季玩水、照片授權 |
| `docs/photo-credits.md` | 每張照片的作者、授權與出處（自動產生） |
| `docs/google-maps-setup.md` | Google Map Tiles API 金鑰設定 |
| `docs/reference/` | 原始需求與行程、訂房截圖、Google 地圖截圖、旅館照片 |

## 資料來源與授權

衛星影像 © Esri, Maxar, Earthstar Geographics｜道路・建築・海岸線・航線 © OpenStreetMap contributors（ODbL）｜高程 AWS Terrain Tiles（SRTM 等）｜Google 圖層 © Google（選用，需自備金鑰）｜景點照片 Wikimedia Commons（作者與授權見 `docs/photo-credits.md`）｜座標來自交通部觀光署大鵬灣國家風景區管理處網站、Wikidata 與 OpenStreetMap。
