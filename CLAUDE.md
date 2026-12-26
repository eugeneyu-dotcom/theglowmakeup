# Glow Up — 美妝內容農場 AI 評分管線

## 專案概述

**目標**：針對約 430 個美妝品項，從 Threads、Google、小紅書三個來源自動抓取用戶評論，並用 Claude AI 逐指標評分，最終輸出可供內容排版使用的評分 CSV。

**核心設計理念**（見 `SKILL_商品評比.md`）：
- LLM 只做「語言理解」（商品身份核對、業配偵測、子款識別、情緒標記、可信度判斷）
- Python 做「計算」（情緒換算分 × 可信度權重 → 加權平均；EMA 核心指標；兩極化偵測）
- 這樣分數可重現、可追蹤，不會因 LLM 自行心算而每次不同

---

## 目前資料狀態（2026-07-27）

| 項目 | 數字 |
|------|------|
| `standardized_reviews.json` 總筆數 | 約 14,357 筆 |
| `cleaned_reviews.json`（去廣告後）| 約 14,162 筆 |
| 已有真實綜合分的品項 | 215 個（`scores-data.json`），涵蓋 43 個子分類 |
| 總商品數 | 430 個 |

**Items.csv 的「空位」不是待補商品（2026-11-26 與使用者確認）**：專櫃部分是「12 品牌 × 44 子分類」的格子（原規劃 430 格），其中 **141 列商品名稱欄是空的**
（只有品牌、分類、ID，ID 21～430；保養 46／工具 46／香氛 27／彩妝 22）。這是「**官網目前沒有該類商品**」的格子（使用者 2026-11-26 看截圖確認，例如 ID 21 植村秀／ID 22 資生堂 的氣墊粉餅），
從第一個 commit 起就是空的，**不要補商品、不要跑評論、不要算進缺口**。
- 標 `Update This Time=yes` 前先確認 `Items（台灣官網商品名）` 非空——`scrape_threads.py` 會略過沒有商品名的列（2026-11-26 誤標 68 個空位，爬蟲只處理 1 款就結束）。
- 算「專櫃缺口」要用有商品名稱的列：專櫃 452 列 = 311 有名稱＋141 空位；311 款中 259 款有分數，**真正沒分數的是 52 款**（保養 6／彩妝 16／工具 17／香氛 13）。
- 開架／Olive Young 品項由 `Channel（通路）` 欄標記，評分另存 `drugstore-scores.json`，不進 `scores-data.json`。

> 這個表格會持續過時，數字僅供參考量級；要看當下實際狀態，直接讀
> `scores-data.json`（`len()`）或 `csv/AI_Scores.csv` 的 `Subcategories` 欄位去重數量最準。

**評論來源分布**（`standardized_reviews.json` 全體，非僅已評分品項）：
Threads 約 57%、小紅書約 37%、Google（含 Dcard/IG/General）約 6%。
⚠️ **2026-12-26 起前台不再顯示網友貼文**（AdSense「低價值內容」改善）：心得卡片、`voices-pool.json`、
`testimonial(s)` 欄位都已移除，公開 JSON 也不得再放貼文原文。商品頁改顯示 `reviewSummary`（自己寫的
匯總）＋由評分資料算出的評價重點；新評分的品項要補寫 `reviewSummary`。以下是當時心得卡片的調查紀錄，
留作評論來源與標記檔的背景參考：

前台「真實網友心得」卡片幾乎全部來自小紅書。2026-09-14 已做過完整調查並修掉管線缺口，
結論與原先的假設不同，**不要再依「把 Threads/Google 納入候選池就好」這個方向重做**：

- **回推品項沒有問題**：Threads 的 `search_keyword` 100% 有值，而且就是 `scrape_threads.py`
  的 `_build_keywords()` 針對某個品項組出來的搜尋字串，**99.2% 能唯一對回 Items.csv**
  （撞名只有 1 組：YSL 自由之水）。Google 加上 `Dcard`/`IG`/`心得` 後綴，去掉即可。
