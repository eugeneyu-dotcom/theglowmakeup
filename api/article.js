// Vercel Serverless Function：伺服器端渲染 article.html
//
// 為什麼需要這個：全站原本是純前端渲染（CSR），article.html 的原始 HTML 骨架裡
// 文章內容區塊是空的（只有「載入中...」），標題/meta description/og:image 都要等
// JS 抓完 articles.json 才會補上去。這導致：
//   1. Google 爬蟲雖然會執行 JS，但要排隊到「渲染」這一關才看得到真正內容，拖慢索引速度
//   2. LINE/Threads/Facebook 等社群分享預覽卡片產生器不會執行 JS，抓到的永遠是同一個
//      通用標題「Glow Makeup | 保養專欄」跟空白圖，拖累社群分享點擊率
//
// 這支 function 承接對 /article.html 的請求（見 vercel.json 的 rewrite），讀本機
// article.template.html 當範本、articles.json 當資料源。
//
// ⚠️ 範本檔名刻意不叫 article.html：Vercel 的 rewrites 是在「檔案系統比對之後」才
// 執行的，只要根目錄存在同名的 article.html，請求就會被那個靜態檔直接接走，rewrite
// 永遠不會觸發（2026-10-06 查出：SSR 自 3187a1f 上線起從未真正生效，線上 58 篇文章頁
// 的原始 HTML 共用同一組 title/description、og:image 全空）。把範本改名讓 /article.html
// 在檔案系統查無對應，rewrite 才會把請求交給這支 function，把真正的標題/meta/schema/文章內文
// 直接寫進伺服器回傳的 HTML 裡——網址完全不變，站內外所有連結、GSC 已收錄的網址都不用動。
// 瀏覽器載入後 script.js 原本的 CSR 邏輯還是會照跑一次（重新渲染同一份內容），
// 純粹是多一次冪等的 DOM 更新，不影響互動功能，也是這支 function 出錯時的安全網。
//
// 任何一步出錯都 fallback 回傳「未經改寫的原始靜態範本」，行為等同修這支 function 之前的
// 現況（讓 CSR 補內容），而不是讓文章頁掛掉、比現況更差。

const fs = require('fs');
const path = require('path');

function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

function readTemplate() {
    return fs.readFileSync(path.join(process.cwd(), 'article.template.html'), 'utf-8');
}

function readArticles() {
    const raw = fs.readFileSync(path.join(process.cwd(), 'articles.json'), 'utf-8');
    return JSON.parse(raw).articles || [];
}

