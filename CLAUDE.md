# festival-planner

音樂祭排團工具的 monorepo。一個活動一個資料夾（`events/<slug>/`），程式全部在 `core/`，活動之間只差資料與設定。每個活動有兩種產出：可離線的網站（PWA），和一個能貼給 Claude 發成 artifact 的單一 HTML。

這是公開 repo：不要放任何 token、密碼、帳號資訊或私人資料。

## 指令

```bash
node scripts/validate.mjs [slug]        # 檢查資料；有錯就 exit 1
node scripts/build.mjs <slug>           # → dist/<slug>/（網站）與 dist-artifact/<slug>/index.html（單檔）
node scripts/build.mjs site             # → dist-site/：chiparashi.tw/ 首頁（每個活動一張票券）、robots.txt、llms.txt、sitemap.xml
node scripts/new-event.mjs timetable.json second.json # 別人自己做一個（README）：檢查、比對兩次讀的結果，通過才產生 events/<slug>/ 和網站
node scripts/build.mjs own              # 只建置 new-event.mjs 做的活動，加一頁清單 → dist/（別人的 repo 用的 pages.yml）
node scripts/serve.mjs                  # 本機預覽 http://localhost:8787/<slug>/，轉址與快取標頭和正式站一樣
npm test                                # 資料／建置檢查＋手機寬度的瀏覽器測試（需要 Chrome for Testing；FP_E2E=0 跳過瀏覽器測試）
node scripts/fonts.mjs <slug>           # 重抓字型子集（藝人名單改了要跑）
node scripts/icons.mjs <slug>           # 從 assets/icon.html（沒有就用 icon.svg）重畫主畫面圖示
node scripts/icons.mjs site            # 從 site/favicon.svg 畫首頁的 favicon.ico（16–144）和 apple-touch-icon.png（180）
node scripts/check-bios.mjs <slug>      # 連網核對簡介：年份、作品名在來源裡找得到，沒有照抄句子（改了簡介要跑）
node scripts/check-embeds.mjs <slug>    # 連網核對每個試聽：存在、可嵌入、名稱和頻道對不對（改了 embeds 要跑；只用平台給程式用的查詢）
node scripts/find-embeds.mjs <slug>     # 幫還沒有試聽的藝人查 Apple Music，核對人工找到的 Spotify、YouTube（做法見 .claude/skills/stream-preview）
node scripts/og.mjs <slug>              # 畫分享預覽圖（1200×630）→ assets/og.png
node scripts/og.mjs site                # 畫首頁與 /privacy/ 的分享預覽圖 → site/og.png（新增活動或換圖示時要跑）
node scripts/board.mjs <slug>           # 畫手機上的時間表（淺色、深色）→ assets/board-light.webp、board-dark.webp（陣容頁上方卡片用）
node scripts/codes.mjs <slug> --write   # 給新的演出和指南備份連結用的永久編號；--check 檢查給過的有沒有被改
node scripts/lineup.mjs <slug> [--write] # "status": "lineup" 的活動：跟官方陣容頁比對，--write 才寫入 data/lineup.json（有 tryout 時也寫 data/tryout.json）
```

建置與測試都只用 Node 內建功能，不需要 `npm install`。

## 結構

