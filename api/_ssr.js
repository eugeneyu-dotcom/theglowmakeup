// 伺服器端渲染共用模組（檔名底線開頭，Vercel 不會把它當成一支 function）
//
// 為什麼需要（2026-12-26 AdSense「低價值內容」改善）：商品頁與分類頁的評分、成分、商品清單原本
// 都是瀏覽器載入 JSON 後才畫，原始 HTML 只看得到「載入中...」和空區塊。
//
// 做法跟 prerender_lists.js 一樣：不另外重寫一份 HTML 產生邏輯，而是拿 script.js 和範本頁尾
// 那段 <script>「原封不動」在假的 DOM 上跑一次，再把每個 id 的結果（內容、class、屬性）寫回範本。
// 瀏覽器載入後同一段程式會照常再跑一次，畫出一樣的內容（篩選、排序等互動不受影響），
// 所以改版面只要改範本，這裡不用同步。
//
// 限制：假 DOM 只支援用 getElementById 取元素。範本裡「初次渲染」會走到的程式若改用
// querySelector／createElement，伺服器端那一塊會是空的，要在這裡補。
// 出錯時丟例外，由呼叫端退回沒有渲染內容的版本（交給瀏覽器畫）。

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const VOID_TAGS = new Set(['img', 'meta', 'link', 'input', 'br', 'hr']);

const escapeText = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const escapeAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function openTagRe(id) {
    return new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\sid="${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i');
}

class FakeElement {
    constructor(id, openTag) {
        this.id = id;
        this.html = null;        // null = 沒被改過，維持範本原樣
        this.attrs = {};
        this.removed = false;
        this.style = {};
        this.dataset = {};
        this.children = [];
        const cls = /\sclass="([^"]*)"/.exec(openTag || '');
        const set = new Set(cls ? cls[1].split(/\s+/).filter(Boolean) : []);
        const touch = () => { this.attrs.class = [...set].join(' '); };
        this.classList = {
            add: (...c) => { c.forEach((x) => set.add(x)); touch(); },
            remove: (...c) => { c.forEach((x) => set.delete(x)); touch(); },
            toggle: (c, force) => {
                const on = force === undefined ? !set.has(c) : Boolean(force);
                if (on) set.add(c); else set.delete(c);
                touch();
                return on;
            },
            contains: (c) => set.has(c),
        };
    }
    get innerHTML() { return this.html || ''; }
    set innerHTML(v) { this.html = String(v); }
    get textContent() { return this.text || ''; }
    set textContent(v) { this.text = String(v); this.html = escapeText(v); }
    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }
    get src() { return this.attrs.src || ''; }
    set src(v) { this.attrs.src = v; }
    get href() { return this.attrs.href || ''; }
    set href(v) { this.attrs.href = v; }
    get alt() { return this.attrs.alt || ''; }
    set alt(v) { this.attrs.alt = v; }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
    removeAttribute(k) { this.attrs[k] = null; }
    remove() { this.removed = true; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    addEventListener() {}
    removeEventListener() {}
    scrollIntoView() {}
}

// 找到 openIndex 起頭的標籤對應的結尾標籤位置
function closeIndex(html, tag, from) {
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    re.lastIndex = from;
    let depth = 1;
    for (let m = re.exec(html); m; m = re.exec(html)) {
        depth += m[1] ? -1 : 1;
        if (depth === 0) return m.index;
    }
    throw new Error(`SSR：<${tag}> 找不到結尾標籤`);
}

