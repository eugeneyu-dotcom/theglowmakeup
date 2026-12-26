#!/usr/bin/env node
// 列表頁預先輸出（2026-12-08，AdSense「缺乏價值的內容」改善）
//
// 問題：美妝文章專欄、最新情報、專櫃美妝、精選評比、底妝評比、開架美妝這幾頁的內容全是
// script.js 在瀏覽器裡抓 JSON 後才畫出來，原始 HTML 只有「載入中...」，爬蟲與 AdSense 審核
// 看到的是幾乎空白的頁面。
//
// 做法：直接拿 script.js 裡「同一支」render 函式，在 Node 裡用假的 DOM 跑一次，把畫出來的
// HTML 寫進各頁 <!--prerender:ID--> … <!--/prerender:ID--> 標記之間。瀏覽器載入後 script.js
// 照常重畫（篩選、展開等互動不受影響），因為是同一支函式，畫面不會跳。
//
// 什麼時候要跑：articles.json、scores-data.json、site-data.json、drugstore-products.json、
// drugstore-score-summary.json、new-products.json 有更新後。generate_sitemap.py 跑完會自動呼叫這支。
//   node prerender_lists.js          → 更新各頁
//   node prerender_lists.js --check  → 只檢查，有過期的頁面就 exit 1
//
// 會隨日期變動的區塊：
//   - 最新情報「網友怎麼說」每天輪替 6 款。這裡固定用 VOICES_DAY 那天的選法，內容才不會每天過期；
//     瀏覽器載入後會換成當天的 6 款。
//   - 首頁「Olive Young 新品」只列近 3 個月登錄的商品，跨月後 --check 可能回報過期，重跑即可。
// hideWhenEmpty：容器沒有內容時，把外層區塊加上 hidden（有內容就拿掉），不留空標題或空按鈕。

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const VOICES_DAY = 20815;

// 每頁要建立哪些容器、呼叫哪些 render 函式、把哪些容器的結果寫回 HTML
const PAGES = [
    {
        // 首頁：輪播、跑馬燈、新品快報、熱門榜單、最新文章；2026-12-27 起殘酷擂台預設的那一組也寫進 HTML。
        file: 'index.html',
        ids: ['mainSlider', 'sliderDots', 'marquee-content',
              'new-products-row', 'new-products-grid', 'new-products-count', 'new-products-toggle-btn',
              'new-products-drug-row', 'new-products-drug-grid', 'new-products-drug-count', 'new-products-drug-toggle-btn',
              'latest-articles-grid', 'ranking-tabs', 'rankings-grid',
              'battle-tabs', 'battle-title', 'battle-item-left', 'battle-item-right',
              'sentiment-left', 'sentiment-right', 'battle-radar-container'],
        run: 'Promise.all([initSlider(), renderMarquee(), renderNewProducts(), renderLatestArticlesSection(), initRankings(), initBattle()])',
        inject: ['mainSlider', 'sliderDots', 'marquee-content',
                 'new-products-grid', 'new-products-count', 'new-products-toggle-btn',
                 'new-products-drug-grid', 'new-products-drug-count', 'new-products-drug-toggle-btn',
                 'latest-articles-grid', 'ranking-tabs', 'rankings-grid',
                 'battle-tabs', 'battle-title', 'battle-item-left', 'battle-item-right',
                 'sentiment-left', 'sentiment-right', 'battle-radar-container'],
        hideWhenEmpty: {
            'new-products-toggle-btn': 'new-products-toggle-wrap',
            'new-products-drug-grid': 'new-products-drug-row',
            'new-products-drug-toggle-btn': 'new-products-drug-toggle-wrap',
        },
        optional: ['new-products-drug-count'],
    },
    {
        file: 'skincare-blog.html',
        ids: ['skincare-article-list', 'category-tabs', 'tag-filters', 'blog-page-heading'],
        run: 'renderSkincareArticles()',
        inject: ['category-tabs', 'tag-filters', 'skincare-article-list'],
    },
    {
        file: 'news.html',
        ids: ['weekly-news', 'news-new-products-section', 'news-new-products', 'news-voices-section', 'news-voices'],
        run: `Promise.all([renderWeeklyNews(), renderNewsNewProducts(), renderNewsVoices(${VOICES_DAY})])`,
        inject: ['weekly-news', 'news-new-products', 'news-voices'],
        hideWhenEmpty: { 'news-new-products': 'news-new-products-section', 'news-voices': 'news-voices-section' },
    },
    {
        file: 'board-landing.html',
        ids: ['board-spotlight-grid', 'board-brand-filters'],
        run: "renderSpotlightCards('board-spotlight-grid', 'board')",
        inject: ['board-brand-filters', 'board-spotlight-grid'],
    },
    {
        file: 'review-landing.html',
        ids: ['review-spotlight-grid'],
        run: "renderSpotlightCards('review-spotlight-grid', 'review')",
        inject: ['review-spotlight-grid'],
    },
    {
        file: 'review-base.html',
        ids: ['subcat-top5-grid'],
        run: "renderSubcatTop5('subcat-top5-grid', '粉底液')",
        inject: ['subcat-top5-grid'],
    },
    {
        file: 'drugstore-beauty.html',
        ids: ['drugstore-filters', 'drugstore-list'],
        run: 'renderDrugstore()',
        inject: ['drugstore-filters', 'drugstore-list'],
    },
];