- **真正的門檻是內容，不是 `item_id`**：實測 27,051 則 Threads + 717 則 Google，就算要求
  「內容同時出現品牌與商品專屬名稱」也只剩 238 則，而這 238 則裡大量是代購貼文、蝦皮導購、
  品牌行銷稿（含港式廣告），還有講別家商品只把本商品當對照組的（例：M.A.C 妝前唇霜的候選
  其實在評 heme，YSL 情挑誘光嫩唇凍的候選全是 heme 與 1028 的「水光唇釉」——別稱取了通用
  類別詞就會這樣）。評分端之所以不受影響，是因為有 LLM 的 `product_match` 與業配偵測擋著；
  `pick_testimonials()` 沒有這層保護，直接放寬等於把廣告印成「真實網友心得」。
- **實作方式**：`score_reviews.py --compute` 現在會把每則評論的 LLM 標記（`product_match`、
  `is_ad`、`credibility`）以**評論 url 為鍵**累積寫進 `llm_io/review_annotations.json`
  （跨輪合併，不覆蓋舊品項）。`build_scores_data.py` 用 `search_keyword` 回推 item_id 後，
  **只收在這份標記檔裡被判為 `product_match=match` 且非業配的評論**，沒有標記的一律不收。
- **補卡片用 `annotate_testimonials.py`，不要重跑評分**：那些缺卡片的品項**都已經有分數，
  而且 100% 是用 Threads 評論算出來的**（`score_reviews.py` 的評論池一直都同時吃
  `reviews_by_item_id` 小紅書路由 + `reviews_by_keyword` Threads/Google）。所以重跑
  `--prepare/--compute` 不會多出任何一則評論，只會因為 LLM 二次判讀讓已發布的分數漂移。
  改用這支工具只補「這則是不是真的在講這個商品」的標記，完全不碰 `csv/AI_Scores.csv`：

  ```bash
  /usr/bin/python3 annotate_testimonials.py --prepare --subcat 唇蜜,護唇膏
  #   → llm_io/testimonial_requests.json，由 Claude Code 逐則判讀
  #     寫出 llm_io/testimonial_responses.json
  /usr/bin/python3 annotate_testimonials.py --merge
  /usr/bin/python3 build_scores_data.py
  ```

  已標過的 url 不重複送、沒有分數的品項不送、已有卡片的預設跳過（`--include-scored` 可覆蓋）。
- **現況與預期**：首輪人工核對 18 則候選後只有 5 則可用（4 個品項）。標記檔會隨每次重跑
  `--compute` 自動累積（不額外花成本），涵蓋範圍變大後心得卡片才會實質變多。
  換句話說，心得卡片以小紅書為主**主要是資料特性使然**（Threads 多為短貼文、代購、求推薦），
  不是程式挑錯，不要為了「讓來源比例好看」去放寬檢核。
- `build_scores_data.py` 的 `build_search_keywords()` 是 `scrape_threads.py` `_build_keywords()`
  的複製品，**兩邊改動要同步**。

---

## 通用工作規則（2026-12-03 由舊帳號交接摘要併入）

> 只收長期有效的規則。測試期限、commit hash、待辦清單不放這裡，留在交接摘要。

### 工作流程
- 全程用中文回覆。
- 開工前先估 token。
- 上線流程：先在本機預覽（`serve.py`，localhost:8777）或「檢查後 commit」；**只有使用者明確說「commit + push」／「push」／「可以上線」才推上線**。
- 只 commit 自己的改動，`git add` 一律指定明確檔名。
- `script.js` 與 HTML 的 `?v=` 版本號需同步（pre-commit 有 `check_cache_version.py`）。
- 測試期間（到 2026-12-31）不要改被測文章，要改先問使用者；測試中的頁面不要同時動。

### 三份記錄的分工
- 官網異動 → `2026網站優化異動記錄.xlsx`（按月份分頁「8月」～「12月」，用 openpyxl 寫進對應月份分頁）
- 文章內容優化 → `2026文章優化紀錄.xlsx`（按月份分頁「9月」～「12月」，用 openpyxl 寫進對應月份分頁；不要記進官網異動）
- 選題 → `2026選題策劃記錄.xlsx`（按月份分頁「8月」～「12月」，用 openpyxl 寫進對應月份分頁；文章優化不要記進這裡）

