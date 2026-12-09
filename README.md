# 小琉球 3D 互動旅遊手冊

與許婉婷於1/29-2/3去小琉球玩

2027/1/29–2/3 東港＋小琉球個人行程的 3D 互動手冊。Three.js 單頁網頁，不需要框架。

- 左側日期選單：「地圖」總覽 6 天路線，或點某一天看當天安排
- 3D 島嶼：插畫地形／Esri 衛星＋真實高程／Google 衛星・混合・地圖／Google 3D 實景
- 雕刻地標、游動海龜、來回的交通船
- 拖曳排序、最短路徑與環島最佳化，路線即時重算
- 景點詳情：照片、停留時間、潮汐提醒、交通貼士

## 快速開始

```bash
python3 -m http.server 8080
# 瀏覽器打開 http://localhost:8080
```

想要一個可以直接傳給別人的單一檔案：`python3 tools/build_single.py` → `dist/xiaoliuqiu-3d-guide.html`。

部署：整個資料夾推到 GitHub，開 GitHub Pages 即可（純靜態）。

## 文件

| 檔案 | 內容 |
|---|---|
| `CLAUDE.md` | 架構、資料模型、約束、測試方式（給 Claude Code） |
| `docs/roadmap.md` | 待辦與優先順序 |
| `docs/itinerary.md` | 6 天行程表 |
| `docs/research-notes.md` | 座標來源、已修正的錯誤、住宿、冬季玩水、照片授權 |
| `docs/google-maps-setup.md` | Google Map Tiles API 金鑰設定 |
| `docs/reference/` | 原始需求與行程、訂房截圖、Google 地圖截圖、旅館照片 |

## 資料來源與授權

衛星影像 © Esri, Maxar, Earthstar Geographics｜高程 AWS Terrain Tiles（SRTM 等）｜Google 圖層 © Google（需自備金鑰）｜景點照片 Wikimedia Commons（各檔授權見檔案頁）｜座標主要來自交通部觀光署大鵬灣國家風景區管理處網站。
