# 大港開唱 2027（megaport2027）

- 狀態：陣容公布、時間表還沒（`event.json` 的 `"status": "lineup"` 加 `tryout`），網站是排團工具的示範排法，見根目錄 [CLAUDE.md](../../CLAUDE.md)「先用示範排法排團」
- 網站：https://chiparashi.tw/megaport2027/
- 日期：3/20、3/21（六、日），高雄駁二。哪一組在哪天、哪個舞台、幾點都還沒公布，所以不加結構化資料
- 示範排法的舞台沿用 2026 年、音樂祭門票看得到的 6 個：南霸天、海龍王、女神龍、海波浪、卡魔麥、藍寶石。免費的（出頭天、青春夢、小港祭、大樹下）和另外買票的大雄丸不放
- 圖示和舞台顏色沿用 2026（`events/megaport2026/`）。畫面是 2027 自己的（`assets/event.css`、`event.json` 的 `theme`、`features.simple`），換成正式時間表也照用：
  - 用起來像照 Apple 規範做的 App，清單像音樂 App：系統字體、最小 11px、可以按的範圍 44px、大標題；列和列之間用細線，不做一張一張的卡。
  - 每個畫面同一個背景色，淺色、深色各一個（白、黑），不隨時間或舞台變。沒有光暈、外框、角標、裝飾用的圖案。表情符號只留抽籤按鈕的 🎲、抽完的「好👌🏻」，和離開教學時問的「不看了嗎🥹」。漸層只有字標「大港開唱」：保留原本的紅→橘→黃（#FF6B6B、#F4A261、#FFD93D），分享預覽圖的大字和首頁票券的活動名稱也用原本的顏色。
  - **舞台的顏色只代表那個舞台，而且面積要小**：時間表舞台名稱前的小方塊、「我的」、搜尋和卡片上的舞台標籤、選了的演出、選取的勾。舞台不自己加圖案或旗子。其他只有黑、白、灰。亮色從 `stages[].color` 算出來（`--pick`），上面放黑字，對比 8 以上。
  - 選了的演出除了上色還有勾，不只靠顏色分辨。
  - **字標以外不用大港的橘色**，免得被當成官方網站。唯一的例外是「舞台和時間尚未公布」：橘色膠囊，要一眼看到；在時間表上是浮著的，不佔一整列，左右照樣看得到演出。
  - 浮在畫面上的東西（底部列、卡片、抽籤等面板、搜尋）是液態玻璃，透得到後面的顏色，字要看得清楚；頁面和清單不用玻璃。使用者開了「減少透明度」或「增加對比」就換成不透明。深色的底部列是平的半透明深灰，沒有反光。
  - 時間表一格先寫開始時間，再寫名稱，靠左。左邊不放整條底色：左右滑時舞台延伸到螢幕邊緣，時間浮在上面、底色淡；舞台名稱不能在左邊被切掉。直向手機一欄是螢幕寬的 28%（至少 96px），右邊看得到下一個舞台的一部分。
  - 陣容一列一組：名稱、簡介的第一句、右邊的圓圈標記想看。英文版、日文版用 `bioEn`、`bioJa` 的第一句。
  - 日文頁的名稱照大港官網的日文頁：舞台用中文名，表演者用官方英文名，沒有的用原文。
  - 「我的」一列是時間、名稱、舞台標籤和長度。撞場的幾組放在同一塊灰底裡，點一列選一組，選完還是都看得到，可以改。
  - 長按演出的卡片在畫面中間彈出，不從底部升起，卡片不上舞台的顏色。最上面是名稱、舞台標籤和時間、按鈕；按鈕只有「加入我的」和「移除」，文字一律一行。撞場時卡片只提醒，不在這裡決定：要去哪一組只在「我的」選或抽。打開後不跳動：切換表演者、播放器、加入或移出，卡片和按鈕都留在原位（app.js `holdCard`、embed.js `steady`）。抽籤等面板由下往上升起，往下拉就關。
- 共通結構、指令與部署見根目錄的 [CLAUDE.md](../../CLAUDE.md)

## 來源

| 資料 | 來源 | 這裡 |
| --- | --- | --- |
| 只在 Instagram 公布的組 | 官方 Instagram 貼文（第七波：https://www.instagram.com/p/DhRuCgjkVBf/ ，2026/12/23；第八波：https://www.instagram.com/p/Dhjvnf3iLmW/ ，2026/12/30）。程式不能讀 Instagram，每天的檢查改看主辦的新聞稿（benlinmarketing.com 刊出全文，裡面有完整名單），會比 Instagram 晚，可能晚好幾天 | `data/tryout.json` 的 `name`、`added`；貼文標的帳號放 `artists.json` 的 `social`。官網有了就由 `lineup.mjs` 接上 |
| 示範排法 | 哪一組在哪個舞台是自己排的，固定打散一次；時段是 2026 年同一個舞台的真實時間（`timesFrom`），操作起來才接近正式的 | `data/tryout.json` |
| 陣容與順序 | 官網「所有藝人」頁（`event.json` 的 `urls.lineup`） | `data/lineup.json`（官網順序；`added` 是這組第一次出現在官網的日期，頁面照它排，新公布的在前） |
| 官方英文名 | 每組在官網的英文頁（`/en/portfolio-item/…`）標題 | `lineup.json` 的 `en` |
| 連結 | 每組在官網的頁面上的按鈕：FACEBOOK、INSTAGRAM、YOUTUBE、X、OFFICIAL | `lineup.json` 的 `links` |
| 試聽 | Spotify、Apple Music、YouTube 上這組自己的帳號，用平台給程式用的查詢加人工核對（`.claude/skills/stream-preview`） | `data/artists.json` 的 `embeds`、`links` |
| 指南 | Chi 的原稿 `lessons.json`（同一個格式）。五組一波，只拿新的，每一句對過來源，不合規則或對不上的改寫（`.claude/skills/artist-guide`）；影片用 `check-embeds.mjs` 核對是官方頻道、可以嵌入 | `data/guides.json`，英文和日文在 `data/guides.en.json`、`data/guides.ja.json` |
| 簡介 | 這一組自己的官網、大港官網上這一組的頁面、獎項的官方名單，再看媒體（中央社、公視、VERSE 等，或表演者自己國家的權威媒體）；標明不能用的網站（街聲、吹音樂、風傳媒等，清單在 `scripts/lib/sources.mjs`）不用；順序照 `.claude/skills/stream-preview` 的「來源」 | `data/artists.json` 的 `bio`，`sources` 是用到的那幾頁 |