// 優化測試（三）結構化資料：只對下面 3 篇推薦榜輸出 ItemList JSON-LD（2026-12-08 使用者同意計畫，
// 計畫檔：Glow Up_skills/資料/文章優化/測試三_結構化資料_測試計畫_20261208.md）。
// 對照組 highlighter-contour-review-2026、lotion-review-2026 刻意不加；舊文章不加，新文章見下方 12/15 區塊。
// 順序照文章內榜單表格（蜜粉＝比較表、眼影刷＝分數表、遮瑕膏＝分數一覽表）；
// 每筆是 [文章裡的顯示名稱, site-data.json 的商品 name]，url 用商品頁的 canonical 格式。
// 不要在這裡加 Product／AggregateRating／FAQPage（理由見計畫檔第二節）。
const ITEM_LIST_ARTICLES = {
    'setting-powder-review-2026': [
        ['雅詩蘭黛 Double Wear 粉持久絲柔空氣蜜粉', 'Double Wear 粉持久絲柔空氣蜜粉'],
        ['NARS 裸光蜜粉餅', '裸光蜜粉餅'],
        ['植村秀 無極限持妝輕蜜粉', '無極限持妝輕蜜粉'],
        ['資生堂 超進化空氣蜜粉', '超進化空氣蜜粉'],
        ['YSL 恆久完美持久柔霧蜜粉', '恆久完美持久柔霧蜜粉'],
        ['MAKE UP FOREVER HD SKIN 粉無痕光圈蜜粉', 'HD SKIN 粉無痕光圈蜜粉'],
        ['DIOR 迪奧超完美柔光蜜粉餅', '迪奧超完美柔光蜜粉餅'],
        ['M.A.C 超持妝輕透濾鏡蜜粉', '超持妝輕透濾鏡蜜粉'],
        ['蘭蔻 零粉感超持久蜜粉', '零粉感超持久蜜粉'],
        ['CHANEL 香奈兒輕盈完美蜜粉', '香奈兒輕盈完美蜜粉'],
        ['Bobbi Brown 冬蟲夏草奢光蜜粉', '冬蟲夏草奢光蜜粉'],
    ],
    'eyeshadow-brush-review-2026': [
        ['M.A.C #217專業彩妝刷', '#217專業彩妝刷'],
        ['DIOR 迪奧專業後台眼影刷', '迪奧專業後台眼影刷'],
        ['MAKE UP FOREVER 中型暈染眼影刷 #218', '中型暈染眼影刷 #218'],
        ['植村秀 專業眼影刷10N', '專業眼影刷10N'],
        ['資生堂 小斜角多效眼彩刷', '小斜角多效眼彩刷'],
        ['Bobbi Brown 眼影刷', '眼影刷'],
        ['CHANEL Nº202香奈兒扁平眼影刷', 'Nº202香奈兒扁平眼影刷'],
    ],
    'concealer-review-2026': [
        ['DIOR 超完美持久遮瑕乳', 'DIOR超完美持久遮瑕乳'],
        ['M.A.C 超持妝六色遮瑕盤', '超持妝六色遮瑕盤'],
        ['CHANEL 香奈兒原生美肌遮瑕精萃', '香奈兒原生美肌遮瑕精萃'],
        ['YSL 恆久完美精準無瑕遮瑕液', '恆久完美精準無瑕遮瑕液'],
        ['NARS 妝點甜心遮瑕蜜', '妝點甜心遮瑕蜜'],
        ['Bobbi Brown 全方位奶油遮瑕盤', '全方位奶油遮瑕盤'],
        ['植村秀 無極限持久遮瑕筆', '無極限持久遮瑕筆'],
        ['MAKE UP FOR EVER HD SKIN 粉無痕魔力防水遮瑕霜', 'HD SKIN 粉無痕魔力防水遮瑕霜'],
    ],
    // 2026-12-15 使用者指示：新文章也加 ItemList（不屬於測試（三），不算處理組）。
    // 順序照文章逐款點評／商品出現順序；第二欄：site-data 商品 name、'drugstore:<slug>'（開架商品頁）、
    // null（站上沒有商品頁，只輸出名稱）。沒有商品清單的新文章（cosmetics-shelf-life-guide、
    // olive-young-product-guide-2026）不加。
    'exchange-gift-counter-beauty-2026': [
        ['植村秀 絕翹精準專業睫毛夾', null],
        ['肌膚之鑰 精萃化妝棉 II', null],
        ['MAKE UP FOR EVER 全能美妝蛋', null],
        ['資生堂 SHISEIDO 輕柔感化粧棉', null],
        ['M.A.C 超透亮冰晶潤唇露', '超透亮冰晶潤唇露'],
        ['雅詩蘭黛 璀璨假期唇萃典藏禮盒', null],
        ['M.A.C 妝前唇霜', '妝前唇霜'],
        ['MAKE UP FOR EVER 彈力美妝蛋', '彈力美妝蛋'],
        ['MAKE UP FOR EVER 超能量冰沙翹唇萃', '超能量冰沙翹唇萃'],
        ['雅詩蘭黛 Pure Color 水啵啵琉璃潤唇膏', 'Pure Color 水啵啵琉璃潤唇膏'],
        ['NARS 冰雪幻境唇彩2入禮盒', null],
        ['植村秀 極致飛翹專業睫毛夾', null],
        ['DIOR 迪奧粉漾水光潤唇釉', '迪奧粉漾水光潤唇釉'],
        ['DIOR 迪奧癮誘粉漾潤唇膏', '迪奧癮誘粉漾潤唇膏'],
        ['植村秀 無色限玻光潤色嘟唇精華', '無色限玻光潤色嘟唇精華'],
    ],
    'micellar-water-review-2026': [
        ['BIODERMA 貝膚黛瑪 Sensibio 舒敏高效潔膚液', 'drugstore:bioderma-sensibio-h2o'],
        ['Bifesta 碧菲絲特 保濕即淨卸妝水', 'drugstore:bifesta-micellar-water-serum-moist'],
        ['CHANEL 香奈兒深海精萃卸妝水', '香奈兒深海精萃卸妝水'],
        ['資生堂 完美水漾卸妝水', '完美水漾卸妝水'],
        ['Bobbi Brown 瞬間雙效卸妝液', '瞬間雙效卸妝液'],
        ['DIOR 迪奧極淨舒緩卸妝水', '迪奧極淨舒緩卸妝水'],
    ],
    'blush-review-2026': [
        ['M.A.C 柔礦迷光腮紅', '柔礦迷光腮紅'],
        ['資生堂 摩霧煥妍餅', '摩霧煥妍餅'],
        ['Bobbi Brown 漾香腮紅', '漾香腮紅'],
        ['DIOR 迪奧超完美亮妍腮紅', '迪奧超完美亮妍腮紅'],
        ['NARS 炫色腮紅', '炫色腮紅'],
        ['蘭蔻 煥采單色腮紅盤', '煥采單色腮紅盤'],
        ['YSL 恆久完美透膚煙染腮紅', '恆久完美透膚煙染腮紅'],
    ],
    'lip-dryness-care-2026': [
        ['M.A.C 妝前唇霜', '妝前唇霜'],
        ['YSL 情挑誘光潤唇膏', '情挑誘光潤唇膏'],
        ['CHANEL 香奈兒COCO超水感修護唇膏', '香奈兒COCO超水感修護唇膏'],
    ],
    'lipstick-review-2026': [
        ['植村秀 無色限輕霧保濕唇膏', '無色限輕霧保濕唇膏'],
        ['DIOR 迪奧藍星唇膏', '迪奧藍星唇膏'],
        ['NARS 奢慾緞光唇膏', '奢慾緞光唇膏'],
        ['YSL 奢華緞面唇膏', '奢華緞面唇膏'],
        ['肌膚之鑰 奢華訂製粉漾潤唇膏', '奢華訂製粉漾潤唇膏'],
    ],
    'eyebrow-pencil-review-2026': [
        ['CHANEL 香奈兒防水斜角眉筆', '香奈兒防水斜角眉筆'],
        ['植村秀 武士刀眉筆', '武士刀眉筆'],
        ['MAKE UP FOREVER AQUA 24H 超防水斜角塑眉筆', 'AQUA 24H 超防水斜角塑眉筆'],
        ['Bobbi Brown 超防水斜角眉筆', '超防水斜角眉筆'],
        ['DIOR 迪奧絕對搶眼造型眉筆', '迪奧絕對搶眼造型眉筆'],
        ['M.A.C 持色眉筆', '持色眉筆'],
    ],
};

