"""
產生前端用的 scores-data.json：
- 每個「有綜合評分」的品項 → 真實 AI_Scores 分數（綜合分 + 各指標分 + 各指標被提到的次數）
- 保留人工／agent 寫的 reviewSummary（網友評價匯總）
⚠️ 這兩份 JSON 是公開網址，2026-12-26 起不再輸出網友貼文原文（AdSense「低價值內容」改善）。
  原始貼文只留在 routed_reviews.json 等不部署的檔案裡算分用，不要再加回 testimonial 欄位。
用法：/usr/bin/python3 build_scores_data.py
"""
import csv, io, json, os, re

try:
    import opencc
    _S2T = opencc.OpenCC("s2twp")  # 簡體轉繁體（台灣慣用詞＋用字，例如「唇」不轉成「脣」）
except ImportError:
    _S2T = None
    print("⚠️ 找不到 opencc，小紅書評論將不會簡轉繁（pip install opencc-python-reimplemented）")

BASE = os.path.dirname(os.path.abspath(__file__))
AI = os.path.join(BASE, "csv", "AI_Scores.csv")
ITEMS = os.path.join(BASE, "csv", "Items.csv")
ROUTED = os.path.join(BASE, "routed_reviews.json")
OUT = os.path.join(BASE, "scores-data.json")
# 開架／Olive Young 通路（Items.csv 的 Channel 欄非空）的評分與心得另存一份，專櫃的 scores-data.json 完全不收，
# 避免混進專櫃榜單、擂台、精選評比。結構與 scores-data.json 相同，另帶 channel 欄；
# DS_MAP 是商品頁 slug → 「品牌||品項」的對應表。
DS_OUT = os.path.join(BASE, "drugstore-scores.json")
DS_MAP = os.path.join(BASE, "drugstore-score-map.json")
# 開架列表頁只需要「slug → 綜合分」，另存一份很小的摘要檔，避免列表頁去載入帶心得全文的 drugstore-scores.json。
DS_SUM = os.path.join(BASE, "drugstore-score-summary.json")
# score_reviews.py --compute 累積下來的「評論層級 LLM 標記」（以評論 url 為鍵）。
# Threads/Google 的評論沒有 item_id（只有小紅書會經過路由），過去因此完全進不了
# 心得卡片候選池；但它們的 search_keyword 就是爬蟲當初鎖定的品項，可以精準回推。
# 回推只解決「是哪個商品」，不解決「這則真的在講這個商品嗎」——實測 27,051 則
# Threads 裡有大量代購貼文、蝦皮導購、品牌行銷稿，以及講到別家商品只把本商品當
# 對照組的貼文。因此一律要求該則評論在這份標記檔裡被判為 product_match=match
# 且非業配，才准進候選池。沒有標記的一律不收（寧缺勿濫）。
ANNOTATIONS = os.path.join(BASE, "llm_io", "review_annotations.json")

# 小紅書自家表情貼圖標籤，例如 [生气R] [哭惹R] [doge]（結尾是 R/H 的方括號標籤才視為表情，
# 避免誤刪像 [品牌]、[商品] 這種作者自己寫的真實內容）
_BRACKET_EMOJI_RE = re.compile(r"\[[^\[\]]*?[RH]\]|\[doge\]", re.IGNORECASE)
# 常見 unicode 表情符號／裝飾符號區塊（刻意不含箭頭區塊，因為 → 常被拿來表達「所以/導致」的實際文意）
_UNICODE_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U0001F000-\U0001F0FF"
    "\U00002600-\U000027BF"
    "\U0001F100-\U0001F1FF"  # 含 Enclosed Alphanumeric Supplement（🆕🆒🆓🆗🆙🆚等）與 regional indicator
    "\U0000FE0F"
    "]+"
)


# OpenCC 對簡體「干」字常誤轉成「幹」（髒話語感的「做」），美妝語境幾乎都該是「乾」（乾燥/乾淨）。
# 例如「混干皮」「秒干」被轉成「混幹皮」「秒幹」，讀起來像髒話，需要修正。
# 先保護少數合法的「幹」用詞，其餘一律視為誤轉，改回「乾」。
_GAN_WHITELIST = ["幹嘛", "幹麻", "幹部", "樹幹", "軀幹", "骨幹", "主幹", "才幹", "幹勁", "幹練", "幹活", "幹員", "幹線", "幹事"]


def _fix_gan(text):
    if "幹" not in text:
        return text
    placeholders = {}
    for i, w in enumerate(_GAN_WHITELIST):
        if w in text:
            ph = f"\x00{i}\x00"
            text = text.replace(w, ph)
            placeholders[ph] = w
    text = text.replace("幹", "乾")
    for ph, w in placeholders.items():
        text = text.replace(ph, w)
    return text