### 文章寫作規則
- 時間、金額一律阿拉伯數字；內文全形標點；半形 A。
- 「散粉」一律改「蜜粉」。
- 日期未公布寫「尚未公布」，不寫「流傳」、不留白；只寫官網或官方 DM 有公布的內容。
- 週年慶表格欄位維持「預購時間」「週年慶時間」；品牌格式如「台中大遠百_LANCÔME」；地區用「北部、中部、南部」。
- 不放商品評分字樣；封面不要太假、不雷同。
- 外連不用 Marie Claire、Vogue、全台檔期表、TVBS，只用站內核准的新聞媒體；新來源要先說明查證機制並取得同意。
- 標題偏 SEO，不提食藥署；FAQ 維持原格式；要有真人寫作感、不要業配感。
- 全站欄位名稱用「美妝文章專欄」；Olive Young 文章首個 hashtag 用「#Olive Young」。
- 文章不照抄來源、不提其他雜誌名；「膚況穩定度」「成分安全性」加粗。
- 沒有商品資料就留「空白」，不要寫「整理中，可先前往momo查看」。
- Threads 網友評論引用須標注完整帳號 ID（如 @imteacherkyla）。
- CANMAKE 不寫 SPF；商品圖不可用 Olive Young 標籤或藝人代言圖。

### 風格檔
- 路徑：`/Users/maggie/Desktop/文章規劃＆撰寫/繁體中文Wordpress站規劃/beauty-seo-article-writer/references/文章風格.md`，範例文在同層「文章風格的參考範例文」。
- 此檔只供 Claude 學習，不上傳到 Glow Up 資料夾。
- 紀錄一律用「我偏好…」，不用「禁止／不要」；規則本身不變。
- 沒有的重點才開新節，能併入就併入。
- 以自然通順優先，放寬：Meta Description 超過 50 字、FAQ 無前導句、結尾價值昇華句。
- 成語／俗語轉場開場放寬執行；情境分眾獨立子段落加入。
- 暫擱置：教學型「我們」、每段落至少一個「我」。

### 官網與技術 SEO
- 官網連結以品牌自家網站優先，無官網放屈臣氏、Olive Young，仍無則維持 momo；商品卡不放外連結。
- 商品頁標題一律「商品名 | Glow Makeup」；alternateName 為「Glow Makeup 美妝」。
- sitemap 的 `lastmod` 預排未來日期是刻意的，檢查時只註明，不當問題。
- 不繞過 Naver、Cloudflare 的封鎖。

### 報告與追蹤偏好
- 週報由「官網SEO報告數據整理」工作階段統一發布，其他階段不直接改該 artifact；存檔位置 `/Users/maggie/Desktop/GlowUp SEO週報存檔/`，每次更新都存 PDF。
- 文章與關鍵字的排名要「分開講」，不要混在一起。
- 流量報告的「問題點」指整站下滑問題；要提影響因素，「已確認的事」放後面；已處理的不確定事項列出、未處理的不再提；先列優化測試結果，再列改善方法。
- 判定標準（2026-11-16 起）：推薦榜 曝光≥250、點擊≥8、CTR≥3.0%、核心字≤20 名，4 項達 3 項；教學／差別／資訊 曝光≥100、點擊≥3、CTR≥1.6%、核心字可見且≤20 名，4 項達 3 項；CTR 一律用 GSC 顯示值；第 28 天驗收、42 天看持續性。
- Ahrefs 只用免費版；不升級追蹤競品工具。

### 評論評分管線補充
- 不抓留言區；業配移除；灰色地帶依內文判斷。
- 色號一律符合官網寫法，移除中文名稱；別稱不需加入。
- 門檻：綜合分最少 5 則、指標最少 2 次（唇膏 10 則）；只發資料量足夠的品項。
- 文章改完先 commit、不 push。

---

## 資料夾結構