| 位置 | 內容 |
| --- | --- |
| `core/index.html` | 頁面骨架，`{{…}}` 由 build 填入 |
| `core/app.js` | 時間表、我的、撞團與備選、抽籤、長按卡片、搜尋、下一團、備份連結、第一次打開的導覽（怎麼排團、我的） |
| `core/styles.css` | 版面。顏色與字型不寫在這裡，由 build 從 `event.json` 產生 CSS 變數 |
| `core/lineup.js`、`core/lineup.css` | `"status": "lineup"` 的陣容頁：上方說明卡、英文、深淺色、點一下或長按打開的卡片（最下面一排官方連結）、每組的「想看」與底部的想看數、陣容長了才出現的底部搜尋（頁首與卡片沿用 styles.css） |
| `core/i18n.js`、`core/i18n.ja.js` | 英文、日文的介面字串：鍵是 `core/` 裡寫的中文（含 `{變數}`），`t()` 回傳目前語言的字，兩個檔案的鍵要一樣多。日文的只放進 `languages` 有 `"ja"` 的活動。語言按鈕也在 `i18n.js`（`FP_LANG_SWITCH`） |
| `core/glyph.js` | 藝人連結的單色圖示（IG、Facebook、X、官網、串流平台），排團工具的卡片（`features.simple` 時只放圖示，名稱給螢幕閱讀器）和陣容頁的卡片共用 |
| `core/keyboard.js` | 手機鍵盤打開後剩多少畫面，排團工具和陣容頁共用：`--kb`（要往上移多少）、`--seen`（看得到的高度）、`.kb-low`（手機橫放、空間很小）。新增會跳出鍵盤的欄位時用這幾個值定位，字級至少 16px（不然 iOS 會放大整頁） |
| `core/embed.js` | 卡片內試聽（Spotify、Apple Music、YouTube、Podcast、街聲），打開卡片才載入、離線不顯示 |
| `core/guide.js`、`core/guide.css` | 認識演出者：一組一份、一步一步聽的指南，全螢幕（封面 → 一個畫面一首歌 → 「你現在認識〇〇了」）。活動有 `data/guides.json` 才會放進網站；英文頁、日文頁只有寫了那種語言的那幾組；單檔版沒有 |
| `core/map.js` | 場地圖：縮放、拖曳、舞台熱區（接下來的演出、步行導航）；官方圖直接從官網載入，打開地圖時自動留在那支手機，沒網路也能看；沒有圖時是官網連結和各舞台的導航 |
| `core/glass.js` | 液態玻璃的動作，所有分頁列共用：選中分頁的玻璃泡（滑動、按住放大、可拖曳），底部列往下捲時縮小 |
| `core/pwa.js` | 只在網站版：導覽最後一步「加到主畫面」（依 iPhone、Android、電腦、App 內建瀏覽器顯示不同做法） |
| `core/offline.js` | 只在網站版，排團工具和陣容頁共用：service worker 註冊、安靜更新（新版本背景下載，剛打開還沒碰畫面或切到背景時才換上） |
| `core/a2hs.js` | 加到主畫面共用：判斷在哪裡打開（iPhone、Safari、App 內建瀏覽器、已在主畫面）、Safari 的 5 張步驟圖，依 Safari 的 `Version/` 分兩套：iOS 27 起網址列沒有「⋯」，第一步是長按網址（`event.json` 的 `iosInstallSteps`）；27 以前第一步點網址列右邊的「⋯」（`iosInstallStepsBefore27`），下面多一行舊版 iOS 的做法。iOS 26 起 UA 的系統版本固定寫 18_x，看 `Version/` 才準；讀不到就用 iOS 27 那套。iPhone Duo 的畫面比例放不下這些圖，改用文字步驟（用 `screen` 466×678 判斷，一律當 iOS 27）、今天提醒過幾次。排團工具（pwa.js）和陣容頁（lineup.js）都用它。步驟圖每個活動用自己的頁面拍（「加入主畫面」畫面會顯示它的圖示、名稱、網址），放在 `events/<slug>/assets/a2hs/`，validate 擋住指到別的活動資料夾的圖。拍法：iPhone 17 Pro 模擬器（iOS 27.2 和 26.5 各一套）、淺色，在 Safari 開線上頁面，捲到背景只有這個活動的內容，依序截 5 個畫面（最後一步按 × 取消），裁成 720×540，框住要點的地方、放手指 |
| `core/sw.template.js` | service worker 樣板，build 填入版本與檔案清單。排團工具和陣容頁共用 |
| `core/cloud.js` | 只在 artifact 版：用 Claude 帳號同步選好的團（db＋user 能力） |
| `events/<slug>/event.json` | 名稱、日期、時區、舞台與顏色、主題 tokens、字型、圖示、網址。選用 `ticket`：首頁票券自己的顏色（`light`、`dark` 底色，`stripe` 是還沒有舞台時上緣的漸層），不寫就用主題的深色底 |
| `events/<slug>/data/schedule.json` | 一筆一場演出 |
| `events/<slug>/data/artists.json` | 以演出者名稱為鍵：簡介、來源、平台連結、試聽 ID、多位演出者 |
| `events/<slug>/data/lineup.json` | `"status": "lineup"` 時的陣容：官方陣容頁上的順序，每組的官方英文名、官網上的頁面（`page`，網址最後一段是這組的 id）、官方頁列出的連結（`links`：facebook、instagram、youtube、x、official）。時間表公布後留著，排團工具用它把「想看」換成選好的團 |
| `events/<slug>/data/guides.json` | 選用，認識演出者的指南（下面「認識演出者」）。檢查和轉成頁面資料在 `scripts/lib/guides.mjs` |
| `events/<slug>/data/guides.en.json`、`guides.ja.json` | 選用，指南的英文、日文：`{ "<指南 id>": 各欄的翻譯 }`，只有文字，連結和播放器沿用 `guides.json`。規則檢查在 `scripts/lib/languages.mjs`，和 `bioEn`、`bioJa` 共用 |
| `events/<slug>/data/tryout.json` | 選用，`event.json` 有 `tryout` 時的示範排法：一筆一場，只寫哪天、哪個舞台、第幾個 |
| `events/<slug>/timetable.json` | 只有用 `scripts/new-event.mjs` 做的活動才有（README「自己做一個」）。`event.json`、`data/`、`assets/` 都由它產生，要改就改它再跑一次。有這個檔案的活動不需要 `wrangler.jsonc`、`CLAUDE.md` 和 `urls.site`，也不說 chiparashi.tw 的隱私說明 |
| `events/<slug>/maptest/` | 選用：地圖的測試頁，部署後在 `/<slug>/maptest/`。`venue.json` 和自己畫的測試圖放這裡，圖從 GitHub（raw.githubusercontent.com）載入，用來在手機上試存圖和離線。正式頁面不會連過去，也不給搜尋引擎收錄；官方地圖公布後整個資料夾刪掉 |
| `events/<slug>/data/venue.json` | 選用：地圖熱區（圖的百分比）、舞台座標、圖片清單（`images`）、官網連結（`links`）。圖片怎麼放見下方「官方圖不存進來」 |
| `events/<slug>/artifact/` | 單檔版本與發佈說明，跟著 git tag 走 |
| `events/<slug>/CLAUDE.md` | 這個活動的來源、限制、資料規則、待辦 |
| `site/index.html` | 首頁樣板：每個活動一張票券（配色、舞台色條、日期、舞台、還有幾天／今天／日期待公布），已結束的收成小票根；單一檔案、不載入其他網站的東西 |
| `site/claude.html`、`site/site.json` | `/claude/`：替任何音樂祭做排團工具的說明。提示、步驟和檔案清單在 `scripts/lib/pages.mjs`，README「自己做一個」用同一段提示，改了要一起改（`pages.test.mjs` 會比對）。`site.json` 是首頁的 `description`；`site.json` 的 `last`：結束後固定排在首頁、`llms.txt` 和首頁分享圖最下面的活動 |
| `site/robots.txt`、`site/llms.txt` | 網站層級的 robots.txt（Content Signals、封鎖的爬蟲、各 sitemap）與 llms.txt 樣板，活動清單由 build 從 `event.json` 填入 |
| `site/favicon.svg`、`favicon.ico`、`apple-touch-icon.png` | 首頁、`/claude/`、`/privacy/` 的網站圖示，固定網址放在根目錄（搜尋結果的小圖示從首頁讀這些檔案）。改圖只改 `favicon.svg`，再跑 `node scripts/icons.mjs site` |
| `site/wrangler.jsonc`、`site/worker.js` | 首頁的 Worker（`fp-home`）：首頁由 `dist-site/` 的檔案回應，其他路徑原封不動交給原站 |
| `core/page.css` | 藝人頁與 Claude 頁的樣式（`features.pages`），配色和字型沿用活動的 tokens |
| `scripts/lib/pages.mjs` | 不用 JavaScript 也讀得到的頁面：文字版時間表、藝人頁、Claude 頁、各頁的 metadata、JSON-LD、Markdown 版、sitemap |
| `scripts/` | validate、build、serve、fonts、icons、og、board、lineup、check-bios、check-embeds、find-embeds；`lib/sources.mjs` 是不能用的網站清單和讀別人網站的唯一方式；`lib/chrome.mjs` 是不用套件的無頭 Chrome 驅動：只用 Chrome for Testing（Puppeteer 或 Playwright 裝的，或 `CHROME_PATH`），不用電腦上平常的 Chrome。要開 Chrome 一律用它的 `launch()`，在 `finally` 裡 `close()`；出錯、`process.exit()`、被中斷時它也會關掉 Chrome、刪暫存資料夾（`tests/chrome.test.mjs`） |
| `.claude/` | `skills/` 是做法，`hooks/source-rule.mjs` 在讀取前擋下不能用的網站（`settings.json` 設定） |
| `tests/` | `node:test`；`e2e.test.mjs` 用無頭 Chrome 跑；`helpers.mjs` 是共用的測試資料（例如從 megaport2027 改出來的 tba 活動） |

