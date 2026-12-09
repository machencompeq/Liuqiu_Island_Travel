/**
 * 小琉球 3D 互動旅遊手冊：資料層
 * 只要改這個檔案就能調整景點、座標、照片、行程與設定。
 * 座標來源見 docs/research-notes.md；approx:true 代表估計值。
 */

/* =====================================================================
 * 0. 設定區
 * ===================================================================== */
export const CONFIG = {
  // 模式 A：放一個 Blender 匯出的 'xiaoliuqiu.glb' 並填檔名即改用外部模型（支援 Draco）；null = 不使用
  MODEL_URL: null,
  DRACO_PATH: 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/',
  GOOGLE_2D: 'https://tile.googleapis.com/v1/2dtiles',          // Google Map Tiles API（2D）
  TILES3D_BASE: 'https://cdn.jsdelivr.net/npm/3d-tiles-renderer@0.5.4/build/',  // Google 3D 實景用的渲染器
  GEOID_M: 19,                                    // 台灣西南海面相對 WGS84 橢球的高度（約值，載入後會自動校正）
  // 衛星影像與高程圖磚（在瀏覽器端即時載入；失敗會退回插畫地形）
  SAT_URL: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  DEM_URL: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  SAT_Z: 16, SAT_Z_MAINLAND: 15, DEM_Z: 14,
  ISLAND_BBOX: { n:22.3610, s:22.3170, w:120.3490, e:120.3935 },
  ORIGIN: { lat: 22.3395, lon: 120.3715 },   // 場景原點（島中心）
  UNIT_M: 10,                                 // 1 場景單位 = 10 公尺
  V_EXAG: 1.8,                                // 衛星模式的垂直誇張倍率
  MAINLAND_CENTER: { lat: 22.4560, lon: 120.4525 },
  MAINLAND_ANCHOR: { x: 260, z: -500 },       // 東港縮圖放在島的東北北方（真實方位）
  MAINLAND_SCALE: 0.3, MAINLAND_R: 72,
  MODEL_SCALE: 1,                             // 地標模型整體縮放
  SCOOTER_KMH: 25,
  STORAGE_KEY: 'xlq3d-itinerary-v3'
};

/* =====================================================================
 * 1. 資料區
 *   座標：大鵬灣國家風景區官網、Wikipedia／Commons 為準；標「約」者為估計
 *   photos：{ commons:'檔名' } 自動接 Wikimedia Commons；或 { url:'https://…' }
 *   model：地標造型（見第 7 節）
 * ===================================================================== */
// 插畫模式用的概略海岸線（衛星模式會改用高程資料自動抽出真實海岸線）
export const COASTLINE = [[22.3562,120.3740],[22.3568,120.3785],[22.3562,120.3812],[22.3547,120.3842],[22.3527,120.3871],[22.3507,120.3889],[22.3470,120.3896],[22.3430,120.3882],[22.3390,120.3852],[22.3345,120.3802],[22.3310,120.3752],[22.3276,120.3708],[22.3246,120.3662],[22.3224,120.3612],[22.3234,120.3570],[22.3272,120.3546],[22.3303,120.3549],[22.3346,120.3592],[22.3390,120.3586],[22.3430,120.3604],[22.3470,120.3622],[22.3510,120.3650],[22.3537,120.3690]];

export const DAY_COLORS = ['#4b8bd6','#ff7a59','#2ec4c9','#f2c14e','#b48cff','#6fd08c'];