```
Glow Up/
├── .env                        ← 所有 API Key（不要 commit）
├── CLAUDE.md                   ← 本檔案
├── SKILL_商品評比.md            ← 評分方法論（必讀）
├── csv/
│   ├── Items.csv               ← 品項清單（專櫃 12 品牌×44 子分類格子＋開架／Olive Young 品項，見下方「Items.csv 的空位」），含 "Update This Time" 旗標欄
│   ├── Indicator.csv           ← 各子分類的評估指標
│   ├── AI_Scores.csv           ← Claude 評分輸出（含 Variant 欄）
│   ├── AI_Scores_gemini_backup.csv ← Gemini 舊版備份，供比對
│   └── indicator_weights.json  ← 動態核心指標 EMA 狀態
├── standardized_reviews.json   ← 所有原始爬蟲資料（統一格式）
├── cleaned_reviews.json        ← 過濾廣告後的乾淨資料
├── threads_session.json        ← Threads 登入 session（勿刪）
├── 小紅書美妝貼文/
│   └── 粉底液/                 ← 已有 10 個品牌的小紅書 HTML 資料夾
├── scrape_threads.py           ← Threads playwright 爬蟲（主力）
├── test_google.py              ← Google SerpAPI 爬蟲
├── test_xhs.py                 ← 小紅書 Apify 爬蟲（備用）
├── clean_data.py               ← 廣告過濾（送 Claude 評分前先跑）
├── annotate_testimonials.py    ← 評論標記（不碰分數，供撰寫 reviewSummary 挑評論）
├── score_reviews.py            ← Claude 評分主程式
└── generate_article_image.py   ← 保養專欄文章封面圖生圖工具（見下方說明）
```

**文章封面圖生成**：這個專案有自己的 Maxora 生圖 API 可用，憑證在 `.env` 的
`CF_ID`/`CF_SECRET`，工具是根目錄的 `generate_article_image.py`（`/usr/bin/python3` 跑）。
新增文章沒有封面圖時，**不要因為找不到圖片生成工具就卡住或叫使用者自己想辦法**——
用法、prompt 風格慣例見 `.claude/skills/glowup-article-images/SKILL.md`。

**保養專欄文章草稿資料夾**：`文章/` 放的是 `articles.json` 每篇文章的原始草稿
（.md/.docx，含 meta description、大綱、正文、標籤），是給人看的來源稿，不是網站
直接讀取的資料（網站只讀 `articles.json`）。**從 2026-08-03 起改成日期資料夾分類**
（`文章/YYYYMMDD/`，同一天新增的文章放同一個資料夾），新增文章時：
1. 先在 `文章/` 底下建立當天日期的資料夾（沒有才建，同一天陸續加稿就沿用同一個）。
2. 把該篇的草稿檔放進這個資料夾。
3. 寫進 `articles.json` 時 `date` 欄位就用這個資料夾名稱對應的日期。
2026-08-03 之前的舊文章已經照各自的 `articles.json` `date` 補建對應資料夾搬移過一輪，
之後新增文章都直接用日期資料夾，不要再放回 `文章/` 根目錄下。

---

## 工作流程

> ⚠️ **Python 版本**：Claude 相關腳本（`route_reviews.py`、`score_reviews.py`）必須用
> **`/usr/bin/python3`（3.9）** 跑，因為 `anthropic` SDK 不支援 PATH 上預設的 anaconda
> Python 3.6。系統 3.9 已內建 `anthropic` 與 `python-dotenv`，不需額外安裝。
> 爬蟲/清洗腳本用哪個 python 都可以。