## 資料規則

- **社群與官方網站的連結只放官方列出的**。試聽另外找，照 `.claude/skills/stream-preview` 一次一組，核對後給 Chi 審核才放；確認不了就不放（陰式搖滾 Radiohand 是致敬團、黑狼找到就放回去那卡西沒有自己的帳號，2026/12/23 都沒有）。官方寫 `http://` 的連結，https 打得開才改用 https，打不開就先不放。
- 不放圖、簡介用自己的話、不確定就不寫：照根目錄「每個活動都適用的規則」。場地圖和時間表原圖從官網載入，見下方「時間表公布後」。
- 簡介寫什麼、怎麼核對，照 `.claude/skills/stream-preview` 的「簡介」：這是誰、簡單背景、有得獎就寫，查不到就留空；寫完跑 `node scripts/check-bios.mjs megaport2027`。
- 寫簡介前，每一句都要能對到來源頁上的原文；validate 只收這組的官方網站、`rules.bioOfficial`（第一手）和 `rules.bioMedia`（媒體）列的網站；只有媒體時要兩個不同的網站。

## 每天更新

1. `node scripts/lineup.mjs megaport2027`：沒有變動就結束。
2. 有新增或改動：`node scripts/lineup.mjs megaport2027 --write`（新的組 `added` 記今天，並排進示範排法，備份連結的編號記進 `data/codes.json`；手動加的組要自己跑 `node scripts/codes.mjs megaport2027 --write`），新的組照上面的規則寫簡介，`node scripts/validate.mjs megaport2027`、`npm test`。
3. 做預覽給 Chi 看，Chi 說發版才部署（只換內容，部署後跟 chiparashi session 回報）。

## 分享預覽圖

`assets/og-image.png`（2400×1260，1200×630 的兩倍，小字才不會糊）。四周留 60px，黑底，沒有光暈。左邊「大港開唱 2027」用字標的漸層，其他字是灰的。左邊「大港開唱 2027」大字、「排團工具」、「撞團幫你抽籤・免登入・離線可用」；右邊兩支一樣大的 iPhone（照實機比例）：後面橫的是時間表，前面直的是「我的」（有一組撞場）。畫面是示範排法，右下角寫「手機畫面為示意，舞台與時間以官方公布為準」。

## 時間表公布後

1. 照 `events/megaport2026/` 的做法轉時間表（資料規則見 [megaport2026 的 CLAUDE.md](../megaport2026/CLAUDE.md)），放進 `data/schedule.json`，每一場的 `id`、`seq` 沿用 `data/tryout.json`（新的場次從 `data/codes.json` 沒用過的號碼接下去，再跑 `node scripts/codes.mjs megaport2027 --write`）（大家先選好的團靠它留著）；簡介沿用這裡的規則，不改回照貼官方原文。
2. `event.json` 補 `days`（`start` 至少比第一場早 10 分鐘，舞台名稱下緣有一小段漸層）、`stages`、`subtitle` 等，拿掉 `status`、`tryout`、`urls.lineup`。`data/lineup.json` 和 `data/tryout.json` 留著：大家在陣容頁標的「想看」要靠它換成選好的團，`node scripts/validate.mjs megaport2027` 會列出對不上場次的組，在那一場加 `"lineup": "<id>"`。
3. 「陣容」分頁跟著 `tryout` 一起消失，不改成別的分頁。場地圖和官方時間表原圖照根目錄 CLAUDE.md 的「官方圖不存進來」：`data/venue.json` 的 `images` 填官網上的圖片網址，`links` 填官網那幾頁（寫法照 megaport2026），底部列多一個圓鈕，打開直接是場地圖，下面切換其他張，打開過一次就留在手機，沒網路也能看。放之前再讀一次官網，看有沒有寫圖片不能用；隱私權頁同時補上：打開地圖會連到大港官網，並把圖存在這支手機。官方公布前不放。
4. 分享預覽圖換成 2027 真正的時間表，拿掉「示意」那行；標題改成「大港開唱 2027 時間表・排團工具」。
5. 照根目錄 CLAUDE.md「新增一個活動」的檢查與測試做完再部署；再部署一次 `site`，首頁的票券才會換成日期與倒數。