function itemListUrl(itemName) {
    if (!itemName) return null;
    if (itemName.startsWith('drugstore:')) {
        return `https://www.theglowmakeup.org/drugstore-detail.html?p=${encodeURIComponent(itemName.slice('drugstore:'.length))}`;
    }
    return `https://www.theglowmakeup.org/item-detail.html?item=${encodeURIComponent(itemName)}&from=board`;
}

function buildItemListSchema(article, canonical) {
    const list = ITEM_LIST_ARTICLES[article.id];
    if (!list) return '';
    const json = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: article.title,
        url: canonical,
        numberOfItems: list.length,
        itemListElement: list.map(([label, itemName], i) => {
            const el = { '@type': 'ListItem', position: i + 1, name: label };
            const url = itemListUrl(itemName);
            if (url) el.url = url;
            return el;
        }),
    }).replace(/</g, '\\u003c');
    return `\n    <script type="application/ld+json" id="itemlist-jsonld">${json}</script>`;
}

// 聯盟網 Ad Link：只在下列文章頁載入（2026-12-22 第一批，內文有連到 global.oliveyoung.com）。
// 讀者按下連結時，已開通品牌的網址會被換成聯盟網推廣連結；其他文章（含測試中的文章）不載入。
// 代碼與商品頁（item-detail / drugstore-detail 範本）相同。
const ADLINK_ARTICLE_IDS = new Set([
    'olive-young-sale-calendar-2026',
    'olive-young-sale-calendar-2027',
    'facial-cleanser-tightness-guide',
    'eyebrow-pencil-review-2026',
    'exchange-gift-counter-beauty-2026',
    'cosmetics-shelf-life-guide',
    'cream-lotion-texture-guide',
    'cleansing-balm-emulsify-guide',
    'highlighter-stick-review-2026',
]);
const ADLINK_SNIPPET = '\n    <script>var ConverlyCustomData = {channelId: null};</script>\n    <script async defer src="https://cdn.adotone.com/production/adlinks/f0b976f2907d62dd3d4c17be9ee1d75e53fe0a26c658eb72d4da0e83a2031687.js"></script>\n';

// 文章作者（2026-12-27 使用者指定）；介紹在編輯團隊頁。article.template.html 的 CSR 也有一份，要一起改。
const AUTHOR = { name: 'Maggie', url: 'editorial-team.html#maggie' };
// 揭露放在 #article-root 外面，瀏覽器重畫文章時才不會消失
const AFFILIATE_NOTE = `<p class="mb-4 text-xs text-gray-500 leading-relaxed">本頁部分連結是聯盟行銷連結，透過連結購買時，本站可能獲得佣金，不會增加你的購買價格，也不影響推薦。<a href="terms.html#affiliate" class="underline hover:text-[#f2a7b5]">詳細說明</a></p>\n\n        `;

