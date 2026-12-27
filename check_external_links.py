#!/usr/bin/env python3
"""檢查外部連結，只讀不改。在專案根目錄執行：python3 check_external_links.py"""
import html, json, re, subprocess
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote, urlsplit

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0 Safari/537.36"
SKIP = ("theglowmakeup.org", "s.momoshop.com.tw", "schema.org", "line.me", "facebook.com", "threads.net")  # momo 短網址是分潤連結，不要用程式點
found = {}

def add(url, where):
    host = urlsplit(url).hostname or ""
    if url.startswith("http") and not any(host == s or host.endswith("." + s) for s in SKIP):
        found.setdefault(url, []).append(where)

for sub, d in json.load(open("site-data.json", encoding="utf-8"))["subcategoryDetails"].items():
    for it in d.get("items", []):
        for key in ("url", "url2"):
            add((it.get(key) or "").strip(), f"商品 {sub}/{it['brand']} {it['name']}")
def walk(o, name):
    if isinstance(o, dict):
        name = o.get("id") or o.get("name") or name
        for v in o.values(): walk(v, name)
    elif isinstance(o, list):
        for v in o: walk(v, name)
    elif isinstance(o, str):
        if o.startswith("http"): add(o, f"新品 {name}")
        for h in re.findall(r'href="(https?://[^"]+)"', o): add(html.unescape(h), f"文章 {name}")
for f in ("new-products.json", "articles.json"):
    walk(json.load(open(f, encoding="utf-8")), f)

for key, it in json.load(open("ingredients-data.json", encoding="utf-8"))["items"].items():
    add((it.get("source_url") or "").strip(), f"成分來源 {key}")
for p in json.load(open("drugstore-products.json", encoding="utf-8"))["products"]:
    for key in ("official_url", "source_url"):
        add((p.get(key) or "").strip(), f"開架／Olive Young {p['brand']} {p['name']}")

def check(url):
    safe = quote(url.split("#")[0], safe="%/:?=&,;+!*'()@~$-._")
    r = subprocess.run(["curl", "-sSL", "-A", UA, "-m", "30", "-o", "/dev/null", "-w", "%{http_code} %{url_effective}", safe],
                       capture_output=True, text=True)
    code, _, final = r.stdout.partition(" ")
    note = []
    if code in ("404", "410"): note.append("壞掉")
    elif code != "200": note.append("要用瀏覽器確認")
    if urlsplit(url).path.rstrip("/") not in ("", "/zh_tw", "/tw") and urlsplit(final).path.rstrip("/") in ("", "/zh_tw", "/tw"): note.append("被轉到首頁")
    elif final.rstrip("/") != safe.rstrip("/"): note.append("有轉址")
    if urlsplit(final).path.rstrip("/").endswith("/password"): note.append("網店關閉（轉到密碼頁）")
    if re.search(r"\.htmll", url): note.append("網址多一個 l")
    if re.search(r"#[^/]*\.html", url): note.append("# 要寫成 %23")
    return url, code, final, "、".join(note)

if __name__ == "__main__":
    with ThreadPoolExecutor(12) as ex:
        rows = list(ex.map(check, found))
    for url, code, final, note in sorted(rows, key=lambda r: (r[3] == "", r[1])):
        if note: print(f"[{code}] {note}\n  位置：{'；'.join(found[url])}\n  網址：{url}\n  最後：{final}")
    print(f"\n共 {len(rows)} 個網址，{sum(1 for r in rows if r[3])} 個要看")