`core/` 裡不能出現任何特定活動的名稱、日期或顏色。活動專屬的東西放 `event.json`；真的需要活動專屬邏輯時，先想能不能變成 `event.json` 的設定。

## 資料格式

`schedule.json`（陣列，一行一筆）：

```json
{ "id": "d1-ano", "seq": 5, "day": 1, "stage": "K", "start": "21:10", "end": "21:50", "name": "ano", "en": "", "note": "" }
```

- `id`：`d<第幾天>-<小寫代號>`，固定不變。主辦方改時間或舞台時只改時間欄位，`id` 不動，大家已選的團才不會掉。
- `seq`：永久序號，備份連結用它記錄選了哪幾團。**不能改、不能重用**，取消的組用過的也不行；下一個可用的號碼看 `data/codes.json`（見「備份連結的編號」）。
- `day` 對應 `event.json` 的 `days`（從 1 開始）；`stage` 對應 `stages[].id`。
- `en` 官方英文名，`note` 講座標題（有 `note` 的是講座，整個名稱當成一位演出者），可選的 `alias` 是搜尋用的其他拼法。
- 名稱裡的 ` ft. ` 和 ` × ` 會被拆成多位演出者，各自對應 `artists.json`。

`artists.json`：

```json
{ "ano": { "slug": "ano", "bio": "…", "sources": ["https://…", "https://…"], "links": { "spotify": "…", "apple": "…", "youtube": "…" } } }
```

`slug` 是藝人頁的網址（`artists/<slug>/`，`features.pages` 時有簡介或連結的藝人都要有），用官方英文名轉小寫加連字號，上線後不要改。

其他選用欄位：`en`（官方英文名，`lineup.json` 沒有時才寫）、`bioEn`、`bioJa`（簡介的英文、日文；日文沒有就顯示英文，再沒有就是中文）、`embeds`（試聽 ID：整個藝人或專輯用 `spotify`、`appleMusic`；單首推薦曲用 `spotifyTrack`、`appleMusicSong`（`<專輯 ID>?i=<歌曲 ID>`）、`youtube`（影片）；另有 `spotifyPodcast`、`streetvoice`。一個平台只放一個播放器，事件要開 `features.embeds`）、`picks`（每個試聽的推薦說明：`title`、`why`、`sources`，只留在 repo 給人審，不會進網頁）、`members`（一個演出底下的演出者，各自是 `artists.json` 的鍵）、`social`（只在官方社群公布、官網還沒有頁面的組：官方貼文標的帳號，種類同 `lineup.json` 的 `links`；官網有了就以 `lineup.json` 為準）。

`event.json` 的選用設定：`languages`（`["zh", "en"]` 時出現 EN／中 切換，英文名放 `nameEn`、`subtitleEn`、`sourceNoteEn`、舞台 `en`、演出 `en`；`["zh", "en", "ja"]` 時是地球圖示，點了用手機自己的選單選，日文放 `subtitleJa`、`sourceNoteJa`，沒寫的用英文；日文頁的表演者用英文名、舞台用中文名，都沒有自己翻）、`features`（`embeds`、`map`、`pages`、`homePath`：從主畫面打開時網址顯示成 `/<slug>/home/`，一支手機第一次從主畫面打開是 `/<slug>/home/first/`（在背景載入的不算，例如切到背景時換新版），匿名流量統計就能把主畫面、瀏覽器和有幾支手機分開算；手機只在 localStorage 存 `fp:<slug>:home-counted`，不送出、不用 cookie、不產生識別碼；`/home/`、`/home/first/` 都是同一頁，canonical 照舊；`simple`：畫面只留必要的資訊，時間表一格只有開始時間和名稱，結束時間、連結點開卡片才看，陣容和「我的」是一列一組的清單，撞場在「我的」點一列就選，樣式放活動自己的 `css`）、`organizer`（主辦單位 `name`、`url`）、`venue`（場地 `name`、`locality`、`region`、`country`）、`ogImage`（分享預覽圖，PNG，1200×630 或同比例的整數倍；`scripts/og.mjs` 產生 `og.png`，也可以放自己做的圖，網站上沿用檔名；陣容頁有設就用它，沒設用圖示）、`urls.official`、`urls.tickets`、`lottery`（抽籤彩蛋：`favorite` 那一場一定抽中）、`rules`（`minBioSources`、`minBioChars`，預設 2 與 40；`picks: true` 時每個試聽都要有 `picks` 說明，而且同一組藝人每個平台放不同首）、`css`（活動專屬的少量樣式，例如字標漸層）。

`validate.mjs` 會擋：ID／seq 重複、時間格式、同舞台時間重疊、超出當天時段、未知舞台、簡介少於兩個不同網站的來源（Last.fm 不算）、不是藝人頁格式的平台連結、活動代號開頭和別的活動相同、來源是標明不能用的網站。

**官方圖不存進來**：主辦的地圖、時間表圖和宣傳圖都不放進 repo，也不放上我們的網站。`venue.json` 的 `images` 一張圖只有兩種寫法：
- `url`：官網上那張圖的網址。打開地圖時由手機直接跟官網拿，同時把清單上的圖都留在那支手機（`official-<slug>` 快取），沒網路也能看。只打開網站、沒打開地圖的不載入也不存。`links` 一定要有官網那一頁（圖載不到時給人點），`event.json` 的 `sourceNote` 寫明地圖和時間表圖來自官網。畫面上存過就不能移除，所以官方換圖時一定要改 `url`（網址沒變就在後面加 `?v=2`），手機上舊的那份才會清掉，下次打開地圖存新的；熱區重新核對。
- `src`＋`rights`：自己畫的，或主辦書面同意的檔案；`rights` 寫是哪一種，同意的要寫日期。
- 官網條款寫明圖片不能用的（`scripts/lib/sources.mjs` 的 `NO_PICTURES`，浪人祭是其中之一），連 `url` 也不能放，只放 `links`。新活動先讀官網條款再決定。
- 活動網站第一次用 `url` 放圖時，隱私權頁（`site/privacy.html`）的「外部播放器與連結」要補一條：打開地圖會連到主辦的網站，並把圖存在這支手機。

