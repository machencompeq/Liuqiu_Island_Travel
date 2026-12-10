#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fetch_photos.py：把景點照片從 Wikimedia Commons 抓進 repo（可重複執行）

    python tools/fetch_photos.py            # 只補缺少／有變動的照片
    python tools/fetch_photos.py --force    # 全部重新下載
    python tools/fetch_photos.py --check    # 只查授權與檔案是否存在，不寫任何東西

產出
    assets/photos/<spotId>/01.jpg, 02.jpg …   長邊最多 1280 px、JPEG、去除 EXIF
    assets/photos/manifest.json                重跑時用來判斷哪些檔案可以沿用
    src/photos.js                              export const PHOTOS = { spotId: [ … ] }
    docs/photo-credits.md                      照片出處與授權一覽

規則
    * 來源只有 Wikimedia Commons；作者與授權一律取自 API 的 extmetadata，不用猜的。
    * 只收 CC0／公有領域／CC BY／CC BY-SA／政府資料開放授權（OGDL），其餘跳過並警告。
    * 要換照片：改下面的 CURATED（景點 id → [(Commons 檔名, 繁中說明), …]，第一張是封面），
      然後重跑這支程式。
    * 只用標準函式庫 urllib ＋ Pillow；除了 assets/photos/ 以外不留任何快取。