export const SPOTS = [
  // ---------- 島上 ----------
  { id:'port', name:'白沙觀光港', lat:22.35312, lon:120.38313, model:'harbor', tags:['交通'],
    intro:'遊客進出小琉球的主要港口，就在中澳沙灘旁邊，從東港過來約 25 分鐘。下船後通常在港邊領機車或電動車。',
    stay:'30–45 分鐘', best:'抵達與離島當天', tide:'冬季東北季風強時可能停航，前一晚先確認船班。', transport:'回程依船公司規定提前 45–60 分鐘報到；行李可先寄放。',
    photos:[{commons:'Baishawei Port, Lamay Island.JPG', caption:'白沙觀光港'},{commons:'停在白沙尾觀光港的泰富3號.jpg', caption:'泰富號交通船｜出港時順光拍船身'}] },
  { id:'downtown', name:'白沙尾市區（美食街）', lat:22.3524, lon:120.3812, approx:true, model:'town', tags:['美食','伴手禮'],
    intro:'島上最熱鬧的一區：相思麵、古早味粉腸、肉圓、海龜燒、起司餅，還有麻花捲、魷魚絲等伴手禮。',
    stay:'1–1.5 小時', best:'午餐、傍晚', tide:'熱門店家常要排隊，晚餐建議早點去。', transport:'機車停車格有限，可停稍遠處再走過去。',
    photos:[{commons:'Street View of Lamay Island.JPG', caption:'小琉球街景｜拍人可找有招牌的騎樓'},{commons:'Sanmin Street Liuqiu.jpg', caption:'三民路一帶'}] },
  { id:'vase', name:'花瓶岩', lat:22.35566, lon:120.38076, model:'vase', water:true, tags:['地標','拍照'],
    intro:'小琉球的地標。珊瑚礁岩受海浪侵蝕成上寬下窄，頂端長滿植物，像插滿花的花瓶，高約 9 公尺。',
    stay:'30–45 分鐘', best:'早上光線乾淨；15:30 後側光拍人好看', tide:'退潮時能走近礁石周邊，非常濕滑；冬天浪大別靠太近。', transport:'就在白沙港旁，走路就到。',
    photos:[{commons:'Vase Rock on Lambai Island (Xiaoliuqiu).jpg', caption:'花瓶岩全景', credit:'Jun Jie Yam・CC BY 4.0'},{commons:'Vase Rock, Lamay Island 2015-10-09 (cropped).jpg', caption:'低角度拍，把岩頂植物拍成剪影'}] },
  { id:'beauty', name:'美人洞', lat:22.35379, lon:120.37318, model:'cave', tags:['聯票','步道'],
    intro:'北岸的珊瑚礁海蝕洞與步道，旁邊有望海亭可以看海。和山豬溝、烏鬼洞共用一張聯票。',
    stay:'40–50 分鐘', best:'下午', tide:'礁石步道濕滑，穿防滑鞋。', transport:'聯票約 NT$120（三處通用，以現場為準）。',
    photos:[{commons:'Beautiful Maiden Cave, Lamay Island 01.JPG', caption:'美人洞海蝕地形', credit:'Taiwania Justo'},{commons:'Bat Cave of Beautiful Maiden Cave, Lamay Island 01.JPG', caption:'美人洞裡的蝙蝠洞'},{commons:'Trees of Beautiful Maiden Cave, Lamay Island 02.JPG', caption:'步道旁的熱帶植物｜樹蔭下適合拍人像'}] },
  { id:'gebanwan', name:'蛤板灣（威尼斯海灘）', lat:22.33456, lon:120.36022, model:'beach', tags:['沙灘','夕陽'],
    intro:'西南岸約 100 公尺長的貝殼沙灘，夾在蛤板和烏鬼洞之間，適合赤腳散步、聽浪、看夕陽。沙灘與潮間帶是綠蠵龜保育區。',
    stay:'30–60 分鐘', best:'日落前 40 分鐘', tide:'漲潮時沙灘會變窄。', transport:'離烏鬼洞很近，可以排在一起。',
    photos:[{commons:'小琉球海灘 01.jpg', caption:'小琉球海灘（示意）｜逆光拍人記得開閃光燈'}] },
  { id:'sunset', name:'落日亭', lat:22.3478, lon:120.3638, approx:true, model:'pavilion', tags:['夕陽','觀星'],
    intro:'西岸的觀景亭，官方推薦為全島視野最開闊、看夕陽沉入海平線最好的地方；晚上光害少，也適合觀星。1 月底日落約 17:40 前後。',
    stay:'40–60 分鐘', best:'17:00–18:00 夕陽；20:30 之後觀星', tide:'風大，帶防風外套。', transport:'夜間騎車路燈少，慢慢騎。座標為估計。',
    photos:[{commons:'Haizikou harbour sunset.jpg', caption:'小琉球的夕陽（海子口，示意）'}] },
  { id:'cafe', name:'海景咖啡（西岸，自選）', lat:22.3458, lon:120.3622, approx:true, model:'cafe', tags:['放空'],
    intro:'西岸沿海一帶有不少能看海的咖啡廳，下午坐到夕陽剛好。', stay:'1.5–2 小時', best:'15:30 之後', tide:'—', transport:'到了再挑一間喜歡的就好。', photos:[] },
  { id:'snorkel', name:'浮潛集合點（杉福一帶，依業者）', lat:22.3428, lon:120.3616, approx:true, model:'snorkel', water:true, tags:['海龜','水上活動'],
    intro:'小琉球周邊海域長年有綠蠵龜，浮潛很有機會遇到。實際下水點依業者和當天海況決定。',
    stay:'約 2 小時', best:'冬季場次多在 09:00–11:00、13:00–15:00', tide:'穿 3–5mm 防寒衣；不可觸摸、追逐海龜，保持距離（違者會被罰款）。', transport:'業者多會到民宿接送或約在港口集合。',
    photos:[{commons:'Snorkelling People in Lamay Island 01.JPG', caption:'小琉球浮潛｜帶防水即可拍'},{commons:'Dapeng Bay National Scenic Area, Tourism Administration 3.jpg', caption:'小琉球珊瑚礁', credit:'交通部觀光署'}] },
  { id:'hotel', name:'極之宿 一館', lat:22.3415, lon:120.3675, approx:true, model:'villa', tags:['住宿','一館'],
    intro:'你住的是一館（另有二館）。位在島中央偏西的高處、不在大馬路旁，很安靜；房間面向西側，可以看夕陽，天氣好時陽台能看星星。入口有沖腳區，玩水回來很方便；館內有一間晚餐海產餐廳。',
    stay:'住宿 1/30–2/3', best:'入住 15:00–18:00（要先告知抵達時間）、退房 09:00–11:00', tide:'浮潛後回來沖洗保暖。', transport:'離碼頭稍遠，騎車沒問題；走路到蛤板灣約 17 分鐘。座標為估計，請以訂房確認信的地址為準。', photos:[] },
  { id:'temple', name:'碧雲寺', lat:22.3352, lon:120.3702, approx:true, model:'temple', tags:['信仰'],
    intro:'島上重要的信仰中心，主祀觀音，位在高處，離大福漁港約 600 公尺。', stay:'40–60 分鐘', best:'下午', tide:'—', transport:'沿中山路往南。座標為估計。',
    photos:[{commons:'A pavilion under Biyun Temple, Lamay Island.JPG', caption:'碧雲寺下方的涼亭'}] },
  { id:'boar', name:'山豬溝', lat:22.3395, lon:120.3600, approx:true, model:'forest', tags:['聯票','森林'],
    intro:'島西側保留最完整原始植被的山溝：珊瑚礁巨石上長滿榕樹，氣根垂落，像侏羅紀森林；有「一線天」窄道。',
    stay:'50–60 分鐘', best:'上午，林間光影最適合拍人', tide:'—', transport:'聯票景點之一；有琉行之道步道可走到蛤板灣（644 公尺）。',
    photos:[{commons:'Yixiantian in Shanzhugou, Lamay Island 01.JPG', caption:'山豬溝一線天｜直幅構圖拍人'},{commons:'Plants in Shanzhugou, Lamay Island.JPG', caption:'林間植物'}] },
  { id:'zhongao', name:'中澳沙灘（SUP／獨木舟）', lat:22.35093, lon:120.38764, model:'beach', tags:['水上活動','海龜'],
    intro:'白沙觀光港左側的大片白沙灘，是綠蠵龜回來產卵的沙灘之一。SUP、獨木舟業者常在這一帶集合（依業者）。',
    stay:'約 2 小時', best:'上午風比較小的時候', tide:'冬季看海況，業者可能取消（5–10 月夜間禁入）。', transport:'港口旁走路可到。', photos:[] },
  { id:'aquarium', name:'小琉球海洋館（諾亞方舟）', lat:22.3485, lon:120.3866, approx:true, model:'ark', tags:['室內'],
    intro:'看室內海洋生物，戶外還有水豚和草泥馬。天氣不好時的好備案。', stay:'約 1.5 小時', best:'下午', tide:'營業時間各方資料不一（08:00–17:30 或 08:30–17:00），出發前確認。', transport:'地址在三民路（座標為估計）。', photos:[] },
  { id:'sunrise', name:'旭日亭', lat:22.3392, lon:120.3842, approx:true, model:'pavilion', tags:['看海'],
    intro:'東岸的觀景亭，清晨看日出，下午看海放空。', stay:'40–60 分鐘', best:'清晨或下午', tide:'—', transport:'沿環島公路。座標為估計。', photos:[] },
  { id:'dafu', name:'大福漁港', lat:22.3312, lon:120.3742, model:'fishport', tags:['美食','漁港'],
    intro:'東南岸的漁港，運貨船和部分交通船也在這裡靠岸。附近可以吃午餐、看漁船。', stay:'1–1.25 小時', best:'中午', tide:'—', transport:'碧雲寺就在附近（約 600 公尺）。',
    photos:[{commons:'小琉球大福漁港.jpg', caption:'大福漁港'}] },
  { id:'lobster', name:'龍蝦洞', lat:22.3456, lon:120.3880, approx:true, model:'cave', tags:['海岸'],
    intro:'東岸崎嶇的珊瑚礁海岸，在中澳沙灘南邊約 600 公尺，礁石地形很有張力。', stay:'40–50 分鐘', best:'下午', tide:'注意防滑，浪大時不要下礁石。', transport:'沿三民路。',
    photos:[{commons:'Lobster Cave, Lamay Island.JPG', caption:'龍蝦洞礁岩海岸｜廣角拍礁石紋理'}] },
  { id:'houshi', name:'厚石裙礁', lat:22.32275, lon:120.36119, model:'reef', water:true, tags:['潮間帶','奇岩'],
    intro:'島南端的珊瑚礁裙礁海岸，從大福漁港一路延伸到海子口；紅番石、觀音石都在這一段。',
    stay:'約 1 小時', best:'退潮前後', tide:'出發前查中央氣象署潮汐預報；進潮間帶需跟導覽。', transport:'從烏鬼洞沿環島公路過來。', photos:[] },
  { id:'wugui', name:'烏鬼洞', lat:22.33022, lon:120.35573, model:'cave', tags:['聯票','步道'],
    intro:'西南岸的珊瑚礁迷宮，入口有百年榕樹，要鑽過很窄的岩縫；礁石上的涼亭視野很好。聯票景點之一。',
    stay:'45–60 分鐘', best:'上午', tide:'—', transport:'蛤板灣就在旁邊。',
    photos:[{commons:'烏鬼洞出口與烏鬼洞風景區記事碑.jpg', caption:'烏鬼洞出口', credit:'Outlookxp'},{commons:'A view of the ocean in Ghost Cave Park, Lamay Island.JPG', caption:'烏鬼洞風景區的海景'}] },
  { id:'lighthouse', name:'白燈塔（琉球嶼燈塔）', lat:22.3300, lon:120.36528, model:'lighthouse', tags:['拍照'],
    intro:'1929 年建的白色燈塔，高 11.6 公尺，在島的南邊、厚石裙礁西端，二戰時曾受損。',
    stay:'15–20 分鐘', best:'傍晚燈亮時很好拍', tide:'—', transport:'離烏鬼洞約 1 公里，可以接著排。',
    photos:[{commons:'Liuchiu Yu Lighthouse, Maritime and Port Bureau, MOTC.jpg', caption:'傍晚亮燈的白燈塔｜直幅構圖', credit:'Taiwania Justo'},{commons:'Liuqiuyu Lighthouse, Lamay Island 01.JPG', caption:'白燈塔'}] },

  // ---------- 還沒排的候選景點 ----------
  { id:'shanfu', name:'杉福生態廊道・潮間帶', lat:22.3440, lon:120.3612, approx:true, model:'reef', water:true, candidate:true, tags:['潮間帶','夜間導覽'],
    intro:'西岸的潮間帶與生態步道。很多業者有「夜間潮間帶導覽」，晚上看寄居蟹、海參，適合排在沒行程的晚上。',
    stay:'1–1.5 小時', best:'退潮前後', tide:'有人數管制，需跟導覽；先查潮汐。', transport:'沿環島公路西岸。', photos:[] },
  { id:'duzaiping', name:'肚仔坪潮間帶', lat:22.3508, lon:120.3655, approx:true, model:'reef', water:true, candidate:true, tags:['潮間帶','夕陽'],
    intro:'西北岸的潮間帶，退潮時礁岩露出一大片，傍晚也看得到夕陽。', stay:'約 1 小時', best:'退潮＋傍晚', tide:'需跟導覽。', transport:'美人洞往西。', photos:[] },
  { id:'redrock', name:'紅番石・觀音石', lat:22.3240, lon:120.3638, approx:true, model:'redrock', candidate:true, tags:['奇岩','拍照'],
    intro:'厚石裙礁上的造型礁岩：紅番石頂上長滿草木，像頭髮茂密的印地安人頭像；觀音石像面海沉思的菩薩。免費，停下來拍照就好。',
    stay:'15–20 分鐘', best:'下午側光', tide:'—', transport:'從烏鬼洞沿環島公路過來。', photos:[] },
  { id:'deer', name:'鹿粼梅花鹿園區', lat:22.3415, lon:120.3672, approx:true, model:'deer', candidate:true, tags:['動物'],
    intro:'可以近距離餵梅花鹿，園區有宮崎駿風格造景，是拍人的好背景。', stay:'約 1 小時', best:'09:00–17:00（以現場為準）', tide:'—', transport:'地址在復興路（座標為估計）。', photos:[] },
  { id:'subboat', name:'半潛艇（白沙港上船）', lat:22.3538, lon:120.3842, approx:true, model:'semisub', water:true, candidate:true, tags:['海龜','不下水'],
    intro:'坐在船艙裡從玻璃窗看珊瑚、魚群，常有海龜游到窗邊，航程約 1 小時。冬天不想下水，或浮潛被取消時的備案。',
    stay:'約 1 小時', best:'白天', tide:'海況不佳時會停駛。', transport:'在港邊上船。', photos:[] },
  { id:'banyan', name:'百年老榕樹秘境（網美老木）', lat:22.3462, lon:120.3700, approx:true, model:'banyan', candidate:true, tags:['秘境','拍照'],
    intro:'老榕樹後方有一條通道，走出去站在高處，可以俯瞰海面和礁岩，視野很開闊。', stay:'20–30 分鐘', best:'下午', tide:'—', transport:'地址在忠孝路（座標為估計）。',
    photos:[{commons:'One-hundrad-years Banyan in Lamay Island.JPG', caption:'百年老榕樹'}] },
  { id:'sanlong', name:'三隆宮', lat:22.34675, lon:120.37674, model:'temple', candidate:true, tags:['信仰'],
    intro:'小琉球三年一科「迎王」祭典的主廟，廟前有戲台，建築雕飾很精緻。', stay:'30 分鐘', best:'白天', tide:'—', transport:'中山路上，順路就停。',
    photos:[{commons:'小琉球三隆宮.jpg', caption:'三隆宮'},{commons:'小琉球三隆宮戲台.jpg', caption:'三隆宮戲台'}] },
  { id:'haizikou', name:'海子口漁港（夕陽）', lat:22.3255, lon:120.3578, approx:true, model:'fishport', candidate:true, tags:['夕陽','漁港'],
    intro:'南邊安靜的小漁港，人少，看夕陽和拍漁船都很好。', stay:'30–45 分鐘', best:'日落前後', tide:'—', transport:'厚石裙礁西邊。',
    photos:[{commons:'Haizikou harbour sunset.jpg', caption:'海子口漁港夕陽'}] },

  // ---------- 東港（本島） ----------
  { id:'binwan', name:'濱灣文旅', lat:22.4575, lon:120.4580, approx:true, model:'hotel2', mainland:true, tags:['住宿'],
    intro:'1/29 已訂 1 晚（雙人房、含早餐）。Agoda 上的地址是 No. 33, Dahe Street。', stay:'住宿 1 晚', best:'15:00 入住、11:00 退房；早餐 08:30 或 09:30', tide:'—', transport:'14:30 先到寄放行李。',
    photos:[{url:'assets/binwan.jpg', caption:'濱灣文旅（旅客自拍）'}] },
  { id:'church', name:'海上教堂咖啡（大鵬灣）', lat:22.4440, lon:120.4640, approx:true, model:'church', water:true, mainland:true, tags:['咖啡','拍照'],
    intro:'大鵬灣上的海上教堂，可以喝咖啡、拍海景和跨海大橋。依你的行程，14:45 會發 15:00 場次的號碼牌。', stay:'約 1 小時', best:'下午', tide:'—', transport:'從濱灣文旅搭計程車約 5 分鐘。',
    photos:[{commons:'大鵬灣海上教堂正面照.jpg', caption:'大鵬灣海上教堂'},{commons:'大鵬灣海上教堂與長堤.jpg', caption:'海上教堂與長堤'},{commons:'鵬灣跨海大橋.JPG', caption:'鵬灣跨海大橋'}] },
  { id:'market', name:'東港華僑市場', lat:22.4668, lon:120.4418, approx:true, model:'market', mainland:true, tags:['美食'],
    intro:'現切生魚片、旗魚黑輪、海鮮代煮。傍晚很多攤位陸續收攤，早點到選擇多。', stay:'約 1–1.25 小時', best:'收攤前', tide:'—', transport:'計程車約 8 分鐘。', photos:[] },
  { id:'donglong', name:'東隆宮', lat:22.4636, lon:120.4489, approx:true, model:'gate', mainland:true, tags:['信仰','夜景'],
    intro:'東港的信仰中心，金色牌樓晚上點燈很壯觀。', stay:'40 分鐘', best:'點燈後', tide:'—', transport:'華僑市場搭車或步行。',
    photos:[{commons:'東港東隆宮.JPG', caption:'東港東隆宮', credit:'Fcuk1203'},{commons:'Donggang Donglong Temple Tor Stadtseite 3.jpg', caption:'東隆宮牌樓', credit:'Zairon'}] },
  { id:'guangfu', name:'光復路（東港鎮）', lat:22.4662, lon:120.4472, approx:true, model:'street', mainland:true, tags:['美食','小吃'],
    intro:'在地小吃、雙糕潤。注意：Google 地圖上新園鄉也有一條光復路，導航時要選「東港鎮」的光復路。', stay:'約 1.5 小時', best:'晚餐', tide:'—', transport:'東隆宮附近。', photos:[] },
  { id:'pier', name:'東港碼頭（東琉線交通船）', lat:22.4650, lon:120.4432, approx:true, model:'harbor', mainland:true, tags:['交通'],
    intro:'往小琉球的交通船都從這裡出發，船程約 25–30 分鐘。', stay:'取票、寄行李', best:'開船前 30–60 分鐘到', tide:'冬季可能因風浪停航。', transport:'回程可轉台灣好行 9127D 或共乘回高鐵左營站。',
    photos:[{commons:'停在白沙尾觀光港的東昇11號.jpg', caption:'交通船'}] }
];