**資料來源要合法**：網站的條款或 robots.txt 標明不能用（禁止引用、AI 使用或程式讀取）就不用，沒有標示的可以用。只拿事實，用自己的話寫，附來源連結。Spotify 和 YouTube 只用官方給程式用的查詢，不讀網頁。程式讀別人的網站一律走 `scripts/lib/sources.mjs`：先看清單和 robots.txt，老實說自己是程式，不假裝成瀏覽器。被擋就換來源，不繞過去。完整規則在 `.claude/skills/artist-guide` 的「來源」。

共用的資料規則在「每個活動都適用的規則」。

### 備份連結的編號（`data/codes.json`）

- 連結長這樣：`#p2-<選好的演出>-<指南>-<檢查碼>`，例如 `#p2-7w4g7y8-037v-LxL`。裡面只有編號，所以給過的編號永遠屬於那個 `id`：不能改、不能刪、不能給別人，那一組取消了也一樣。同一組回來用原本的編號。
- `codes.json` 記下給過的每個編號：`shows`（演出 `id` → `seq`）和 `guides`（指南 `id` → 編號）。演出和指南的 `id` 發布後也不能改。順序、名稱、舞台、時間可以隨便改。
- 新加的演出或指南：`node scripts/codes.mjs <slug> --write` 會給新的編號（`lineup.mjs --write` 會自動做）。不要手動改這個檔案。
- 擋錯的地方有三個：`validate`（缺編號、對不上、重複、用到取消的組的編號，都不能建置）、`npm test`（`node scripts/codes.mjs --check`，和上一個 commit、上一次發版比，少了或變了就不過）、hook `.claude/hooks/backup-codes.mjs`（改完資料當場檢查）。
- 檢查碼算進活動代號：漏字、改到字、別的活動的連結都不會還原，原本選好的也不會動。舊的 `#p1-…`（沒有檢查碼）照樣能用。

### 認識演出者（`data/guides.json`）

- 格式：`{ "queue": [公布順序的名稱], "lessons": [一組一份] }`，最新的放最後面。陣容最上面放兩份（見下面），其他從「全部」進去：正在聽的排最上面（最後聽的在前），聽完的排最下面，不分區。文字不要讓人覺得每一組都要聽完：不寫「還沒聽」「聽完了」，也不寫完成幾組。每份有 `id`、`name`、`oneLine`、`summary`、`route`（每一步的 `step`、`title`、`url`、`by`、`kind`：MV／音訊／現場／影片／專輯／EP、`listen`）、`more`、`love`、`taiwan`、`music`、`facts`、`srcs`。
- 入口是「不認識？」（開始後是「繼續認識」，看完後是「再認識一次」）：卡片的介紹後面（有指南的演出者才有），和陣容最上面。
- 查不到本人的官方作品時，`route` 放空陣列、`first` 放 `null`：頁面只有介紹和結尾，按鈕是「看完了」。
- `unsure`（選用）：這一組有內容無法完全確認時，寫哪裡不確定、為什麼。整份指南的每個畫面都用橘色字標「資料未完全確認」，介紹頁寫出原因，「全部」清單也標。有樂迷整理的來源（kprofiles.com）沒寫 `unsure`，validate 會擋。
- 沒有的段落就不顯示。`taiwan` 只放有日期、在這次音樂祭之前的來台演出；`first`、`why`、`q`、`taiwanNote` 不顯示。
- 每一步要能在頁面裡播放：YouTube 影片（官方頻道）或 Spotify 專輯。放之前跑 `node scripts/check-embeds.mjs <slug>`。
- validate 會擋：陣容裡沒有的名字、不能播放的連結、沒有來源、來源或連結是標明不能用的網站、內文出現「入坑」「好入口」（只有陣容那一區的標題叫「入坑指南」）。
- 怎麼寫、怎麼匯入照 `.claude/skills/artist-guide`：只做客觀介紹、不引導、不寫排名、只用大家懂的詞。「只用大家本來就懂的詞，不自創」適用網站上所有文字。
- build 把每份寫成 `guides/<id>.json`，打開才載入，也在離線檔案裡；播放器要有網路。聽到第幾步存在手機的 `fp:<slug>:guide`（最後聽的排最後，「陣容」最上面第一列用它）；第二列隨機挑一組還沒聽過的，上次挑的存在 `fp:<slug>:guide-drawn`，不連續挑同一組；開著的那一步存在 `sessionStorage`，頁面重新載入（例如換新版）會回到同一步。
- 英文、日文（`data/guides.en.json`、`guides.ja.json`）：每一欄的數量和中文一樣多，`route`、`more` 的 `title` 沒寫就用中文版的作品名（〈〉《》換成 “”，日文換成「」『』）。build 另外寫成 `guides/<id>.en.json`、`.ja.json`。名稱只用查得到的官方名稱，查不到保留原文，照 `.claude/skills/artist-guide` 的「英文版」「日文版」。
- 結尾畫面的右下角不放按鈕：「下一步」一直在那裡，連點會直接離開。

## 每個活動都適用的規則

所有活動照這裡做，fork 去做別的音樂祭也一樣。活動自己的 `CLAUDE.md` 只寫這個活動才有的事，不重抄；兩邊不一樣時，以這裡為準，除非活動那份寫明例外和原因。

**資料**
- 時間表、陣容、社群和官網連結只放官方公布的。沒公布、查不到、不確定就留空，不推測。
- 簡介用自己的話寫事實，附來源，不整段抄，也不逐句換字。寫法、來源順序和試聽怎麼核對，照 `.claude/skills/stream-preview`。
- 英文、日文名稱只用官方的，查不到就保留原文，不自己翻也不自己拼音（`.claude/skills/artist-guide` 的「英文版」「日文版」）。
- 作品名照官方寫法，放在《》或〈〉裡；有台灣通用譯名就用譯名。日期寫法有歧義時只寫年份。
- **不放圖**：藝人照片、「演出確認」這類宣傳圖都不放（權利在攝影師、唱片公司和主辦）。真的要放，先拿到書面同意，做成 WebP。地圖和時間表圖照上面「官方圖不存進來」。
- 標明不能用的網站不用（上面「資料來源要合法」）。
- 指南照 `.claude/skills/artist-guide`：客觀介紹，不引導，不讓人覺得要全部看完。
- 寫明演出異動以主辦方公告為準。不用主辦的品牌色當介面主色，免得被當成官方網站；字標例外。（「非官方」只寫在陣容頁頁尾和 README，`tests/site.test.mjs` 會檢查。）