def clean_xhs_text(text):
    """小紅書心得專用清理：簡體轉繁體（台灣用字）＋ 移除表情符號標籤，方便閱讀。"""
    if _S2T:
        text = _S2T.convert(text)
        text = _fix_gan(text)
    text = _BRACKET_EMOJI_RE.sub("", text)
    text = _UNICODE_EMOJI_RE.sub("", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return text.strip()


def load_item_ids():
    """(brand, 台灣官網名) -> item_id"""
    out = {}
    with open(ITEMS, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    id_field = list(rows[0].keys())[0]
    for r in rows:
        key = (r.get("Brand", "").strip(), r.get("Items（台灣官網商品名）", "").strip())
        if key[1]:
            out[key] = str(r.get(id_field, "")).strip()
    return out


def _strip_spf(n):
    return (n or "").split("SPF")[0].strip()


def build_search_keywords(brand, tw_name, cn_name, alt_name):
    """複製 scrape_threads.py 的 _build_keywords()：爬蟲當初就是用這些字串去搜的，
    所以 search_keyword 可以反推回品項。兩邊若改動需同步。"""
    kws, seen = [], set()

    def add(kw):
        kw = (kw or "").strip()
        if kw and kw not in seen:
            seen.add(kw)
            kws.append(kw)

    if alt_name:
        add(f"{brand} {alt_name}")
    if cn_name and cn_name != tw_name:
        add(_strip_spf(cn_name))
    if tw_name:
        add(f"{brand} {_strip_spf(tw_name)}")
    return kws


# test_google.py 搜尋時加的語境後綴，比對前要去掉（score_reviews.py 也做同樣處理）
_GOOGLE_SUFFIXES = (" Dcard 評價", " PTT 評價", " Dcard", " PTT", " IG", " 心得", " 評價")


def _normalize_keyword(kw):
    kw = (kw or "").strip()
    for suf in _GOOGLE_SUFFIXES:
        if kw.endswith(suf):
            kw = kw[: -len(suf)].strip()
    return kw


def load_keyword_to_item_id():
    """search_keyword -> item_id；一個關鍵字對到多個品項時視為不可靠，直接捨棄。"""
    with open(ITEMS, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    fields = list(rows[0].keys())
    id_f, tw_f, cn_f, alt_f = fields[0], fields[5], fields[6], fields[7]
    buckets = {}
    for r in rows:
        iid = str(r.get(id_f, "")).strip()
        if not iid:
            continue
        for kw in build_search_keywords(r.get("Brand", "").strip(), r.get(tw_f, "").strip(),
                                        (r.get(cn_f) or "").strip(), (r.get(alt_f) or "").strip()):
            buckets.setdefault(kw, set()).add(iid)
    return {kw: next(iter(v)) for kw, v in buckets.items() if len(v) == 1}


def load_annotations():
    if not os.path.exists(ANNOTATIONS):
        return {}
    try:
        with open(ANNOTATIONS, encoding="utf-8") as f:
            return json.load(f)
    except (ValueError, OSError):
        return {}


def annotation_allows_testimonial(ann_store, brand, item_name, url):
    """只有被 LLM（或人工核對）判為「確實在講這個商品、且不是業配」的才准當心得。"""
    bucket = ann_store.get(f"{brand}||{item_name}")
    if not bucket:
        return False
    a = bucket.get((url or "").strip())
    if not a:
        return False
    return a.get("product_match") == "match" and not a.get("is_ad")


def annotation_rejects_testimonial(ann_store, brand, item_name, url):
    """這則評論是否「已被標記為不該當心得」（業配或商品不符）。

    跟 annotation_allows_testimonial() 的差別是對「沒有標記」的處理：
    那邊是白名單（沒標記就不准），用在 Threads/Google——那批沒有 item_id，
    只能靠關鍵字比對，誤判率高，所以必須逐則確認過才收。
    這邊是黑名單（沒標記就放行），用在已路由的小紅書——那批的商品歸屬是可信的，
    只需要把已知的業配／不符擋掉，不該因為還沒標記就把卡片整批清空。
    """
    bucket = ann_store.get(f"{brand}||{item_name}")
    if not bucket:
        return False
    a = bucket.get((url or "").strip())
    if not a:
        return False
    return a.get("is_ad", False) or a.get("product_match") == "mismatch"


def main():

    # 這份檔案每次都是從 AI_Scores.csv 重新算出來的，但 reviewSummary（網友評價匯總）是
    # 人工/agent 額外補寫、不是從 CSV 算出來的欄位，重建時如果不先讀舊檔就會被整個蓋掉
    # （2026-07-28 資料遺失事故：面膜/面霜 rebuild 把粉底液 9 個品項的 reviewSummary 全洗掉）。
    # 修正：重建前先讀舊 scores-data.json，把 reviewSummary 原樣帶過去。
    old_summaries = {}
    for _path in (OUT, DS_OUT):
        if os.path.exists(_path):
            with open(_path, encoding="utf-8") as f:
                old_data = json.load(f)
            for k, v in old_data.items():
                if v.get("reviewSummary"):
                    old_summaries[k] = v["reviewSummary"]

    # 讀 AI_Scores
    with open(AI, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    # 開架／Olive Young 通路品項（Items.csv 的「Channel（通路）」欄）暫不進前台：
    # 前台榜單、擂台、精選評比都掛在「專櫃美妝」底下，開架評分尚未跟專櫃分開、
    # 且樣本目前偏少，直接寫進 scores-data.json 會混進專櫃榜單（2026-11-19 使用者決定先保留不上線）。
    # 要放行時，改這裡或清掉該品項的 Channel 欄。
    with open(ITEMS, encoding="utf-8") as f:
        held = {(r.get("Brand", "").strip(), (r.get("Items（台灣官網商品名）") or "").strip()):
                (r.get("Channel（通路）") or "").strip()
                for r in csv.DictReader(f)
                if (r.get("Channel（通路）") or "").strip()}

    # 暫不上線清單：已有綜合分、但使用者決定先保留的品項（csv/hold_publish.json，格式為 ["品牌||品項", ...]）。
    # 放行時把該品項從清單移除再重跑本腳本即可。
    hold_publish = set()
    _hold_path = os.path.join(BASE, "csv", "hold_publish.json")
    if os.path.exists(_hold_path):
        with open(_hold_path, encoding="utf-8") as f:
            hold_publish = set(json.load(f).get("items", []))

    data = {}
    for r in rows:
        brand = r.get("Brand", "").strip()
        name = r.get("Items", "").strip()
        ind = r.get("Indicator", "").strip()
        score = r.get("Score", "").strip()
        if not brand or not name or not score:
            continue
        key = f"{brand}||{name}"
        if key in hold_publish:        # 已算出分數但使用者決定暫不上線（見 csv/hold_publish.json）
            continue
        entry = data.setdefault(key, {
            "brand": brand, "name": name,
            "subcat": r.get("Subcategories", "").strip(),
            "composite": None, "indicators": {}, "mentions": 0,
            "indicatorMentions": {},
            **({"channel": held[(brand, name)]} if (brand, name) in held else {}),
            **({"reviewSummary": old_summaries[key]} if key in old_summaries else {}),
        })
        try:
            val = float(score)
        except ValueError:
            continue
        if ind == "綜合評分":
            entry["composite"] = val
        else:
            entry["indicators"][ind] = val
            # mentions 累計各指標被提及次數，作為「這個分數有多少評論撐著」的證據量。
            # 綜合評分列本身沒有 Mentions，所以只能從各指標列加總。
            try:
                n = int(float(r.get("Mentions", 0) or 0))
                entry["mentions"] += n
                entry["indicatorMentions"][ind] = entry["indicatorMentions"].get(ind, 0) + n
            except ValueError:
                pass

    # 只保留有綜合評分的品項
    out = {k: e for k, e in data.items() if e["composite"] is not None}

    # 專櫃／開架分流：有 channel 的進 drugstore-scores.json，其餘進 scores-data.json
    out_ds = {k: v for k, v in out.items() if v.get("channel")}
    out = {k: v for k, v in out.items() if not v.get("channel")}
    slug_by_key = {}
    if os.path.exists(DS_MAP):
        with open(DS_MAP, encoding="utf-8") as f:
            for slug, v in json.load(f).get("map", {}).items():
                slug_by_key[f"{v['brand']}||{v['name']}"] = slug
    for k, v in out_ds.items():
        if k in slug_by_key:
            v["slug"] = slug_by_key[k]
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    with open(DS_OUT, "w", encoding="utf-8") as f:
        json.dump(out_ds, f, ensure_ascii=False, indent=1)
    with open(DS_SUM, "w", encoding="utf-8") as f:
        json.dump({v["slug"]: v["composite"] for v in out_ds.values() if v.get("slug")},
                  f, ensure_ascii=False, indent=1, sort_keys=True)
    print(f"✅ drugstore-scores.json：{len(out_ds)} 個開架品項有真實綜合分")
    print(f"✅ scores-data.json：{len(out)} 個品項有真實綜合分")
    missing = [k for k, v in {**out, **out_ds}.items() if not v.get("reviewSummary")]
    if missing:
        print(f"⚠️ {len(missing)} 個品項還沒有 reviewSummary（商品頁只會顯示評分重點）：" + "、".join(missing))


if __name__ == "__main__":
    main()