"""
import argparse
import html
import io
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTO_DIR = os.path.join(ROOT, 'assets', 'photos')
MANIFEST = os.path.join(PHOTO_DIR, 'manifest.json')
OUT_JS = os.path.join(ROOT, 'src', 'photos.js')
OUT_MD = os.path.join(ROOT, 'docs', 'photo-credits.md')

API = 'https://commons.wikimedia.org/w/api.php'
UA = 'travel-guide-builder/1.0'
WIDTH = 1280            # Wikimedia 只提供固定幾種縮圖寬度（…960/1280/1920），不要改成別的數字
SIDES = (1280, 1120, 960)   # 長邊上限；壓不到 250 KB 以下才會往下一級縮
MAX_BYTES = 250 * 1024
QUALITIES = (80, 74, 68, 62)
API_PAUSE = 6.0         # 匿名用戶端的 API 配額很低（約每分鐘十來次），所以放慢
IMG_PAUSE = 1.0

# 景點順序與中文名稱（給 photo-credits.md 用）
SPOT_NAMES = {
    'port': '白沙觀光港', 'downtown': '白沙尾市區（美食街）', 'vase': '花瓶岩', 'beauty': '美人洞',
    'gebanwan': '蛤板灣（威尼斯海灘）', 'sunset': '落日亭', 'cafe': '海景咖啡（西岸）',
    'snorkel': '浮潛（杉福一帶）', 'hotel': '極之宿 一館', 'temple': '碧雲寺', 'boar': '山豬溝',
    'zhongao': '中澳沙灘', 'aquarium': '小琉球海洋館', 'sunrise': '旭日亭', 'dafu': '大福漁港',
    'lobster': '龍蝦洞', 'houshi': '厚石裙礁', 'wugui': '烏鬼洞', 'lighthouse': '白燈塔（琉球嶼燈塔）',
    'shanfu': '杉福生態廊道・潮間帶', 'duzaiping': '肚仔坪潮間帶', 'redrock': '紅番石・觀音石',
    'deer': '鹿粼梅花鹿園區', 'subboat': '半潛艇／玻璃船', 'banyan': '百年老榕樹', 'sanlong': '三隆宮',
    'haizikou': '海子口漁港', 'binwan': '濱灣文旅', 'church': '海上教堂（大鵬灣）', 'market': '東港華僑市場',
    'donglong': '東隆宮', 'guangfu': '光復路小吃街（東港）', 'pier': '東港碼頭（東琉線交通船）',
    # 私房景點（data.js 的 gem:true）；沒有合適授權照片的就不列，畫面會顯示預留圖
    'g_lingshan': '靈山寺廟埕', 'g_church': '琉球教會', 'g_station': '琉球海洋驛站', 'g_shuixian': '小琉球水仙宮',
    'g_airport': '小琉球機場舊址', 'g_shrine': '東港神社遺跡', 'g_tuna': '海之坵（黑鮪魚雕塑）',
    'g_auction': '東港魚市場', 'g_zhenhai': '鎮海公園',
}

# 不是從 Commons 來的照片（旅客自己拍的），固定排在該景點最前面
LOCAL_FIRST = {
    'binwan': [{'src': 'assets/binwan.jpg', 'caption': '濱灣文旅（旅客自拍）',
                'author': '旅客本人', 'license': '', 'page': ''}],
}

# ★ 精選清單：景點 id → [(Commons 檔名（不含 File:）, 說明), …]，第一張是封面
CURATED = {
    'port': [
        ('停在白沙尾觀光港的泰富3號.jpg', '泰富號交通船｜出港時順光拍船身'),
        ('小琉球白沙尾港.jpg', '白沙尾港內的船隻'),
        ('Xiao Liuqiu island.jpg', '港邊的彩色街屋'),
        ('Dapeng Bay National Scenic Area, Tourism Administration 8.jpg', '白沙觀光港的彩虹候船室'),
        ('Baisha Port.JPG', '夜裡的白沙碼頭'),
        ('Baishawei Port, Lamay Island.JPG', '白沙觀光港'),
    ],
    'downtown': [
        ('Sanmin Street Liuqiu.jpg', '三民路一帶'),
        ('Street View of Lamay Island.JPG', '小琉球街景｜拍人可找有招牌的騎樓'),
        ('Street View of Zhongzheng Road, Lamay Island.JPG', '中正路街景'),
        ('小琉球瓦厝內正門.jpg', '白沙尾的老宅「瓦厝內」'),
    ],
    'vase': [
        ('Vase Rock on Lambai Island (Xiaoliuqiu).jpg', '花瓶岩全景'),
        ('Vase Rock, Lamay Island 2015-10-09 (cropped).jpg', '低角度拍，把岩頂植物拍成剪影'),
        ('Vase Rock (cropped).jpg', '夕照下的花瓶岩'),
        ('花瓶岩.jpg', '浪花中的花瓶岩'),
        ('Dapeng Bay National Scenic Area, Tourism Administration 4.jpg', '花瓶岩與浮潛遊客'),
        ('Vase Rock of Lamay Island 2006-07-23.jpg', '從岸邊望向花瓶岩'),
        ('花瓶石.JPG', '退潮時可以走近花瓶岩'),
    ],
    'beauty': [
        ('Beautiful Maiden Cave, Lamay Island 01.JPG', '美人洞海蝕地形'),
        ('Bat Cave of Beautiful Maiden Cave, Lamay Island 01.JPG', '美人洞裡的蝙蝠洞'),
        ('Trees of Beautiful Maiden Cave, Lamay Island 02.JPG', '步道旁的熱帶植物｜樹蔭下適合拍人像'),
        ('Bat Cave of Beautiful Maiden Cave, Lamay Island 03.JPG', '洞內的石階步道'),
        ('美人洞一線天.jpg', '美人洞一線天'),
        ('美人洞迷人陣.jpg', '迷人陣旁的休息平台'),
        ('Cave in the Cave of Beautiful Maiden Cave, Lamay Island 02.JPG', '珊瑚礁岩間的窄道'),
    ],
    'gebanwan': [
        ('小琉球海灘 01.jpg', '小琉球海灘（示意）｜逆光拍人記得開閃光燈'),
    ],
    'sunset': [
        ('Haizikou harbour sunset.jpg', '小琉球的夕陽（海子口，示意）'),
        ('View In Front of Old Howitzer Front, Lamay Island.JPG', '傍晚的觀海平台（示意）'),
        ('Xiao Liuqiu Island.jpg', '西北岸的黃昏海面（示意）'),
    ],
    'cafe': [
        ('Bigtom Xiaoliouciou in the morning on 7 February 2006.jpg', '海景冰淇淋咖啡店（示意）'),
        ('小琉球之美.jpg', '清澈的礁岩海岸（示意）'),
    ],
    'snorkel': [
        ('小琉球與綠蠵龜浮潛共游.jpg', '與綠蠵龜共游'),
        ('Dapeng Bay National Scenic Area, Tourism Administration 3.jpg', '小琉球珊瑚礁'),
        ('Broadclub Cuttlefish, Lambai Island imported from iNaturalist photo 115253616.jpg', '小琉球海域的花枝'),
        ('Magnificent Sea Anemone, 小琉球（水管軟珊瑚區） imported from iNaturalist photo 108476771.jpg', '海葵與小丑魚'),
        ('Magnificent Sea Anemone, 小琉球（美人洞） imported from iNaturalist photo 108475645.jpg', '美人洞海域的公主海葵'),
    ],
    'hotel': [],       # Commons 上沒有極之宿的照片
    'temple': [
        ('小琉球碧雲寺正立面.jpg', '碧雲寺正面'),
        ('小琉球碧雲寺.jpg', '碧雲寺拜殿'),
        ('Biyun Temple Liuqiu.jpg', '廟埕擺滿供品的祭典'),
        ('小琉球碧雲寺龍柱柱頭2.jpg', '龍柱與木雕彩繪'),
        ('A pavilion under Biyun Temple, Lamay Island.JPG', '碧雲寺下方的涼亭'),
    ],
    'boar': [
        ('Plants in Shanzhugou, Lamay Island.JPG', '林間植物'),
        ('Yixiantian in Shanzhugou, Lamay Island 01.JPG', '山豬溝一線天｜直幅構圖拍人'),
        ('山豬溝防空洞外步道.jpg', '林間木棧道'),
        ('山豬溝礁岩石洞.jpg', '礁岩下的棧道'),
        ('山豬溝一線天.jpg', '一線天的巨岩'),
        ('山豬溝解說平台景色.jpg', '解說平台旁的姑婆芋'),
    ],
    'zhongao': [
        ('White Sand Beach of Lamay Island 01.JPG', '中澳沙灘與戲水遊客'),
        ('White Sand Beach of Lamay Island 02.JPG', '中澳沙灘的白沙'),
    ],
    'aquarium': [],    # Commons 上沒有海洋館的照片
    'sunrise': [
        ('Sunrise Pavilion, Lamay Island 01.JPG', '旭日亭'),
        ('Sunrise Pavilion, Lamay Island 02.JPG', '旭日亭下的裙礁海岸'),
        ('Sunrise Pavilion, Lamay Island 03.JPG', '亭旁的浪花造型雕塑'),
    ],
    'dafu': [
        ('小琉球大福漁港.jpg', '大福漁港'),
        ('Bule (19754517).jpeg', '藍調時分的漁港'),
    ],
    'lobster': [
        ('Lobster Cave, Lamay Island.JPG', '龍蝦洞礁岩海岸｜廣角拍礁石紋理'),
        ('Spotfin Lionfish, 小琉球（龍蝦洞岸潛左側） imported from iNaturalist photo 107573360.jpg', '龍蝦洞海域的獅子魚'),
    ],
    'houshi': [
        ('小琉球厚石群礁.jpg', '厚石裙礁全景'),
    ],
    'wugui': [
        ('A view of the ocean in Ghost Cave Park, Lamay Island.JPG', '烏鬼洞風景區的海景'),
        ('烏鬼洞出口與烏鬼洞風景區記事碑.jpg', '烏鬼洞出口'),
        ('烏鬼洞內部步道.jpg', '洞區的礁岩步道'),
        ('烏鬼洞內部步道 03.jpg', '步道與觀海平台'),
        ('烏鬼洞內部廟宇眺望.jpg', '臨海平台的金爐'),
        ('烏鬼洞入口 01.jpg', '入口處的圓形建築'),
    ],
    'lighthouse': [
        ('Liuqiuyu Lighthouse, Lamay Island 01.JPG', '白燈塔'),
        ('Liuchiu Yu Lighthouse, Maritime and Port Bureau, MOTC.jpg', '傍晚亮燈的白燈塔｜直幅構圖'),
        ('20240623 Liuchiu Yu Lighthouse.jpg', '通往白燈塔的階梯'),
    ],
    'shanfu': [
        ('Pale-barred Coris, 小琉球（杉福漁港岸潛） imported from iNaturalist photo 107541720.jpg', '杉福海域的隆頭魚'),
        ('小琉球海灘 03.jpg', '西北岸海景（示意）'),
    ],
    'duzaiping': [
        ('小琉球海灘 02.jpg', '西北岸的潮間帶（示意）'),
    ],
    'redrock': [
        ('Looking along road towards Hongfan Rock.jpg', '環島公路旁的紅番石'),
    ],
    'deer': [],        # Commons 上沒有鹿粼的照片
    'subboat': [
        ('Boat Nearby Lamay Island.JPG', '小琉球近海的觀光船'),
    ],
    'banyan': [
        ('One-hundrad-years Banyan in Lamay Island.JPG', '百年老榕樹'),
    ],
    'sanlong': [
        ('小琉球三隆宮.jpg', '三隆宮'),
        ('小琉球三隆宮戲台.jpg', '三隆宮戲台'),
        ('Ying Wang Ceremony in Liuqiu Island.jpg', '迎王祭典的王船遶境'),
        ('小琉球三隆宮混元法舟.jpg', '廟內的混元法舟'),
        ('台灣小琉球送王-2.jpg', '迎王祭典燒王船'),
        ('小琉球三隆宮神龕上部.jpg', '正殿的木雕與燈籠'),
    ],
    'haizikou': [
        ('Haizikou harbour sunset.jpg', '海子口漁港夕陽'),
    ],
    'binwan': [],      # 只有旅客自己拍的 assets/binwan.jpg（見 LOCAL_FIRST）
    'church': [
        ('大鵬灣海上教堂正面照.jpg', '大鵬灣海上教堂'),
        ('大鵬灣海上教堂與長堤.jpg', '海上教堂與長堤'),
        ('大鵬灣海上教堂側照.jpg', '教堂側面與步道'),
        ('觀光遊船與大鵬灣海上教堂.jpg', '遊船駛過海上教堂'),
        ('海上教堂咖啡上帝之窗.jpg', '教堂內的「上帝之窗」'),
        ('鵬灣跨海大橋.JPG', '鵬灣跨海大橋'),
        ('VR影片攝製案照片《印象》屏東 鵬灣跨海大橋01 (cropped).jpg', '夕陽下的鵬灣跨海大橋'),
        ('大鵬灣海上教堂遠照.jpg', '樹影間遠眺海上教堂'),
    ],
    'market': [
        ('Sashimi Bowl from Donggang Seafood Market in Pingtung, Taiwan - Flickr - midnightbreakfastcafe.jpg', '華僑市場的生魚片丼'),
        ('週日的東港華僑市場內部.JPG', '華僑市場內的攤位'),
        ('07.14 總統參訪「東港漁港漁產品直銷中心(華僑市場)」 (50111742357).jpg', '市場裡的旗魚鬆'),
        ('07.14 總統參訪「東港漁港漁產品直銷中心(華僑市場)」 (50110940863).jpg', '現點現做的海鮮料理'),
        ('Ruvettus pretiosus sashimi.jpg', '東港的生魚片拼盤'),
        ('07.14 總統前往東港漁港漁產品直銷中心（華僑市場）振興產業行程 (50111624072).jpg', '現炸的市場小吃'),
    ],
    'donglong': [
        ('東港東隆宮20230822.jpg', '金碧輝煌的東隆宮牌樓'),
        ('Donglong Temple-02.2025-03-10.jpg', '東隆宮正殿外觀'),
        ('東隆宮王船出牌樓.jpg', '迎王祭典王船出牌樓'),
        ('Donggang Donglong Temple Tor Stadtseite 3.jpg', '東隆宮牌樓'),
        ('Donglong Temple-08.2025-03-10.jpg', '拜殿的龍柱與燈籠'),
        ('Roof of the Donglong Temple-04.2025-03-10.jpg', '屋頂的剪黏與交趾陶'),
        ('Donggang Donglong Temple Tor Unterseite 2.jpg', '牌樓下方的金色藻井'),
        ('東港東隆宮.JPG', '東港東隆宮'),
    ],
    'guangfu': [
        ('屏東縣東港夜市.jpg', '東港夜市（示意）'),
        ('Fried rice with Sakura shrimp.JPG', '櫻花蝦炒飯（示意）'),
        ('東港仿日本神社打卡地標.jpg', '東港燈籠打卡地標（示意）'),
        ('周日午後的東港鎮朝隆路一景.JPG', '朝隆路街景（示意）'),
        ('東港鎮光復路三段街景 20250310.jpg', '光復路三段的人行道'),
    ],
    'pier': [
        ('停在白沙尾觀光港的東昇11號.jpg', '交通船'),
        ('泰富3號渡輪.jpg', '泰富3號交通船'),
        ('東港鹽埔漁港-東港泊區.jpg', '東港漁港的東港泊區'),
        ('屏東縣東港漁港.jpg', '東港漁港的漁船'),
    ],
    # ── 私房景點：說明只寫 Commons 檔案說明裡有的內容
    'g_lingshan': [
        ('小琉球靈山寺.jpg', '靈山寺'),
        ('靈山寺正立面.jpg', '靈山寺正面'),
        ('小南海靈山寺正門照.jpg', '小南海靈山寺正門'),
        ('靈山寺凌霄寶殿.jpg', '靈山寺凌霄寶殿'),
    ],
    'g_church': [
        ('琉球教會.jpg', '琉球教會'),
        ('琉球教會2.jpg', '琉球教會'),
    ],
    'g_station': [
        ('原臺灣省保安司令部職業訓導第三總隊（小琉球） 02.jpg', '原職業訓導第三總隊舊址（國家人權博物館照片）'),
    ],
    'g_shuixian': [
        ('小琉球水仙宮.jpg', '小琉球水仙宮'),
        ('小琉球水仙宮欽點五毒大神.jpg', '水仙宮的欽點五毒大神'),
    ],
    'g_airport': [
        ('小琉球直昇機起降場.JPG', '直升機起降場（2009 年拍攝，現況可能不同）'),
    ],
    'g_shrine': [
        ('海濱國小孔子祠.jpg', '海濱國小孔子祠（原東港神社正殿改建）'),
        ('東港鎮海濱國小孔子祠近照.jpg', '孔子祠近照'),
        ('東港神社石橋.JPG', '東港神社的石橋'),
        ('東港神社捐款芳名柱與燈籠.jpg', '捐款芳名柱與燈籠'),
        ('東港神社.jpg', '1936 年的東港神社（舊照）'),
    ],
    'g_tuna': [
        ('東港漁港海之坵與黑鮪魚雕塑.jpg', '海之坵與黑鮪魚雕塑'),
        ('東港黑鮪魚雕塑與海之坵看台.jpg', '黑鮪魚雕塑與看台'),
        ('東港黑鮪魚雕塑魚身.jpg', '黑鮪魚雕塑近照'),
    ],
    'g_auction': [
        ('東港漁港與東港海事.jpg', '東港漁港（不是拍賣場內部）'),
    ],
    'g_zhenhai': [
        ('從東港觀海樓望鎮海公園沙灘.JPG', '從觀海樓看鎮海公園的沙灘（2019 年）'),
        ('東港鎮海宮.jpg', '公園旁的鎮海宮'),
    ],
}

# LicenseShortName 是 "Attribution" 時，必須屬於下列分類之一（政府開放授權）才收
GOV_CATS = ('Category:GWOIA', 'Category:OGDL', 'Category:OGDL-Taiwan-1.0')

ALLOWED = re.compile(
    r'^(cc0|cc[ -]by(-sa)?([ -]\d(\.\d)?)?([ -][a-z]{2,5})?|public domain|pd\b.*|pdm.*|'
    r'ogdl.*|gwoia.*|open government data license.*|政府資料開放授權.*|'
    r'attribution \((gwoia|ogdl)[^)]*\))$', re.I)
REJECT = re.compile(r'(-nc|-nd|fair use|non-?commercial|no ?deriv)', re.I)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


_last = {'t': 0.0}


def http_get(url, pause, data=None):
    """循序、有間隔的請求（有 data 就用 POST）；遇到 429/503 依 Retry-After 退避重試。"""
    for attempt in range(8):
        wait = pause - (time.time() - _last['t'])
        if wait > 0:
            time.sleep(wait)
        _last['t'] = time.time()
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                ra = e.headers.get('Retry-After') or ''
                delay = min(int(ra), 120) if ra.isdigit() else 10 * (attempt + 1)
                log(f'  HTTP {e.code}，{delay} 秒後重試')
                time.sleep(delay + 1)
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            log(f'  連線錯誤（{str(e)[:80]}），重試')
            time.sleep(3 * (attempt + 1))
    raise RuntimeError('重試多次仍失敗：' + url)


def api(**params):
    # 用 POST：一次查幾十個中文檔名時，GET 的網址會過長（HTTP 414）
    params.update(format='json', formatversion='2')
    return json.loads(http_get(API, API_PAUSE, urllib.parse.urlencode(params).encode('utf-8')))


def strip_html(s):
    s = re.sub(r'<(style|script)[^>]*>.*?</\1>', '', s or '', flags=re.S | re.I)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s)
    return re.sub(r'\s+', ' ', s).strip()


def fetch_info(titles):
    """一次最多 50 個檔名，回傳 { 'File:xxx': {...} }（含重新導向後的檔名對應）。"""
    out = {}
    titles = list(dict.fromkeys(titles))
    for i in range(0, len(titles), 50):
        chunk = titles[i:i + 50]
        cont = {}
        while True:
            r = api(action='query', titles='|'.join('File:' + t for t in chunk), redirects='1',
                    prop='imageinfo|categories', iiprop='url|extmetadata|size|mime',
                    iiurlwidth=str(WIDTH), iiextmetadatafilter='Artist|LicenseShortName|LicenseUrl|Credit',
                    clcategories='|'.join(GOV_CATS), cllimit='max', **cont)
            q = r.get('query', {})
            alias = {}
            for n in q.get('normalized', []) + q.get('redirects', []):
                alias[n['to']] = alias.get(n['from'], n['from'])
            for p in q.get('pages', []):
                rec = out.setdefault(p['title'], {'title': p['title'], 'gov': ''})
                if p['title'] in alias:
                    out[alias[p['title']]] = rec
                for c in p.get('categories', []):
                    rec['gov'] = c['title'].split(':', 1)[1]
                if 'imageinfo' in p:
                    ii = p['imageinfo'][0]
                    em = ii.get('extmetadata', {})
                    thumb = ii.get('thumburl') or ii['url']
                    rec.update(
                        thumburl=thumb,
                        remote=thumb.split('?', 1)[0],   # 去掉 API 附加的 utm_* 追蹤參數
                        page=ii.get('descriptionurl', ''),
                        author=strip_html(em.get('Artist', {}).get('value', ''))
                        or strip_html(em.get('Credit', {}).get('value', '')),
                        license=strip_html(em.get('LicenseShortName', {}).get('value', '')),
                    )
            if 'continue' in r:
                cont = r['continue']
            else:
                break
    for rec in out.values():
        # 政府網站資料開放宣告（GWOIA）的檔案，API 的 LicenseShortName 只會寫 "Attribution"；
        # 以檔案所屬的 Commons 分類確認後，把分類名稱補在後面。
        if rec.get('license') == 'Attribution' and rec.get('gov'):
            rec['license'] = f"Attribution ({rec['gov']})"
    return {k: v for k, v in out.items() if 'thumburl' in v}


def license_ok(name):
    name = (name or '').strip()
    return bool(name) and not REJECT.search(name) and bool(ALLOWED.match(name))


def encode(raw):
    """套用 EXIF 方向 → 轉 RGB → 長邊縮到 1280 → 重新壓成不含 EXIF 的 JPEG（盡量 ≤ 250 KB）。"""
    im = Image.open(io.BytesIO(raw))
    im = ImageOps.exif_transpose(im)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        bg = Image.new('RGB', im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        im = bg
    else:
        im = im.convert('RGB')
    data, size = b'', im.size
    # 先降品質；細節很多（樹林、廟宇雕飾）的照片降到 62 還是太大時，再把尺寸縮小一級
    for side in SIDES:
        small = im
        if max(im.size) > side:
            small = im.copy()
            small.thumbnail((side, side), Image.LANCZOS)
        for q in QUALITIES:
            buf = io.BytesIO()
            small.save(buf, 'JPEG', quality=q, optimize=True, progressive=True)
            data, size = buf.getvalue(), small.size
            if len(data) <= MAX_BYTES:
                return data, size
    return data, size


def js_str(s):
    return "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"


def main():
    ap = argparse.ArgumentParser(description='從 Wikimedia Commons 下載景點照片')
    ap.add_argument('--force', action='store_true', help='忽略既有檔案，全部重新下載')
    ap.add_argument('--check', action='store_true', help='只檢查，不下載也不寫檔')
    args = ap.parse_args()
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')

    unknown = [s for s in CURATED if s not in SPOT_NAMES]
    if unknown:
        sys.exit('CURATED 有未知的景點 id：' + ', '.join(unknown))

    all_titles = [t for lst in CURATED.values() for t, _ in lst]
    log(f'查詢 {len(set(all_titles))} 個檔案的授權資訊…')
    info = fetch_info(all_titles)

    old = {}
    if os.path.exists(MANIFEST) and not args.force:
        with open(MANIFEST, encoding='utf-8') as f:
            for e in json.load(f):
                old[e['title']] = e

    problems, plan = [], {}
    for spot in SPOT_NAMES:
        keep = []
        for title, caption in CURATED.get(spot, []):
            rec = info.get('File:' + title)
            if not rec:
                problems.append(f'{spot}: 找不到檔案 {title}')
                continue
            if not license_ok(rec['license']):
                problems.append(f'{spot}: 授權不符（{rec["license"] or "不明"}）{title}')
                continue
            keep.append((title, caption, rec))
        plan[spot] = keep

    if args.check:
        for spot, keep in plan.items():
            print(f'{spot:10s} {len(keep)}')
        for p in problems:
            print('!!', p)
        return 1 if problems else 0

    # 先把所有影像位元組準備好（沿用或下載），最後才動檔案系統
    blobs = {}
    for spot, keep in plan.items():
        for title, caption, rec in keep:
            if title in blobs:
                continue
            o = old.get(title)
            path = os.path.join(ROOT, o['src']) if o else ''
            if (o and o.get('remote') == rec['remote'] and os.path.exists(path)
                    and os.path.getsize(path) <= MAX_BYTES):
                with open(path, 'rb') as f:
                    blobs[title] = (f.read(), (o['w'], o['h']))
                continue
            log(f'下載 {spot}: {title}')
            try:
                blobs[title] = encode(http_get(rec['thumburl'], IMG_PAUSE))
            except Exception as e:  # noqa: BLE001  單張失敗不要讓整批中斷
                problems.append(f'{spot}: 下載失敗 {title}（{e}）')

    photos, manifest, total = {}, [], 0
    for spot, keep in plan.items():
        entries = []
        for e in LOCAL_FIRST.get(spot, []):
            e = dict(e)
            try:
                with Image.open(os.path.join(ROOT, e['src'])) as im:
                    e['w'], e['h'] = ImageOps.exif_transpose(im).size
            except OSError:
                log(f'  找不到本機照片 {e["src"]}')
            entries.append(e)
        d = os.path.join(PHOTO_DIR, spot)
        if os.path.isdir(d):
            shutil.rmtree(d)
        n = 0
        for title, caption, rec in keep:
            if title not in blobs:
                continue
            data, (w, h) = blobs[title]
            n += 1
            os.makedirs(d, exist_ok=True)
            rel = f'assets/photos/{spot}/{n:02d}.jpg'
            with open(os.path.join(ROOT, rel), 'wb') as f:
                f.write(data)
            total += len(data)
            e = {'src': rel, 'remote': rec['remote'], 'caption': caption, 'author': rec['author'],
                 'license': rec['license'], 'page': rec['page'], 'w': w, 'h': h}
            entries.append(e)
            manifest.append(dict(e, spot=spot, title=title))
        if entries:
            photos[spot] = entries

    os.makedirs(PHOTO_DIR, exist_ok=True)
    with open(MANIFEST, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)

    # ---- src/photos.js ----
    keys = ('src', 'remote', 'caption', 'author', 'license', 'page', 'w', 'h')
    lines = ['// 由 tools/fetch_photos.py 自動產生，請勿手改；要換照片請改那支程式裡的 CURATED 再重跑。',
             '// 照片來源：Wikimedia Commons（作者與授權見各筆資料，彙整於 docs/photo-credits.md）。',
             'export const PHOTOS = {']
    for spot, entries in photos.items():
        lines.append(f'  {spot}: [')
        for e in entries:
            parts = []
            for k in keys:
                if k in e:
                    parts.append(f'{k}:{e[k]}' if isinstance(e[k], int) else f'{k}:{js_str(e[k])}')
            lines.append('    { ' + ', '.join(parts) + ' },')
        lines.append('  ],')
    lines.append('};')
    lines.append('')
    with open(OUT_JS, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines))

    # ---- docs/photo-credits.md ----
    md = ['# 照片出處與授權', '',
          '> 本檔由 `tools/fetch_photos.py` 自動產生，請勿手改。', '',
          '手冊裡的景點照片全部取自 [Wikimedia Commons](https://commons.wikimedia.org/)，'
          '只收錄 CC0／公有領域／CC BY／CC BY-SA／政府資料開放授權的檔案。'
          '作者與授權名稱直接取自 Commons API 的 `extmetadata`（Artist、LicenseShortName）。'
          '照片皆縮小到長邊 1280 px 以內並重新壓縮，除此之外沒有修改。', '',
          '授權欄寫「Attribution (GWOIA)」的是政府機關依「政府網站資料開放宣告」釋出的照片'
          '（API 只回傳 Attribution，另以檔案所屬的 Commons 分類 GWOIA 確認）。'
          '說明裡標「（示意）」的照片拍的是同一帶的景色，不是該景點本身。', '',
          '`assets/binwan.jpg`（濱灣文旅）是旅客本人拍攝，不在此表。', '',
          '| 景點 | 檔案 | 說明 | 作者 | 授權 | 連結 |', '|---|---|---|---|---|---|']
    esc = lambda s: s.replace('|', '\\|')  # noqa: E731
    for e in manifest:
        md.append(f"| {SPOT_NAMES[e['spot']]} | `{e['src']}` | {esc(e['caption'])} | {esc(e['author'])} "
                  f"| {esc(e['license'])} | [{esc(e['title'])}]({e['page']}) |")
    empty = [SPOT_NAMES[s] for s in SPOT_NAMES if s not in photos]
    if empty:
        md += ['', '## 沒有照片的景點', '',
               'Commons 上找不到合適又可自由使用的照片，介面會顯示預留圖：' + '、'.join(empty) + '。']
    md.append('')
    with open(OUT_MD, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(md))

    print(f'完成：{len(manifest)} 張、{total / 1024 / 1024:.1f} MB')
    for spot in SPOT_NAMES:
        print(f'  {spot:10s} {len(photos.get(spot, []))}')
    for p in problems:
        print('!!', p)
    return 0


if __name__ == '__main__':
    sys.exit(main())