**畫面**（細節見「畫面相關的修改」）
- 簡單清楚：淺色、深色各一個背景色，不自己發明舞台圖案或旗子，舞台顏色只用在小面積。
- 說明卡一張最多兩句短句，只在標點後換行（`clauses()`）。只用大家本來就懂的詞，不自創。
- 教學的大按鈕只往下一步走。離開的入口是按鈕下面有底線的小字，點了先問一次；「我的」最下面可以再看一次。
- 會跳出鍵盤的欄位用 `core/keyboard.js` 的值定位，字級至少 16px。
- 訊息不蓋在卡片的按鈕上：頁面自己要說的話用 `toastAfterCard()`，等卡片關掉再出現。

**誰會擋**：hook（`.claude/settings.json`，用 Claude Code 打開這個 repo 並信任資料夾就會跑）、`node scripts/validate.mjs`、`npm test`。後兩個不用 Claude 也能跑，部署前 GitHub Actions 會再跑一次。規則有新增時寫在這裡或對應的 skill；能自動檢查的，同時加進 validate 或測試。

## 新增一個活動

只有時間表、不放介紹，或是替別人的 repo 做：照 [README](README.md) 的「給 AI 的步驟」，不用下面這些。要放在 chiparashi.tw、或要有介紹和試聽，才照下面做。

1. 選代號：小寫英數與連字號，例如 `megaport2026`。不能是其他活動代號的開頭（網址是 `<slug>*`）。
2. 建資料夾 `events/<slug>/`：`event.json`、`data/`、`assets/`、`CLAUDE.md`、`CHANGELOG.md`。時間表已公布的照 `events/vagabond2026/` 的檔案結構，只有陣容的照 `events/megaport2027/`。
   - **`CLAUDE.md` 不要整份複製別的活動**（那裡有只屬於它的決定）。只寫：日期地點、資料來源表、這個活動才有的規則或例外、已知限制，並連回這一份（`[CLAUDE.md](../../CLAUDE.md)`，`tests/rules.test.mjs` 會檢查）。
   - 新活動要音樂 App 那種清單畫面時，開 `features.simple`，樣式從 `events/megaport2027/assets/event.css` 開始，換成自己的字標和舞台顏色。
3. 照「每個活動都適用的規則」轉時間表與藝人資料。
4. `node scripts/fonts.mjs <slug>`、`node scripts/icons.mjs <slug>`、`node scripts/og.mjs <slug>`，再跑 `node scripts/og.mjs site` 讓首頁的分享預覽圖也列出這個活動。
5. `node scripts/validate.mjs <slug>`、`node scripts/build.mjs <slug>`、`node scripts/serve.mjs` 實際看過、`npm test`。
6. 加一份 `events/<slug>/wrangler.jsonc`（照 vagabond2026 的改名稱與路徑），並在 `.github/workflows/deploy.yml` 的選單加上這個活動，再部署。
7. 推上 main 後首頁會自動重新部署（`.github/workflows/site.yml`），票券、robots.txt、llms.txt、sitemap.xml 就會列出這個活動。

## 還沒公布的活動（`"status": "tba"`）

只知道活動名稱、日期和陣容都還沒公布時，`event.json` 寫 `"status": "tba"` 和 `notice`（例如「待官方資訊公布」），不需要 `days`、`stages` 和 `data/`。build 只產生一頁：活動名稱、`notice`、`urls` 裡的官方連結（`official`、`instagram`、上一屆 `previous`），用活動自己的配色與圖示。這一頁沒有 service worker，換成完整的排團工具時不會留下舊的離線快取。首頁的票券顯示「日期待公布」。

陣容先公布、時間表還沒：改成 `"status": "lineup"`（下一節）。時間表也公布後：補 `days`、`stages`、`data/schedule.json`、`data/artists.json` 與其他設定，拿掉 `status` 和 `notice`，照「新增一個活動」的步驟做完再部署。

## 陣容公布、時間表還沒（`"status": "lineup"`）

只有陣容時，`event.json` 寫 `"status": "lineup"`，資料放 `data/lineup.json`（官方陣容頁上的順序）和 `data/artists.json`（簡介）。build 產生一頁：