function applyElement(html, el) {
    const m = openTagRe(el.id).exec(html);
    if (!m) return html;
    const tag = m[1].toLowerCase();
    const start = m.index;
    let open = m[0];
    const innerStart = start + open.length;
    const end = VOID_TAGS.has(tag) ? innerStart : closeIndex(html, tag, innerStart);
    if (el.removed) {
        const after = VOID_TAGS.has(tag) ? end : html.indexOf('>', end) + 1;
        return html.slice(0, start) + html.slice(after);
    }
    for (const [name, value] of Object.entries(el.attrs)) {
        const re = new RegExp(`\\s${name}="[^"]*"`);
        const next = value === null ? '' : ` ${name}="${escapeAttr(value)}"`;
        if (re.test(open)) open = open.replace(re, () => next);
        else if (next) open = open.replace(/\s*\/?>$/, (t) => next + t);
    }
    let inner = html.slice(innerStart, end);
    if (el.html !== null && !VOID_TAGS.has(tag)) {
        inner = tag === 'script' ? el.textContent.replace(/</g, '\\u003c') : el.html;
    }
    return html.slice(0, start) + open + inner + html.slice(end);
}

const scriptCache = new Map();
function compiled(key, source) {
    const hit = scriptCache.get(key);
    if (hit) return hit;
    const s = new vm.Script(source, { filename: key });
    scriptCache.set(key, s);
    return s;
}

// html：範本（head 可先由呼叫端改好）；page：範本檔名；search：網址參數字串，
// 呼叫端必須自己組（不要把使用者送來的 query 原樣傳進來）
// pruneHidden：渲染後仍帶 hidden 的這些 id 直接從 HTML 拿掉（沒連結的按鈕、沒資料的標題）。
// 列進來的 id，範本程式取用時必須能接受 null。
async function renderPage(html, page, search, pruneHidden = []) {
    const root = process.cwd();
    const scriptAt = html.indexOf('<script src="script.js');
    const inlineStart = html.indexOf('<script>', scriptAt);
    const inlineEnd = html.indexOf('</script>', inlineStart);
    if (scriptAt < 0 || inlineStart < 0 || inlineEnd < 0) throw new Error(`SSR：${page} 找不到頁尾程式`);
    const inline = html.slice(inlineStart + '<script>'.length, inlineEnd);
    let body = html.slice(0, scriptAt);
    const rest = html.slice(scriptAt);

    const elements = new Map();
    const getElementById = (id) => {
        if (!elements.has(id)) {
            const m = openTagRe(id).exec(body);
            elements.set(id, m ? new FakeElement(id, m[0]) : null);
        }
        return elements.get(id);
    };
    const ready = [];
    const noop = () => {};
    const errors = [];
    const storage = { getItem: () => null, setItem: noop, removeItem: noop };
    const ctx = {
        console: { log: noop, info: noop, warn: noop, error: (...a) => errors.push(a.map((x) => (x && x.stack) || x).join(' ')) },
        document: {
            title: '',
            getElementById,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => new FakeElement('', ''),
            addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') ready.push(fn); },
            body: new FakeElement('', ''),
        },
        location: { search, hash: '', pathname: '/', href: `https://www.theglowmakeup.org/${search}`, hostname: 'www.theglowmakeup.org', replace: noop },
        history: { replaceState: noop, pushState: noop, length: 1 },
        navigator: { userAgent: 'ssr' },
        localStorage: storage,
        sessionStorage: storage,
        matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }),
        addEventListener: noop, removeEventListener: noop,
        setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, requestAnimationFrame: noop,
        fetch: async (url) => {
            const text = fs.readFileSync(path.join(root, path.basename(String(url).split('?')[0])), 'utf-8');
            return { ok: true, status: 200, json: async () => JSON.parse(text) };
        },
        URL, URLSearchParams,
        gtag: noop,
    };
    ctx.window = ctx;
    ctx.self = ctx;
    vm.createContext(ctx);
    compiled('script.js', fs.readFileSync(path.join(root, 'script.js'), 'utf-8')).runInContext(ctx);
    ready.length = 0;            // script.js 自己的初始化（選單、搜尋列）留給瀏覽器
    compiled(page, inline).runInContext(ctx);
    for (const fn of ready) await fn();
    if (errors.length) throw new Error(`SSR：${errors[0]}`);

    for (const id of pruneHidden) {
        const el = getElementById(id);
        if (el && el.classList.contains('hidden')) el.removed = true;
    }
    for (const el of elements.values()) if (el) body = applyElement(body, el);
    return body + rest;
}

module.exports = { renderPage };