// Olive Young 首購優惠橫幅（2026-12-28 改版）：原本用聯盟網優惠版位 iframe，但 Olive Young 只有 1 個優惠，
// 空格會被聯盟網自家廣告（Make Money Online / AFFILIATESONE）補上，所以改成自己排版的橫幅。
// 圖片用聯盟網後台 Olive Young「圖片素材」300x250（ID 214989）；連到 Olive Young Global 官網，
// 這兩篇已載入 Ad Link，讀者點擊時會換成推廣連結。GA4 由 script.js 兜底外連事件記錄（區塊 offer-slot）。
// 必須放在 #article-root 外面：script.js 會在瀏覽器重畫 #article-root 的內容，放在裡面會被洗掉。
const OFFER_SLOT_ARTICLE_IDS = new Set([
    'olive-young-sale-calendar-2026',
    'olive-young-sale-calendar-2027',
]);
const OFFER_SLOT_HTML = `<div id="offer-slot" class="mt-12">
            <a href="https://global.oliveyoung.com/" target="_blank" rel="sponsored noopener" data-aff-layout="card" data-aff-brand="Olive Young" class="group flex flex-col sm:flex-row items-center gap-5 sm:gap-8 rounded-2xl border border-[#d9ecc4] bg-[#f4faec] p-5 sm:p-6 no-underline hover:shadow-md transition-shadow">
                <img src="https://cdn.affiliates.one/production/dotone/image_creative/network/169/48597593-a720-4467-b3be-6b30f3549028.jpg" width="300" height="250" loading="lazy" alt="Olive Young Global 新會員首購 25% OFF 優惠券" class="w-full max-w-[300px] h-auto rounded-xl shrink-0">
                <div class="flex-1 text-center sm:text-left">
                    <span class="inline-block mb-2 rounded-full bg-white px-3 py-1 text-xs text-gray-500 border border-gray-200">合作優惠</span>
                    <p class="text-lg sm:text-xl font-bold text-gray-800 leading-snug">Olive Young Global 新會員首購優惠</p>
                    <ul class="mt-3 space-y-1 text-sm text-gray-600 leading-relaxed">
                        <li>・第一筆訂單 25% OFF 優惠券（最高折 US$30）</li>
                        <li>・單筆滿 US$89 送 Welcome Kit</li>
                    </ul>
                    <span class="mt-4 inline-block rounded-full bg-[#9bce5f] px-5 py-2 text-sm font-semibold text-white group-hover:bg-[#86b94c] transition-colors">前往 Olive Young Global →</span>
                    <p class="mt-3 text-xs text-gray-400">優惠內容以 Olive Young Global 官網公告為準</p>
                </div>
            </a>
        </div>

        `;

// 聯盟網版面測試（2026-12-30 使用者決定，測試期 2027-01-05～02-01）：全部放 Olive Young 首購優惠，只有版面不同。
// 四組流量相近（GSC 12/2～12/29 搜尋點擊合計約 32～35），排除測試（二）～（四）與 12/31 對照文章：
//   自製橫幅 card（OFFER_SLOT_HTML，文末）：olive-young-sale-calendar-2026、-2027（32）
//   排行榜 leaderboard 728x90（標題主圖下方、內文前）：facial-cleanser-tightness-guide、eyebrow-pencil-review-2026（34）
//   內容中 incontent（內文第 2 個 H2 前，1168x200 寬橫幅）：exchange-gift-counter-beauty-2026（35）
//   300x250 box（文末、延伸閱讀前，純圖片）：cosmetics-shelf-life-guide、cream-lotion-texture-guide、cleansing-balm-emulsify-guide、highlighter-stick-review-2026（32）
// 圖片用聯盟網後台 Olive Young「圖片素材」（300x250 ID 214989、1168x200 ID 213364），連到 Olive Young Global，
// 這些頁面都載入 Ad Link，點擊時換成推廣連結。點擊事件 aff_<版面>_click，merchant＝Olive Young（沿用 GA4 既有自訂維度）。
// 排行榜與內容中在 #article-root 裡面：script.js 重畫文章時會洗掉，所以由頁面上的小 script 等文章畫好再插入。
const OY_URL = 'https://global.oliveyoung.com/';
const OY_IMG_300 = 'https://cdn.affiliates.one/production/dotone/image_creative/network/169/48597593-a720-4467-b3be-6b30f3549028.jpg';
const OY_IMG_WIDE = 'https://cdn.affiliates.one/production/dotone/image_creative/network/169/aab0e4ab-ac7e-4047-986c-c48ee341788b.jpg';
const AFF_TEST_PAGES = {
    'facial-cleanser-tightness-guide': 'leaderboard',
    'eyebrow-pencil-review-2026': 'leaderboard',
    'exchange-gift-counter-beauty-2026': 'incontent',
    'cosmetics-shelf-life-guide': 'box',
    'cream-lotion-texture-guide': 'box',
    'cleansing-balm-emulsify-guide': 'box',
    'highlighter-stick-review-2026': 'box',
};
const AFF_EVENT = { card: 'aff_card_click', leaderboard: 'aff_leaderboard_click', incontent: 'aff_incontent_click', box: 'aff_box_click' };