- 陣容排成格子，新公布的在最上面（`lineup.json` 每組的 `added`：第一次出現在官方陣容頁的日期；同一天公布的照官方順序，`scripts/validate.mjs` 的 `lineupOrder`），團名直接寫在 HTML 裡（不執行 JavaScript 也讀得到）；標題、描述寫已公布幾組和資料日期，根網域 sitemap 的 `lastmod` 是 `dataDate`。
- 上方一張說明卡（`event.json` 的 `demo`：一個已結束、有時間表的活動代號）：左邊是那個活動的時間表截圖（`node scripts/board.mjs <demo>` 產生，淺色深色各一張 WebP），右邊寫時間表公布後能做什麼，下面一顆「用〇〇試玩」連到那個活動的 `?try`。文字寫在 HTML 裡。
- `?try`（`core/app.js` 的 `TRYING`，只在網站版）：排團工具當成活動還沒開始，時間表不會變灰、沒有現在線和下一團，也不跳「加到主畫面」那一步（`core/pwa.js`）；其他照常。直接打開網址的人照舊：活動結束就變灰。改到這段時，要重新部署 `demo` 指的那個活動，線上的試玩才會跟著變。
- 陣容下面是「藝人介紹」：每組的簡介和來源（沒有簡介就寫目前沒有找到可靠的介紹資料）、官方頁列出的連結，都寫在 HTML 裡，不執行 JavaScript 也讀得到。執行 JavaScript 時這段藏起來（`@media (scripting: enabled)`，`core/lineup.js` 也會藏），改成點團名開卡片。
- 點一下或長按一組：打開一張卡片（「舞台和時間待公布」、名稱、簡介和來源），最下面一排圓形按鈕是官方頁列出的連結（Facebook、Instagram、YouTube、X、官方網站，各用自己的字樣圖示）。卡片的簡介、來源和連結直接從上面那段「藝人介紹」讀，頁面的資料（`FP_LINEUP`）只留 id、團名和英文名，同一份文字只寫一次。連結的名稱寫在 `scripts/validate.mjs` 的 `LINEUP_LINKS`。
- 每組一顆「想看」：存在這台裝置（`fp:<slug>:want`），用這組的 id（`page` 網址最後一段，官方改團名寫法也對得上）記。底部浮動條寫已標幾組。時間表公布後，排團工具第一次打開時把想看的組的場次加進「我的」（只做一次，`fp:<slug>:want-moved`），並跳一行「已把 N 組想看排進「我的」」。
- 陣容到 20 組（`LINEUP_SEARCH_MIN`）才在底部加搜尋；想看數在搜尋框上面，打字時只留搜尋框。
- 團名只在詞與詞之間換行（`word-break: keep-all`，我是機車少女不拆開）；中日韓文字和英文直接相連的（馬克SAVAGE.M），build 在交界加 `<wbr>`，從那裡換行。卡片的團名沿用格子上的寫法。頁尾連結各自不換行。
- 可以加到主畫面：跟排團工具同一份 manifest 和 App 標籤，加到主畫面的就是之後的排團工具。iPhone 上 Safari 和主畫面 App 的資料分開存，所以在 iPhone 每天第一次標想看時跳一張「先加主畫面再標想看！」卡片（Safari 顯示 `iosInstallSteps` 的 5 張步驟圖，跟排團工具共用今天的提醒次數）；電腦、Android、已在主畫面、App 內建瀏覽器都不跳。
- 頁尾寫「這是非官方的排團工具。」，連到 `/claude/`（用 Claude 做你自己的排團工具）、官方網站、隱私說明。
- 一份 `index.md`：標題、描述、相關連結，每組的名稱、簡介、來源和官方連結。HTML 用 `<link rel="alternate" type="text/markdown">` 指出，`_headers` 也在回應標頭加 `Link`。「非官方」那句只在頁面上，不寫進 `index.md`。
- 整頁捲動（不像排團工具在內層框裡捲），陣容延伸到 Safari 的工具列底下；字不能被選取、複製（搜尋框除外）。
- 首頁票券寫「已公布 N 組陣容・每年更新」，llms.txt 寫已公布幾組、時間表待公布。
- 跟排團工具一樣可以離線：同一份 service worker（`sw.js`、快取 `fp-<slug>-<版本>`），存頁面和旁邊的每個檔案（`index.md` 除外），`core/offline.js` 負責安靜更新。時間表公布後排團工具接手同一個 `sw.js`，會清掉陣容頁的快取。
- 沒有單一檔案、沒有結構化資料（日期還沒有官方文字）。

`event.json` 要有 `dataDate`、`sourceNote`、`urls.lineup`（官方陣容頁）。`rules.bioSource: "official"` 時，簡介的來源只能是那一組在官方頁上的官方網站，加上 `rules.bioOfficial` 列的第一手網站（音樂節官網、獎項的官方名單、藝人自己寫的平台頁）和 `rules.bioMedia` 列的媒體，都寫主機名稱（例如 `www.cna.com.tw`）。只有媒體時要兩個不同的網站。

更新陣容：`node scripts/lineup.mjs <slug>` 會抓官方陣容頁和每組的頁面，列出新增、消失、連結改了的組；加 `--write` 才寫入 `data/lineup.json`（新的組 `added` 記今天，已有的組照舊，用 `page` 對）並把 `dataDate` 改成今天。新的組要寫簡介時，照活動 `CLAUDE.md` 的規則寫。

時間表公布後：拿掉 `status`、`tryout` 和 `demo`，照「新增一個活動」補齊。`lineup.json` 要留著：validate 會檢查每一組都對得到時間表上的場次（名稱或英文名，忽略大小寫、空白、標點和「[JP]」這類標記）；對不上的，在 schedule.json 那一場加 `"lineup": "<id>"`（幾組同台就寫成陣列），不然那組的想看會不見。

### 先用示範排法排團（`tryout`）

陣容公布後想讓大家先玩排團時，`status` 照舊是 `"lineup"`，再加 `event.json` 的 `tryout`：`days`（`label`、`date`，不寫時段）、`stages`（格式同 `stages`）、`stagesFrom`（舞台名稱沿用哪一年）、`timesFrom`（選用，示範時間沿用 `events/` 裡哪個活動的時間表，例如 `"megaport2026"`），和 `data/tryout.json`。build 就不出陣容頁，改出排團工具（選團、撞團、抽籤、搜尋、卡片、試聽、離線都跟正式的一樣），另外：

```json
{ "id": "act-the-hu", "seq": 6, "day": 1, "stage": "SO", "n": 2, "lineup": "the-hu" }
```

- `n` 是那一欄的第幾個。**資料檔不寫任何時間**：這個 repo 是公開的，編出來的時間會被當成流出的時間表。畫面上的示範時間由 build 填（`tryoutPlanner`）：有 `timesFrom` 時，每天的時段和每一場的起訖都用那個活動同一天、同一個舞台的時間，`n` 是那一欄的第幾個時段（可以跳號，空著的留給新公布的組）；沒有 `timesFrom` 就從 `n` 算，每天 13:00 起，一場 40 分鐘。
- 團名、英文名、公布日期從 `lineup.json` 來，只寫 `lineup`（id）；幾組同台寫 `name` 和 id 的陣列；只在官方社群公布的寫 `name`、`added`，連結放 `artists.json` 的 `social`。
- 操作和正式的時間表一樣：有時間軸、每場的時間、空檔、撞團時段。只多了提示：舞台名稱正下方一行「舞台和時間尚未公布」（捲動時跟著舞台列固定）、每個舞台名稱標「暫定」、出現時間的地方（時間表、我的、搜尋、卡片）旁邊標「待公布」，第一次打開有一張說明（每個人都看一次，`fp:<slug>:onboard-tbc`）。文案寫「已公布／還沒公布」。 開了 `features.simple` 時，每個畫面只提示一次：時間表和「我的」各一行「舞台和時間尚未公布」，卡片的時間旁邊「待公布」。
- 底部多一個「陣容」分頁：新公布的在前，點團名開卡片，「想看」等於選進「我的」。頁尾和陣容頁一樣（非官方、來源、連結）。
- 標題、描述、`index.md`、不執行 JavaScript 的文字版只寫已公布的事：陣容、簡介、連結，不寫哪天、哪個舞台、幾點。沒有結構化資料。
- 示範時間是 JavaScript 畫上去的，搜尋引擎也會執行。會出現時間的容器（時間表、我的、搜尋結果、卡片、導覽與抽籤的面板）由 build 加 `data-nosnippet`，搜尋摘要就不會引用；陣容和文字版不加。沒有 `tryout` 時不會有。新增會顯示時間的容器時，在 `core/index.html` 加 `{{unquoted}}`。
- 陣容頁標過的「想看」第一次打開時加進「我的」。選好的團記著 `tbc`：時間表公布後團會留著，示範撞團的選擇和抽籤結果不留。所以 **`tryout.json` 的 `id` 和 `seq` 之後要原樣搬進 `schedule.json`**（`act-…` 的 id 可以用），`tryout.json` 留著讓 validate 檢查。
- `node scripts/lineup.mjs <slug> --write` 會把新的組排到最短的那一欄最後面（有 `timesFrom` 時是那一欄第一個空的時段，全部排滿會停下來要求加舞台）；已經在的不動。原本只在社群公布的組，官網有了會自動接上（輸出會列出來，看一下對不對）。