```bash
# Step 1：在 Items.csv 把想更新的品項 "Update This Time" 欄填 "yes"

# Step 2：跑爬蟲（Threads + Google）；小紅書是半手工，HTML 存進
#         小紅書美妝貼文/{子分類}/{品牌資料夾}/ 後用 parse_xhs.py 匯入
python3 scrape_threads.py
python3 test_google.py
python3 parse_xhs.py 子分類A 子分類B      # 或 --all 匯入所有尚未匯入的資料夾

# Step 2.5：圖上心得補救（小紅書用「完整網頁」存檔、Threads 截圖型貼文皆可能發生，
#           每次匯入新資料都應該檢查一次，見下方「圖上心得補救」章節）

# Step 3：清洗廣告
python3 clean_data.py

# Step 4：多品項拆分與歸位路由（agent 兩段式，Claude Code 本身就是 LLM，不需 API key）
/usr/bin/python3 route_reviews.py --prepare --subcat 子分類A,子分類B
#   → 由 Claude Code 讀 llm_io/route_requests.json、逐則拆分比對目錄，
#     寫出 llm_io/route_responses.json
/usr/bin/python3 route_reviews.py --compute
#   → 產出 routed_reviews.json + csv/候選新品.csv
#
#   小紅書單一品牌資料夾（非「多品項XXX評比」）可以跳過 LLM 拆分，直接用程式化路由更快：
/usr/bin/python3 route_xhs_programmatic.py 子分類A 子分類B
#   → 依資料夾品牌名直接比對 Items.csv 補上 item_id，append 進 routed_reviews.json
#     （依 url 去重，可重複執行）。多品項/評比類資料夾會被跳過，仍需交給 route_reviews.py。

# Step 5：審核 csv/候選新品.csv → 確認要收的新品，手動補進 Items.csv，再重跑 Step 4

# Step 6：評分（agent 兩段式，同樣不需 API key）
/usr/bin/python3 score_reviews.py --prepare --subcat 子分類A,子分類B
#   → 由 Claude Code 讀 llm_io/score_requests.json、逐則標記，
#     寫出 llm_io/score_responses.json
/usr/bin/python3 score_reviews.py --compute        # ⚠️ 見下方警告
```

> ⚠️ **`score_reviews.py --compute` 務必確認 `llm_io/score_responses.json` 涵蓋的子分類範圍**：
> `--compute` 這一步**沒有 `--subcat` 參數**，永遠會重算 CSV 裡全部品項（目前 430 個）。
> 若 `score_responses.json` 只包含本輪新標記的子分類（例如只跑了 7 個新子分類的 `--prepare`），
> 其餘沒被標記到的品項會被當成「無資料」，把它們原本的真實分數**直接覆蓋成空白**，
> 這是實際發生過一次的資料遺失事故（2026-07-21，靠 Time Machine 本機快照復原）。
> **正確做法**：跑 `--compute` 前，先把 `score_responses.json` 與「上一版 `csv/AI_Scores.csv`
> 裡所有子分類」合併好（只覆蓋本輪重新標記的子分類，其餘子分類的既有標記原樣保留在
> `score_responses.json` 裡一起送進 `--compute`），或是跑完後立刻比對新舊 `AI_Scores.csv`
> 的子分類清單有沒有無故消失，發現不對馬上停手排查，不要接著跑
> `build_scores_data.py`（那會把錯誤傳播到前台 `scores-data.json`）。

### 多品項拆分與歸位（route_reviews.py）
一篇貼文常同時講多款商品。`route_reviews.py` 用 Claude 把每則貼文拆成「各品項片段」，
比對完整商品目錄後：
- **對應到現有品項** → 展開成獨立評論、帶 `item_id` 寫入 `routed_reviews.json`，
  評分時精準歸位（不再把 A 商品評論混進 B 商品）。
- **目錄上沒有的新品** → 寫進 `csv/候選新品.csv` **暫存待審**（自動用 Subcategories.csv
  補 Types/Categories），**不自動改 Items.csv、不評分**，人工確認後才收編。

`score_reviews.py` 找不到 `routed_reviews.json` 時會自動退回舊的 `cleaned_reviews.json`
+ keyword 比對，向後相容。

小紅書目前是半手工：下載 HTML → 放進 `小紅書美妝貼文/{子分類}/{品牌資料夾}/` → 用 `parse_xhs.py` 匯入（見上方 Step 2）。