function affSlotHtml(layout) {
    const a = `href="${OY_URL}" target="_blank" rel="sponsored noopener" data-aff-layout="${layout}" data-aff-brand="Olive Young"`;
    const label = '<span class="block mb-2 text-[11px] text-gray-400">合作優惠</span>';
    if (layout === 'leaderboard') {
        return `<div id="aff-slot" data-aff-slot="leaderboard" class="my-8 mx-auto max-w-[728px]">${label}<a ${a} class="flex items-center gap-3 sm:gap-4 h-[90px] px-3 sm:px-4 rounded-xl border border-[#d9ecc4] bg-[#f4faec] no-underline hover:shadow-md transition-shadow"><img src="${OY_IMG_300}" alt="Olive Young Global 新會員首購 25% OFF 優惠券" loading="lazy" class="w-[84px] h-[70px] object-cover rounded-md shrink-0"><span class="min-w-0 flex-1"><span class="block text-xs text-gray-400">Olive Young Global</span><span class="block text-sm sm:text-base font-bold text-gray-800 truncate">新會員首購 25% OFF<span class="hidden sm:inline">（最高折 US$30）</span></span><span class="block sm:hidden text-xs font-bold text-[#6aa531]">前往 Olive Young Global ›</span></span><span class="hidden sm:inline-block rounded-full bg-[#9bce5f] px-4 py-1.5 text-xs font-bold text-white whitespace-nowrap">前往 Olive Young Global</span></a></div>`;
    }
    if (layout === 'box') {
        return `<div id="aff-slot" data-aff-slot="box" class="mt-12 mx-auto w-[300px]">${label}<a ${a} class="block w-[300px] h-[250px] rounded-xl overflow-hidden hover:shadow-md transition-shadow"><img src="${OY_IMG_300}" width="300" height="250" alt="Olive Young Global 新會員首購 25% OFF 優惠券" loading="lazy" class="block w-[300px] h-[250px]"></a></div>\n\n        `;
    }
    return `<div id="aff-slot" data-aff-slot="incontent" class="my-10">${label}<a ${a} class="block rounded-2xl overflow-hidden border border-[#d9ecc4] bg-[#f4faec] no-underline hover:shadow-md transition-shadow"><img src="${OY_IMG_WIDE}" alt="Olive Young Global" loading="lazy" class="block w-full h-auto"><span class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3"><span class="flex-1 text-sm sm:text-base font-bold text-gray-800">Olive Young Global 新會員首購 25% OFF（最高折 US$30），單筆滿 US$89 送 Welcome Kit</span><span class="self-start sm:self-auto rounded-full bg-[#9bce5f] px-4 py-1.5 text-xs font-bold text-white whitespace-nowrap">前往 Olive Young Global</span></span></a></div>`;
}