// 美妝文章專欄的列表項目在 script.js 是 <div onclick="location.href=...">，爬蟲跟不到連結；
// 預先輸出的版本改成真正的 <a href>（同樣的 class，外觀相同）。
function linkifyArticleList(html) {
    return html.replace(
        /<div class="article-list-item cursor-pointer" onclick="location\.href='([^']*)'">([\s\S]*?)<\/div>\s*<\/div>/g,
        (m, href, inner) => `<a href="${href}" class="article-list-item cursor-pointer">${inner}</div>\n        </a>`
    );
}
// 首頁最新文章的標題在 script.js 是 <h3 onclick>，預先輸出版改成標題內含 <a href>，讓爬蟲跟得到文章連結。
function linkifyLatestTitles(html) {
    return html.replace(
        /<h3 class="([^"]*)" onclick="location\.href='([^']*)'">([\s\S]*?)<\/h3>/g,
        (m, cls, href, title) => `<h3 class="${cls}"><a href="${href}">${title}</a></h3>`
    );
}
const TRANSFORMS = { 'skincare-article-list': linkifyArticleList, 'latest-articles-grid': linkifyLatestTitles };

class FakeElement {
    constructor(id) {
        this.id = id;
        this.innerHTML = '';
        this.className = '';
        this.style = {};
        this.dataset = {};
        this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
        this.children = [];
        this._parent = null;
    }
    get textContent() { return this._text || ''; }
    set textContent(v) {
        this._text = String(v);
        this.innerHTML = this._text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    }
    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }
    remove() {}
    // 首頁新品快報的 fillNewProductsRow() 會讀 toggleBtn.parentElement
    get parentElement() { return this._parent || (this._parent = new FakeElement('')); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    addEventListener() {}
    removeEventListener() {}
    setAttribute() {}
    scrollIntoView() {}
}

function makeContext(ids) {
    const elements = Object.fromEntries(ids.map(id => [id, new FakeElement(id)]));
    const noop = () => {};
    const document = {
        title: '',
        getElementById: id => elements[id] || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: noop,
        createElement: () => new FakeElement(''),
        body: new FakeElement('body'),
    };
    const fetchLocal = async (url) => {
        const file = path.join(ROOT, String(url).split('?')[0].replace(/^\//, ''));
        if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => { throw new Error('404 ' + url); } };
        const text = fs.readFileSync(file, 'utf8');
        return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
    };
    const ctx = {
        console: { log: noop, info: noop, warn: noop, error: (...a) => process.stderr.write('[script.js] ' + a.join(' ') + '\n') },
        document,
        location: { search: '', hash: '', pathname: '/', href: 'https://www.theglowmakeup.org/', hostname: 'www.theglowmakeup.org' },
        history: { replaceState: noop, pushState: noop },
        navigator: { userAgent: 'prerender' },
        localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
        sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
        matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }),
        addEventListener: noop,
        removeEventListener: noop,
        setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop,
        requestAnimationFrame: noop,
        fetch: fetchLocal,
        URL, URLSearchParams, encodeURIComponent, decodeURIComponent,
        gtag: noop,
    };
    ctx.window = ctx;
    ctx.self = ctx;
    return { ctx: vm.createContext(ctx), elements };
}

// 依有沒有內容，切換外層區塊開頭標籤的 hidden
function setHidden(html, id, hidden) {
    const re = new RegExp(`(<[a-z0-9]+\\b[^>]*\\bid="${escapeRe(id)}"[^>]*\\bclass=")([^"]*)(")`);
    if (!re.test(html)) throw new Error(`找不到 #${id}（id 要寫在 class 前面）`);
    return html.replace(re, (m, a, cls, b) => {
        const list = cls.split(/\s+/).filter(c => c && c !== 'hidden');
        return a + (hidden ? ['hidden', ...list] : list).join(' ') + b;
    });
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function renderPage(page, scriptSrc) {
    const { ctx, elements } = makeContext(page.ids);
    vm.runInContext(scriptSrc, ctx, { filename: 'script.js' });
    await vm.runInContext(page.run, ctx);
    const out = {};
    for (const id of page.inject) {
        let html = elements[id].innerHTML.trim();
        if (TRANSFORMS[id]) html = TRANSFORMS[id](html);
        const mayBeEmpty = (page.hideWhenEmpty && page.hideWhenEmpty[id]) || (page.optional || []).includes(id);
        if (!html && !mayBeEmpty) throw new Error(`${page.file}: #${id} 沒有畫出任何內容`);
        out[id] = html;
    }
    return out;
}

async function main() {
    const check = process.argv.includes('--check');
    const scriptSrc = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
    const stale = [];

    for (const page of PAGES) {
        const file = path.join(ROOT, page.file);
        const original = fs.readFileSync(file, 'utf8');
        const rendered = await renderPage(page, scriptSrc);
        let html = original;
        for (const [id, inner] of Object.entries(rendered)) {
            const re = new RegExp(`(<!--prerender:${escapeRe(id)}-->)[\\s\\S]*?(<!--/prerender:${escapeRe(id)}-->)`);
            if (!re.test(html)) throw new Error(`${page.file}: 找不到 <!--prerender:${id}--> 標記`);
            html = html.replace(re, (m, a, b) => `${a}\n${inner}\n${b}`);
        }
        for (const [id, wrapId] of Object.entries(page.hideWhenEmpty || {})) html = setHidden(html, wrapId, !rendered[id]);
        if (html !== original) {
            stale.push(page.file);
            if (!check) fs.writeFileSync(file, html);
        }
    }

    if (check) {
        if (stale.length) {
            console.error('預先輸出內容已過期，請執行 node prerender_lists.js：' + stale.join(', '));
            process.exit(1);
        }
        console.log('列表頁預先輸出內容都是最新的');
    } else {
        console.log(stale.length ? '已更新：' + stale.join(', ') : '列表頁預先輸出內容都是最新的，沒有變更');
    }
}

main().catch(err => { console.error(err.stack || err); process.exit(1); });