> ⚠️ **`route_reviews.py --compute` 曾經會把「其他子分類」先前路由好的 `item_id` 整批洗掉**
> （2026-07-28 資料遺失事故：跑面膜/面霜的 `--compute` 後，粉底液等其餘子分類的 `item_id`
> 全部消失，導致前台真實網友心得卡片全部顯示無資料，`build_scores_data.py` 重建
> `scores-data.json` 時連帶洗掉手動補寫的 `reviewSummary`）。已修正成合併寫入（本輪標記的
> rid 覆蓋，其餘 rid 沿用舊 `routed_reviews.json` 已路由的版本），細節與更完整的踩坑記錄見
> `.claude/skills/glowup-review-pipeline/SKILL.md` 的「已知地雷」第 6、7 條。
>
> ⚠️ **不要產生 `.bak_*` 備份副本**（2026-09-30 定案，取代先前「保留備份當救命索」的做法）：
> 所有正本一律直接更新，只留一份。`csv/AI_Scores.csv`、`csv/Items.csv`、`scores-data.json`、
> `site-data.json`、`articles.json`、`sitemap.xml` 都在版控裡（各有 11～47 次提交歷史），
> 要回溯用 `git show <commit>:<檔案>` 就好，手動備份是多餘的。
> `routed_reviews.json`、`cleaned_reviews.json`、`standardized_reviews.json` 在 `.gitignore`
> 裡沒有版控，**所以更要在跑 `--compute` 前就把範圍確認清楚**——防呆靠的是跑之前檢查、
> 跑完立刻比對子分類清單，不是靠事後撈備份。

### 圖上心得補救（每次匯入新資料都要檢查一次）
有些貼文的心得文字是「寫在圖片裡」而不是貼文本文（尤其小紅書長圖文、Threads 截圖轉發），
爬蟲/parse_xhs.py 抓不到這種文字，會讓該則評論看起來內容很短甚至空白，實際上圖片裡才是真正的心得。
這種情況在 Threads 和小紅書都出現過，**不是一次性問題**，只要有新資料就該檢查一次：

- **小紅書**：前提是貼文用瀏覽器「完整網頁」存檔（而非單一 HTML），該篇旁邊會多一個
  `{檔名}_files/` 資料夾、內含小紅書 CDN 原圖。三段式流程：
  1. `python3 extract_xhs_images.py 子分類A 子分類B`（或 `--all`）
     → 掃有 `_files/` 的貼文，濾掉頭像/icon，把內容大圖轉成 png，
       產出 `llm_io/xhs_image_manifest.json`
  2. 由 Claude Code 逐張 Read manifest 內的 png，把圖上文字抄出來，
     寫成 `llm_io/xhs_image_texts.json`（格式：`{url: 圖片內文}`）
  3. `python3 merge_xhs_image_text.py`
     → 把圖片內文接回 `standardized_reviews.json` / `cleaned_reviews.json` / `routed_reviews.json`
       的 `content` 欄位（冪等、可重跑，會標記 `image_review: true`）
  4. 重跑 `score_reviews.py --prepare/--compute --subcat <子分類>`，圖上心得才會真正進評分。
- **Threads**：目前沒有對應的自動抽取工具（Threads 沒有「完整網頁存檔含原圖資料夾」這個
  管道可以掃）。若發現某則 Threads 評論內容異常短/空白但明顯附了截圖，先手動打開原始連結，
  把圖片裡的文字抄進該筆記錄的 `content` 欄位即可，格式比照 `merge_xhs_image_text.py` 的
  `【圖片內文】` marker 寫法，維持一致性。這是已知的工具缺口，未來若量大到需要自動化，
  可以參考小紅書那套三段式流程另外做一個 Threads 版本。

---

## 關鍵技術決策

### Claude vs Gemini
- **已從 Gemini 換成 Claude Haiku 4.5**（`score_reviews.py`）
- 原因：Gemini 非確定性高（M.A.C 眼線液跑三次：4.6 → 0 → 4.7），指令遵守較不穩定
- Gemini 舊版評分已備份到 `csv/AI_Scores_gemini_backup.csv`

### 子款自動分離（新功能）
- Claude 標記每則評論的 `sub_variant`（如「金砖版」「持妝版」）
- 同一子款累積 ≥ 3 則 → 獨立計分，CSV 新增 `Variant` 欄
- 解決了 CHANEL 香奈兒原生美肌底妝系列評分被混雜拉低的問題
  （金砖/奢華精粹：遮瑕力差；持妝版：持妝佳；混在一起導致 1.77/1.65 的異常低分）