// 專櫃品牌商品卡（一般版位，不屬於上面的版面測試；2026-12-30 使用者決定）：同樣 7 篇，內文最後放一排
// M.A.C／芭比波朗／雅詩蘭黛各 1 個與文章主題相關的商品。三個品牌沒有優惠活動、M.A.C 沒有圖片素材，
// 所以用站上專櫃商品頁的圖和名稱（取自 site-data.json，不放價格），連到品牌官網商品頁，Ad Link 點擊時換成推廣連結。
// 7 篇都放在同一個位置，不影響版面測試的比較。點擊事件 aff_brand_click，merchant＝品牌。
const BRAND_CARD_PAGES = {
    "facial-cleanser-tightness-guide": [
        {
            "brand": "M.A.C",
            "name": "超奇肌高保濕花瓣潔顏乳",
            "img": "assets/products/mac-18.png",
            "url": "https://www.maccosmetics.com.tw/product/13826/122831/hyper-real-fresh-canvas-cream-to-foam-cleanser"
        },
        {
            "brand": "Bobbi Brown",
            "name": "潔膚洗顏乳",
            "img": "assets/products/bobbibrown-16.png",
            "url": "https://www.bobbibrown.com.tw/product/14013/7748/skincare/cleansers-toners/lathering-tube-soap"
        },
        {
            "brand": "雅詩蘭黛",
            "name": "Advanced Night 特潤超導醒膚潔顏蜜",
            "img": "assets/products/esteelauder-14.jpg",
            "url": "https://www.esteelauder.com.tw/product/681/110714/product-catalog/skin-care/advanced-night?size=100ml"
        }
    ],
    "eyebrow-pencil-review-2026": [
        {
            "brand": "Bobbi Brown",
            "name": "超防水斜角眉筆",
            "img": "assets/products/bobbibrown-09.png",
            "url": "https://www.bobbibrown.com.tw/product/2327/116034/makeup/eyes/brows/long-wear-brow-pencil#/shade/Grey_Blonde_%28%E9%BB%91%E9%AB%AE%E9%81%A9%E7%94%A8"
        },
        {
            "brand": "M.A.C",
            "name": "時尚焦點小眼影",
            "img": "assets/products/mac-13.png",
            "url": "https://www.maccosmetics.com.tw/product/13840/363/eye-shadow"
        },
        {
            "brand": "雅詩蘭黛",
            "name": "Little Black Liner 粉持久極黑雙效眼線液筆",
            "img": "assets/products/esteelauder-09.jpg",
            "url": "https://www.esteelauder.com.tw/product/631/35578/product-catalog/makeup/little-black-liner/thick-thin-ultra-fine#/shade/Black"
        }
    ],
    "exchange-gift-counter-beauty-2026": [
        {
            "brand": "M.A.C",
            "name": "超水感持色水唇膏",
            "img": "assets/products/mac-14.png",
            "url": "https://www.maccosmetics.com.tw/product/13854/88565?shade=543_Posh_Pit_%E7%83%A4%E6%A0%97%E5%A5%B6%E8%8C%B6"
        },
        {
            "brand": "Bobbi Brown",
            "name": "晶鑽桂馥修護潤唇精華",
            "img": "assets/products/bobbibrown-15.png",
            "url": "https://www.bobbibrown.com.tw/product/2342/105136/makeup/lips/lip-colors/extra-plump-lip-serum"
        },
        {
            "brand": "雅詩蘭黛",
            "name": "Advanced Night Repair 特潤超導全方位修護露（小棕瓶）",
            "img": "assets/products/esteelauder-19.jpg",
            "url": "https://www.esteelauder.com.tw/product/681/77491/product-catalog/skin-care/advanced-night-repair"
        }
    ],
    "cosmetics-shelf-life-guide": [
        {
            "brand": "雅詩蘭黛",
            "name": "Advanced Night Repair 特潤超導全方位修護露（小棕瓶）",
            "img": "assets/products/esteelauder-19.jpg",
            "url": "https://www.esteelauder.com.tw/product/681/77491/product-catalog/skin-care/advanced-night-repair"
        },
        {
            "brand": "M.A.C",
            "name": "FIX+超持妝零暗沉定妝噴霧",
            "img": "assets/products/mac-09.png",
            "url": "https://www.maccosmetics.com.tw/product/31845/106956/makeup-setting-sprays/fix-stay-over/fix"
        },
        {
            "brand": "Bobbi Brown",
            "name": "維他命完美乳霜",
            "img": "assets/products/bobbibrown-21.png",
            "url": "https://www.bobbibrown.com.tw/product/14006/7485/skincare/vitamin-enriched-face-base"
        }
    ],
    "cream-lotion-texture-guide": [
        {
            "brand": "雅詩蘭黛",
            "name": "Revitalizing Supreme+ 年輕無敵膠原霜",
            "img": "assets/products/esteelauder-17.jpg",
            "url": "https://www.esteelauder.com.tw/product/681/127822/product-catalog/skin-care/revitalizing-supreme/night-power-bounce-creme"
        },
        {
            "brand": "Bobbi Brown",
            "name": "維他命完美乳霜",
            "img": "assets/products/bobbibrown-21.png",
            "url": "https://www.bobbibrown.com.tw/product/14006/7485/skincare/vitamin-enriched-face-base"
        },
        {
            "brand": "M.A.C",
            "name": "超奇肌修護花瓣精萃",
            "img": "assets/products/mac-24.png",
            "url": "https://www.maccosmetics.com.tw/product/13822/105333/mac-hyper-real-serumizer"
        }
    ],
    "cleansing-balm-emulsify-guide": [
        {
            "brand": "雅詩蘭黛",
            "name": "Advanced Night 特潤超導三效卸妝精萃膏",
            "img": "assets/products/esteelauder-15.jpg",
            "url": "https://www.esteelauder.com.tw/product/681/117065/product-catalog/skin-care/advanced-night?size=70ml"
        },
        {
            "brand": "Bobbi Brown",
            "name": "晶鑽桂馥潔膚霜",
            "img": "assets/products/bobbibrown-18.png",
            "url": "https://www.bobbibrown.com.tw/product/14006/93887/skincare/extra-cleansing-balm"
        },
        {
            "brand": "M.A.C",
            "name": "超奇肌清爽花瓣淨妝油",
            "img": "assets/products/mac-19.png",
            "url": "https://www.maccosmetics.com.tw/product/13826/108905/hyper-real-fresh-canvas-cleansing-oil"
        }
    ],
    "highlighter-stick-review-2026": [
        {
            "brand": "M.A.C",
            "name": "口袋雙色修容打亮盤（小金盒）",
            "img": "assets/products/mac-08.png",
            "url": "https://www.maccosmetics.com.tw/product/20158/96335/sculpt-glow-duo?shade=Double_Gleam_%E7%94%9F%E8%96%91%E9%AB%98%E5%85%89_%2F_Omega_%E6%9F%94%E4%BA%AE%E7%B1%B3%E8%A4%90%E8%89%B2"
        },
        {
            "brand": "Bobbi Brown",
            "name": "金緻美肌粉",
            "img": "assets/products/bobbibrown-08.png",
            "url": "https://www.bobbibrown.com.tw/product/23824/55765/makeup/face-cheek/cheek/highlighting-powder#/shade/%E5%A4%95%E9%99%BD_Sunset_Glow"
        },
        {
            "brand": "雅詩蘭黛",
            "name": "Pure Color Envy 絕對慾望持色柔焦腮紅",
            "img": "assets/products/esteelauder-05.jpg",
            "url": "https://www.esteelauder.com.tw/product/639/131375/product-catalog/makeup/face/blush-bronzer-highlighter/pure-color-envy#/shade/PEACH-PASSION-%E8%9C%9C%E6%A1%83%E7%86%B1%E6%88%80"
        }
    ]
};