export const ITINERARY = [
  { md:'1/29', wd:'週五', title:'東港：大鵬灣 → 華僑市場 → 東隆宮 → 光復路', stops:[
    { s:'binwan', t:'14:30～14:40', n:'抵達、寄放行李（15:00 才能進房）' },
    { s:'church', t:'14:45～16:00', n:'領 15:00 場號碼牌，喝咖啡拍海景' },
    { s:'binwan', t:'16:05～16:25', n:'辦理入住、稍作休息' },
    { s:'market', t:'16:30～17:45', n:'現切生魚片、旗魚黑輪、海鮮代煮' },
    { s:'donglong', t:'17:50～18:30', n:'參拜、看點燈後的黃金牌樓' },
    { s:'guangfu', t:'18:35～20:00', n:'小吃晚餐、買雙糕潤' },
    { s:'binwan', t:'20:10', n:'回旅館休息' } ]},
  { md:'1/30', wd:'週六', title:'搭船登島 → 入住極之宿 → 西岸夕陽', stops:[
    { s:'binwan', t:'08:30～11:00', n:'早餐、整理行李、11:00 退房' },
    { s:'pier', t:'11:15～14:00', n:'取票寄行李、吃早午餐，搭 13:30 船' },
    { s:'port', t:'14:05～14:50', n:'領機車／電動車、逛逛' },
    { s:'hotel', t:'15:00～15:20', n:'入住、放行李' },
    { s:'vase', t:'15:30～16:15', n:'拍照散步' },
    { s:'beauty', t:'16:20～17:05', n:'海岸步道' },
    { s:'sunset', t:'17:10～18:00', n:'看夕陽' },
    { s:'downtown', t:'18:30～20:30', n:'海鮮燒烤吃到飽或現撈海鮮' } ]},
  { md:'1/31', wd:'週日', title:'浮潛看海龜 → 東岸與南岸海岸', stops:[
    { s:'hotel', t:'08:30～09:30', n:'早餐、換貼身泳衣' },
    { s:'snorkel', t:'10:00～12:00', n:'浮潛或體驗潛水，穿 3–5mm 防寒衣' },
    { s:'hotel', t:'12:00～12:40', n:'回來沖洗保暖' },
    { s:'downtown', t:'12:45～13:45', n:'午餐休息' },
    { s:'sunrise', t:'14:00～15:00', n:'看海' },
    { s:'lobster', t:'15:10～16:00', n:'海岸觀景（注意防滑）' },
    { s:'houshi', t:'16:10～17:20', n:'拍照散步' },
    { s:'downtown', t:'18:00～19:30', n:'晚餐' } ]},
  { md:'2/1', wd:'週一', title:'山豬溝 → 烏鬼洞、白燈塔 → 海洋館 → 海景放空', stops:[
    { s:'hotel', t:'08:30～09:30', n:'早餐' },
    { s:'boar', t:'09:45～10:45', n:'生態步道' },
    { s:'wugui', t:'11:00～11:45', n:'礁石步道' },
    { s:'lighthouse', t:'11:50～12:10', n:'拍照（白燈塔在島南邊，接在烏鬼洞後面順路）' },
    { s:'dafu', t:'12:15～13:30', n:'午餐' },
    { s:'aquarium', t:'13:45～15:15', n:'室內海洋生物＋水豚、草泥馬' },
    { s:'cafe', t:'15:30～17:30', n:'下午茶、看海放空' },
    { s:'downtown', t:'18:00～19:30', n:'晚餐' } ]},
  { md:'2/2', wd:'週二', title:'SUP／獨木舟 → 小吃與碧雲寺 → 觀星', stops:[
    { s:'hotel', t:'08:30～09:15', n:'早餐' },
    { s:'zhongao', t:'09:30～11:30', n:'視海況安排 SUP 或獨木舟' },
    { s:'hotel', t:'11:30～12:00', n:'回來沖洗' },
    { s:'downtown', t:'12:00～13:30', n:'相思麵、古早味粉腸、肉圓' },
    { s:'temple', t:'14:00～15:00', n:'參拜散步' },
    { s:'downtown', t:'15:15～19:30', n:'海龜燒、起司餅，二刷喜歡的地方，晚餐' },
    { s:'sunset', t:'20:30～21:30', n:'觀星' } ]},
  { md:'2/3', wd:'週三', title:'伴手禮 → 搭船返回東港', stops:[
    { s:'hotel', t:'08:30～09:30', n:'早餐、整理行李' },
    { s:'downtown', t:'09:45～10:45', n:'手工麻花捲、魷魚絲' },
    { s:'hotel', t:'11:00 前', n:'退房' },
    { s:'port', t:'11:10～11:55', n:'還車、取行李、報到' },
    { s:'pier', t:'12:30～13:20 抵達', n:'轉台灣好行 9127D 或共乘回左營' } ]}
];

// 示意的島內道路（以景點為轉折點，兩端自動接環島公路）
export const ROADS = [ ['port','downtown','sanlong','hotel','temple','dafu'], ['sunset','banyan','hotel','sunrise'], ['boar','deer','hotel'] ];