## 不用 JavaScript 也讀得到的頁面（`features.pages`）

工具本身是 JavaScript 畫出來的，只抓 HTML、不執行程式的讀者（搜尋引擎、連結預覽、螢幕閱讀器、幫人查資料的 AI 工具）會看到空殼。開了 `features.pages`，build 會多產生：

- 工具頁裡的文字版時間表（`#static`）。頁面送出時 `<html class="nojs">`，第一個 script 就拿掉它，所以用工具的人只看到互動版；不執行程式的讀者看到這份清單。時間表下方有一行資料來源與日期，以及「演出異動以主辦方現場公告為準」。
- 每位有簡介或平台連結的藝人一頁：`artists/<slug>/`，有演出時間（連回工具上那一團：`#show-<id>`）、介紹與來源、推薦曲目、平台連結。開頁不載入任何播放器。
- `claude/`：用 Claude 做自己版本的說明、可複製的提示（跟 README、`/claude/` 同一段，`pages.test.mjs` 會比對）、這個活動的資料 JSON（`data/schedule.json`、`data/artists.json`）的網址。
- 每頁：自己的標題與描述、canonical、`og:*` 預覽、JSON-LD（`Festival` 與每場 `MusicEvent`，時間帶 `+08:00`，performer 附已驗證的連結）、一份 `index.md`（HTML 裡用 `<link rel="alternate" type="text/markdown">` 指出，`_headers` 也在回應標頭加 `Link`）。
- `sitemap.xml`（`lastmod` 是資料日期）。

service worker 只把工具頁本身當 App；其他頁面直接走網路，不會被換成工具頁。

不做 `Accept: text/markdown` 的內容協商（同一個網址依請求回 Markdown）：每頁的 Markdown 版用 `<link rel="alternate">` 和 `Link` 標頭指出就夠了，搜尋與回答用的爬蟲抓的是 HTML。要做的話得在活動的 Worker 加程式（每次開頁都計入 Workers 額度）。等主要的搜尋爬蟲需要，或 Cloudflare 的 Markdown for Agents 在 Free 方案也能用時再考慮。（2026-10-19 決定）

## 網站與更新（PWA）

- 每個活動自己的 service worker，scope `/<slug>/`，快取名稱 `fp-<slug>-<版本>`，只清自己的舊快取。
- 版本號是 git commit（有未提交的修改時加 `-dev`），寫進 `sw.js`、頁面的 `<meta name="fp-build">` 與「關於」畫面。不用手動改版本。
- 打開時直接用手機上這一版的頁面，不等網路：同一版本的頁面不會變，網路給不了更新的東西。有沒有新版每次打開時在背景檢查（`sw.js` 變了就是新版），新版本在背景下載，App 切到背景或剛打開還沒碰畫面時才換上，不跳提示（「關於」裡看得到版本和時間表日期）。新舊檔案不會混用（下一點）。
- 下載新版時逐檔核對：build 把每個檔案的 sha256 寫進 `sw.js`，對不上就不存，等下次打開再補。發版後約一分鐘內，各地伺服器還會給舊檔，沒有核對就會新舊混用。沒變的檔案直接沿用手機裡的，已經下載好的也留著，不重抓。
- 頁面本身（`./`）不用 sha256，看 `<meta name="fp-build">` 是不是這一版：Cloudflare 每次回應都會在 HTML 裡加自己的東西，雜湊一定對不上。**其他檔案如果也被 Cloudflare 改過（例如開了自動壓縮），手機就永遠收不到新版**，所以發版後要比對線上檔案和本機 build 是否相同。
- 存頁面時要帶 `Accept: text/html`（`core/sw.template.js`）：Cloudflare 只在這種請求加上流量統計，少了它，第一次之後從手機打開的都不會算到（2026-12-26 前就是這樣，之前的數字偏低）。新版自動換上時的重新載入也會算一次。
- `features.simple` 的活動不預先下載 `icon-512.png` 和 `a2hs/` 步驟圖（只有安裝時、在瀏覽器裡才用到）。
- 主畫面版（`core/pwa.js`，`features.simple`）：每次打開請手機保留資料（`navigator.storage.persist()`，瀏覽器裡不問，有的會跳視窗）；第一次打開、檔案都存好後提示「可以離線用了」，有說明卡片就等它關掉。
- 選好的團存在 `localStorage` 的 `fp:<slug>:picks`。**改這個格式一定要寫遷移**，更新不能讓任何人選好的團消失。
- **改到資料流向就同一次更新說明**：儲存位置、對外請求、cookie、流量統計、第三方嵌入有任何改變時，同一次修改要更新 `scripts/lib/copy.mjs`（時間表下方的特色與常見問題、FAQPage 結構化資料）、`core/i18n.js` 的英文、`core/i18n.ja.js` 的日文、`site/privacy.html`（隱私說明頁）和 `site/llms.txt` 的「特色」。這些文字每一句都要跟程式實際的行為一致。
- 頁面只能載入自己網域的檔案：不放任何第三方字型、分析碼或 CDN。例外：Cloudflare Web Analytics（`static.cloudflareinsights.com` 的 beacon 與它送回資料的請求）。那是 Cloudflare 在邊緣加進頁面的，repo 裡不放這段程式；Cloudflare 同網域的 `/cdn-cgi/` 也允許。