function brandCardsHtml(items) {
    const btn = '<span class="inline-block rounded-full bg-[#e8738a] px-4 py-1.5 text-xs font-bold text-white whitespace-nowrap">到品牌官網看看</span>';
    const cards = items.map((it) => `<a href="${escapeHtml(it.url)}" target="_blank" rel="sponsored noopener" data-aff-layout="brands" data-aff-brand="${escapeHtml(it.brand)}" class="flex flex-row sm:flex-col items-center gap-3 sm:gap-0 rounded-2xl bg-white border border-gray-100 p-3 sm:p-4 text-left sm:text-center no-underline hover:shadow-md transition-shadow"><img src="${escapeHtml(it.img)}" alt="${escapeHtml(it.brand)} ${escapeHtml(it.name)}" loading="lazy" class="w-16 h-16 sm:w-28 sm:h-28 object-contain shrink-0"><span class="min-w-0 flex-1 sm:flex-none"><span class="sm:mt-2 block text-xs text-gray-400">${escapeHtml(it.brand)}</span><span class="block text-sm font-bold text-gray-800 leading-snug line-clamp-2">${escapeHtml(it.name)}</span><span class="block sm:hidden text-xs font-bold text-[#e8738a]">到品牌官網看看 ›</span><span class="mt-2 hidden sm:inline-block">${btn}</span></span></a>`).join('');
    return `<div id="aff-brands" class="mt-10 rounded-2xl bg-[#fff7f9] border border-[#f2a7b5]/30 p-4 sm:p-5"><span class="block mb-2 text-[11px] text-gray-400">品牌推薦</span><p class="text-base font-black text-[#2d2d2d] mb-3">專櫃人氣單品</p><div class="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4">${cards}</div></div>`;
}

// 插入（排行榜／內容中／專櫃品牌商品卡）＋點擊事件。
const AFF_RUNTIME = `<script>
(function () {
    var tpl = document.getElementById('aff-slot-tpl');
    var btpl = document.getElementById('aff-brand-tpl');
    function place() {
        var body = document.querySelector('#article-root .article-body');
        if (!body) return;
        if (btpl && !document.getElementById('aff-brands')) {
            body.appendChild(btpl.content.firstElementChild.cloneNode(true));
        }
        if (tpl && !document.getElementById('aff-slot')) {
            var el = tpl.content.firstElementChild.cloneNode(true);
            if (el.dataset.affSlot === 'leaderboard') {
                body.parentNode.insertBefore(el, body);
            } else {
                var hs = body.querySelectorAll('h2');
                var target = hs[1] || hs[0];
                if (target) target.parentNode.insertBefore(el, target); else body.appendChild(el);
            }
        }
    }
    var root = document.getElementById('article-root');
    if ((tpl || btpl) && root && window.MutationObserver) new MutationObserver(place).observe(root, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', place);
    place();
    var EV = {"card": "aff_card_click", "leaderboard": "aff_leaderboard_click", "incontent": "aff_incontent_click", "box": "aff_box_click", "brands": "aff_brand_click"};
    document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[data-aff-layout]');
        if (!a || typeof gtag !== 'function') return;
        gtag('event', EV[a.dataset.affLayout], { merchant: a.dataset.affBrand, page: location.search || location.pathname });
    }, true);
})();
</script>
`;