### Threads 爬蟲策略
- 雙模式搜尋：`serp_type=default`（最相關）+ `serp_type=recent`（最新）
- 每個品項多關鍵字：台灣官網名 + 中國官網名 + 別稱（別稱）
- Session 持久化：`threads_session.json`（過期時跑 `python3 scrape_threads.py --login`）
- Anti-detection：playwright-stealth、隨機 UA/viewport、隨機 scroll

### Google 補充策略
- SerpAPI + 四種語境後綴：`["心得", "評價", "Dcard 評價", "PTT 評價"]`
- 地區設定台灣，精準抓取繁中用戶評論

### 核心指標（×1.3 加權）
- 動態計算，不寫死：用 EMA（α=0.3）追蹤同子分類裡用戶最在乎的指標
- 狀態保存在 `csv/indicator_weights.json`

### 評分分級（台灣使用者直覺版，2026-07-07 校準）
情緒換算分（`score_reviews.py` 的 `SENTIMENT_SCORE`）已校準對應以下分級：

| 綜合分 | 分級 | 情緒錨點 |
|--------|------|----------|
| **4.5+** | 優秀 | `+++` 必買/回購/人生愛用（=5.0）|
| **4.0–4.5** | 不錯，可以用 | `++` 還不錯（=4.3）|
| **3.5–4.0** | 普通，特定人群可用 | `+` 還行有保留（=3.8）；`~` 客觀（=3.5）|
| **3.0–3.5** | 負面評價居多 | `-` 普普/還好（=3.1）|
| **2.0–3.0** | 幾乎只有負面 | `--` 不推薦（=2.4）|
| **<2.0** | 完全不推薦 | `---` 踩雷/退貨/過敏（=1.2）|

注意：綜合分是所有有效評論的加權平均，**4.5+ 是高門檻**（需評論幾乎一面倒回購/必買）。
主流大牌多為理性測評，落在 3.8–4.2「不錯可用」很正常，不代表不好。
`+++` 專門保留給明確「回購/人生/封神」等狂熱評論，勿浮濫。

---

## API Keys（存放在 .env）

```
ANTHROPIC_API_KEY=  ← 舊版 API 路徑用；agent 兩段式評分不需要
SERPAPI_KEY=        ← Google 搜尋爬蟲（主要來源，Free Plan 250/月）
SERPER_KEY=         ← serper.dev，SerpAPI 額度用盡時的備援搜尋來源
GEMINI_API_KEY=     ← 舊版，已停用
APIFY_TOKEN=        ← Threads/XHS Apify actor
XHS_COOKIE=         ← 小紅書 session（定期更新）
```

**Google 搜尋備援**：`test_google.py` 主用 SerpAPI；偵測到本月額度用盡（error 含 run out/exceeded/limit）就整輪自動切換到 Serper（serper.dev），產出的評論 `platform` 標為 `Google (Serper)`，其餘欄位與 SerpAPI 一致、照原流程清洗評分。

---

## 已知問題 / 待辦

1. **ANTHROPIC_API_KEY 未設定**：需在 `.env` 填入才能跑 `score_reviews.py`
2. **CHANEL 系列粒度**：`小紅書美妝貼文/粉底液/Chanel香奈兒原生美肌底妝系列/` 目前混合多款，靠新的子款自動分離功能處理，但小紅書原始資料還沒以子款分資料夾
3. **最低樣本門檻**：Bobbi Brown 隔離霜等只有 1 則有效評論卻顯示 5.0 分，尚未實作最低 N 則才輸出分數的過濾
4. **批量更新**：目前只有約 21/430 個品項有評分，大批量更新需要在 Items.csv 標記 yes 再逐批跑
5. **小紅書擴充**：粉底液以外的子分類還沒有小紅書資料

---

## 已評分品項（Gemini 版本，Claude 版尚待跑）

粉底液（10）、遮瑕膏（2）、化妝水（3）、乳液（2）、唇膏（1）、唇蜜（1）、護唇膏（1）、眼線筆（1）