## 部署與版本

每個活動部署在 `chiparashi.tw/<slug>/`，Worker 名稱 `fp-<slug>`，用 `.github/workflows/deploy.yml` 手動部署。

- 發版時打 tag `<slug>@<版本>`（例如 `vagabond2026@1.0.0`），並在 `events/<slug>/CHANGELOG.md` 記錄。
- `events/<slug>/artifact/index.html` 要跟該版本實際發佈的 artifact 一致。重新發佈 artifact 時才用 `node scripts/build.mjs <slug> --release-artifact` 更新它。
- 部署一個活動只動那個活動，不要順手部署別的活動。
- 首頁自動部署：推上 main 的修改只要動到 `site/`、任何活動的 `event.json` 或首頁用到的 build 程式，`.github/workflows/site.yml` 就會先檢查所有活動的資料、跑測試，再只部署首頁。也可以手動執行，或在 `deploy.yml` 選 `site`。首頁沒有版本 tag，內容跟著 `events/` 走。
- `.github/workflows/pages.yml` 給別人複製出去的 repo 用：推上 `events/<slug>/timetable.json` 就檢查、建置，放到他自己的 GitHub Pages。在這個 repo 不會跑；反過來 `deploy.yml`、`site.yml` 只在這個 repo 跑。
- 活動只手動部署。任何拿得到部署 token 的 workflow 都不能用 `pull_request`、`pull_request_target` 觸發（`site.test.mjs` 會檢查）。
- 活動搬到別處（例如上一屆換回舊網站）時，在 `event.json` 的 `urls.archive` 寫新網址：首頁照樣列出它的票券，但根網域的 sitemap 不再列它，llms.txt 改連到 `urls.archive`。

## 畫面相關的修改

改到畫面（`core/`、主題、文案）時，除了 `npm test`，還要用 `node scripts/serve.mjs` 在手機寬度實際操作過受影響的流程，正反兩種情境都要看。

- 看得出能點的東西（卡片、列表項、按鈕）不加「前往」、箭頭或「點這裡」之類的提示；文字只說會發生什麼（例如「選這場」）。只有文字、沒有底色的入口要加底線，不然看不出能點。
- 卡片和面板加 `touch-action: manipulation`：連點「下一步」時 iPhone 才不會放大整頁。會捲動的卡片，底部留白放在最後一塊內容裡，不放在卡片自己的 padding（內容只多一點點時 Safari 不會捲）。
- 斷行、鍵盤、連點、橫放都要在 iOS 模擬器看過；電腦的瀏覽器看不出來。
- 畫面文字不把表演者叫成「團」（可能是一個人）：用「這場」「演出」「組」，時間重疊叫「撞場」。「排團」和「撞團抽籤」照舊（`tests/wording.test.mjs` 會檢查）。
- 不顯示捲軸。
- iPhone 主畫面版的頁面畫到狀態列底下（`black-translucent`），不要在狀態列下方墊單色條：頁首從螢幕最上緣開始、用頁面底色（iOS 依頁面底色畫狀態列底下那一區，兩者才接得起來），自己加 `safe-area-inset-top`；頁首不要用 sticky／fixed（iOS 26 會在上面疊一層模糊，字標會糊掉）；不要在整頁外圍加內距。
- iOS 27 主畫面版在 `black-translucent` 下，系統會在畫面上方疊一層霧（圖片放大時最明顯）。實測只有 `default` 狀態列加不透明的固定頂條去得掉，但內容就畫不到狀態列底下，已安裝的人也要刪掉重加才生效，所以維持現狀。
- 手機橫放時，時間表貼齊螢幕左右兩邊：左邊安全區給時間軸和格線，右邊安全區給最後一個舞台的底色，文字和演出卡都避開動態島。`features.simple` 的活動只在動態島那一側留空間：app.js 在 `<html>` 標 `data-island="left|right"`，另一側貼邊。橫放的改動要用加到主畫面的版本，動態島在左、在右都看過。
- 頁首按鈕 44pt（Apple 的最小觸控尺寸）。看得懂才有用的次要文字（空檔、來源、說明）至少 13px、用 `--muted`；`--faint` 只給刻意淡化的東西（例如已結束的演出）。
- 節日當天的「演出中」和「下一團」是同一條膠囊：上一行演出中、下一行下一團，點一下帶到下一團（沒有下一團才帶到演出中）。
- 常用操作都放在底部的 dock（拇指範圍）：各天的分頁、我的、搜尋；頁首只放品牌、日期地點與深淺色切換。dock 懸浮在 Home 橫條上方，內容延伸到螢幕底；可捲動的內容底部要留 `--dock-space`（app.js 會依 dock 實際高度更新）。
- 文字不能被切掉或變成「…」：列表改換行；時間表格子由 `fitBlocks()` 逐步縮小字級。`tests/e2e.test.mjs` 會在 390／375／320px 檢查。
- 不用浮動角標（容易被切掉），數量直接寫進文字。
- 不放 × 按鈕：卡片點外面關（保留只給螢幕閱讀器的關閉鈕）；移除在卡片裡做（點列表上的團就開卡片）。
- 在「關於」連點版本號 5 次會顯示螢幕與 viewport 數字，用來在真機上查版面問題。

## 待辦（core）

- 無障礙：面板（關於、隱私說明、抽籤、導覽）、地圖頁和藝人卡片打開時，Tab 鍵焦點會跑到被遮住的頁面（宣告了 `aria-modal`，焦點卻沒有留在裡面；WCAG 2.4.3）。要讓 Tab 只在打開的那一層循環，關掉後回到原本的按鈕。
- 無障礙：時間表上的藝人卡片只能長按或滑鼠右鍵打開，鍵盤使用者要先加進「我的」、再從「我的」點開（WCAG 2.1.1）。要給時間表上的團一個打開卡片的按鍵。

## Commit

Commitizen 格式 `type(scope): subject`，subject 用英文、小寫、不加句號，不寫 body。這個專案沒有 ClickUp 卡，不加 `CU-` 後綴。