function renderArticleHtml(template, article) {
    if (ADLINK_ARTICLE_IDS.has(article.id)) {
        template = template.replace('<div id="article-root">', (m) => AFFILIATE_NOTE + m);
        template = template.replace('</body>', () => `${ADLINK_SNIPPET}</body>`);
    }
    if (OFFER_SLOT_ARTICLE_IDS.has(article.id)) {
        template = template.replace('<section id="more-section"', () => `${OFFER_SLOT_HTML}<section id="more-section"`);
    }
    const affLayout = AFF_TEST_PAGES[article.id];
    if (affLayout) {
        const slot = affSlotHtml(affLayout);
        if (affLayout === 'box') {
            template = template.replace('<section id="more-section"', () => `${slot}<section id="more-section"`);
        } else {
            template = template.replace('</body>', () => `<template id="aff-slot-tpl">${slot}</template>\n</body>`);
        }
    }
    const brandItems = BRAND_CARD_PAGES[article.id];
    if (brandItems) {
        template = template.replace('</body>', () => `<template id="aff-brand-tpl">${brandCardsHtml(brandItems)}</template>\n</body>`);
    }
    if (affLayout || brandItems || OFFER_SLOT_ARTICLE_IDS.has(article.id)) {
        template = template.replace('</body>', () => `${AFF_RUNTIME}</body>`);
    }
    const title = `${article.title} | Glow Makeup`;
    const desc = article.excerpt || '';
    const image = article.image ? `https://www.theglowmakeup.org/${article.image}` : '';
    const canonical = `https://www.theglowmakeup.org/article.html?id=${encodeURIComponent(article.id)}`;
    const dateDisplay = (article.date || '').replace(/-/g, '.');

    const schema = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: article.title,
        description: desc,
        image: image || undefined,
        datePublished: article.date || undefined,
        author: { '@type': 'Person', name: AUTHOR.name, url: `https://www.theglowmakeup.org/${AUTHOR.url}` },
        publisher: { '@type': 'Organization', name: 'Glow Makeup' },
        mainEntityOfPage: canonical,
    });

    // 麵包屑：跟 article.template.html 裡 CSR 那段是同一套邏輯（活動類走「活動快訊」，
    // 其他走「保養專欄 > 分類」）。原本只有 CSR 補，原始 HTML 裡這個標籤是空的（無效 JSON）。
    const SITE = 'https://www.theglowmakeup.org';
    const crumbs = [['首頁', `${SITE}/`]];
    if (article.category === '活動') {
        crumbs.push(['活動快訊', `${SITE}/skincare-blog.html?category=${encodeURIComponent('活動')}`]);
    } else {
        crumbs.push(['保養專欄', `${SITE}/skincare-blog.html`]);
        if (article.category) {
            crumbs.push([article.category, `${SITE}/skincare-blog.html?category=${encodeURIComponent(article.category)}`]);
        }
    }
    crumbs.push([article.title, canonical]);
    const breadcrumbSchema = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c[0], item: c[1] })),
    });

    // 跟 script.js 裡 CSR 產生的 article-root innerHTML 保持完全同一份樣板，
    // 避免 SSR 版跟之後 client-side 重新渲染的畫面對不上而閃爍/跳動
    const articleBodyHtml = `
                <article class="bg-white rounded-[32px] p-8 md:p-12 shadow-sm border border-[#f2a7b5]/10">
                    <span class="bg-[#f2a7b5] text-white px-4 py-1 rounded-full text-xs font-bold tracking-widest">${article.tag ? '#' + escapeHtml(article.tag) : '保養專欄'}</span>
                    <h1 class="text-2xl md:text-4xl font-black text-[#2d2d2d] leading-tight mt-4 mb-2">${escapeHtml(article.title)}</h1>
                    <p class="text-sm text-gray-400 font-bold mb-8">${dateDisplay}<span class="mx-2">・</span>作者：<a href="${AUTHOR.url}" rel="author" class="text-[#c4677a] hover:underline">${AUTHOR.name}</a></p>
                    <img src="${article.image}" alt="${escapeHtml(article.title)}" class="w-full rounded-3xl mb-8 object-cover max-h-[420px]">
                    <div class="article-body">${article.content}</div>
                </article>`;

    return template
        // title / description / og:title / og:description 一律用「id 或標籤＋任意舊內容」的正規式替換，
        // 不比對舊文字本身。2026-11-19 欄位改名（保養專欄→美妝文章專欄）時，原本逐字比對舊字串的寫法
        // 全部對不上，78 篇文章頁的原始 HTML 退回共用預設標題與描述（靜默失敗，沒有任何錯誤）。
        // 用函式當替換值，避免標題/描述裡的 $ 被當成特殊字元。
        .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`)
        .replace(/(id="meta-description" content=")[^"]*(">)/, (m, a, b) => `${a}${escapeHtml(desc)}${b}`)
        .replace(/(id="og-title" content=")[^"]*(">)/, (m, a, b) => `${a}${escapeHtml(title)}${b}`)
        .replace(/(id="og-description" content=")[^"]*(">)/, (m, a, b) => `${a}${escapeHtml(desc)}${b}`)
        .replace(
            'id="og-image" content="">',
            `id="og-image" content="${escapeHtml(image)}">`
        )
        .replace(
            'id="canonical-link" href="https://www.theglowmakeup.org/skincare-blog.html">',
            `id="canonical-link" href="${canonical}">`
        )
        // og:url 原本漏掉了，58 篇文章頁送出去的都是首頁網址，社群平台會把每一篇的分享
        // 與互動數全部歸到首頁同一個 URL 物件（2026-10-07 由文章端 session 回報）。
        // canonical 本來就有換，這裡補上同一組替換。
        .replace(
            'id="og-url" content="https://www.theglowmakeup.org/">',
            `id="og-url" content="${canonical}">`
        )
        .replace(
            '<script type="application/ld+json" id="schema-jsonld"></script>',
            `<script type="application/ld+json" id="schema-jsonld">${schema}</script>`
        )
        .replace(
            '<script type="application/ld+json" id="breadcrumb-jsonld"></script>',
            () => `<script type="application/ld+json" id="breadcrumb-jsonld">${breadcrumbSchema}</script>${buildItemListSchema(article, canonical)}`
        )
        .replace(
            '<div class="text-gray-400 text-sm">載入中...</div>',
            articleBodyHtml
        );
}

module.exports = async (req, res) => {
    try {
        const template = readTemplate();
        const id = typeof req.query.id === 'string' ? req.query.id : '';
        const articles = readArticles();
        const article = articles.find((a) => a.id === id);

        res.setHeader('Content-Type', 'text/html; charset=utf-8');

        if (!article) {
            // 沒有對應文章：回 404（讓 Google 正確判斷這不是一個真實頁面，避免軟 404
            // 被當成「已檢索但未建立索引」的雜訊），內容仍照舊由 client JS 補上「找不到這篇文章」
            res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=600');
            res.status(404).send(template);
            return;
        }

        res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
        res.status(200).send(renderArticleHtml(template, article));
    } catch (err) {
        // 任何非預期錯誤都退回原始範本，讓頁面至少能跑（跟修這支 function 之前的行為一致），
        // 不要讓 500 錯誤頁面比「CSR 補內容」更差
        try {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.status(200).send(readTemplate());
        } catch (fallbackErr) {
            res.status(500).send('Internal Server Error');
        }
    }
};
