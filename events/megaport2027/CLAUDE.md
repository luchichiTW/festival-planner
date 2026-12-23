# 大港開唱 2027（megaport2027）

- 狀態：陣容公布、時間表還沒（`event.json` 的 `"status": "lineup"` 加 `tryout`），網站是排團工具的示範排法，見根目錄 [CLAUDE.md](../../CLAUDE.md)「先用示範排法排團」
- 網站：https://chiparashi.tw/megaport2027/
- 日期：3/20、3/21（六、日），高雄駁二。哪一組在哪天、哪個舞台、幾點都還沒公布，所以不加結構化資料
- 示範排法的舞台沿用 2026 年、音樂祭門票看得到的 6 個：南霸天、海龍王、女神龍、海波浪、卡魔麥、藍寶石。免費的（出頭天、青春夢、小港祭、大樹下）和另外買票的大雄丸不放
- 圖示和舞台顏色沿用 2026（`events/megaport2026/`）。畫面是 2027 自己的（`assets/event.css`、`event.json` 的 `theme`、`features.simple`），換成正式時間表也照用：
  - 用起來像照 Apple 規範做的 App：系統字體、最小 11px、可以按的範圍 44px、大標題、分組清單；抽籤等面板由下往上升起，往下拉就關。
  - 長按演出的卡片在畫面中間彈出，不從底部升起。打開後不跳動：切換表演者、播放器、加入或移出，卡片和按鈕都留在原位（app.js `holdCard`、embed.js `steady`）。卡片按鈕高 40px，可按範圍 44px。
  - 時間表左邊不放整條底色：左右滑時舞台延伸到螢幕邊緣，時間浮在上面、底色淡；舞台名稱不能在左邊被切掉。直向手機一欄是螢幕寬的四分之一，滑到底剛好四欄。
  - 簡單乾淨，不放過多資訊。沒有漸層、光暈、外框、角標、裝飾用的表情符號（抽籤按鈕的 🎲 和「接受結果 ✓」是去年大港撞團的文字，照舊）。漸層唯一的例外是字標「大港開唱」：保留原本的紅→橘→黃漸層（#FF6B6B、#F4A261、#FFD93D），分享預覽圖的大字和首頁票券的團名也用原本的顏色。
  - **字標以外不用大港的橘色**，免得被當成官方網站。舞台的顏色只代表那個舞台：底色一整條、選了的團用同一個顏色的亮色配黑字；按鈕和其他地方只有黑、白、灰。
  - 三種舞台色都從 `stages[].color` 算出來（`--strip`、`--pick`、`--name`），文字對比都在 4.5 以上，換舞台顏色時重量一次。
  - 深色的底部列是平的半透明深灰，沒有反光。
- 共通結構、指令與部署見根目錄的 [CLAUDE.md](../../CLAUDE.md)

## 來源

| 資料 | 來源 | 這裡 |
| --- | --- | --- |
| 只在 Instagram 公布的組 | 官方 Instagram 貼文（第七波：https://www.instagram.com/p/DhRuCgjkVBf/ ，2026/12/23） | `data/tryout.json` 的 `name`、`added`；貼文標的帳號放 `artists.json` 的 `social`。官網有了就由 `lineup.mjs` 接上 |
| 示範排法 | 自己排的，固定打散一次 | `data/tryout.json` |
| 陣容與順序 | 官網「所有藝人」頁（`event.json` 的 `urls.lineup`） | `data/lineup.json`（官網順序；`added` 是這組第一次出現在官網的日期，頁面照它排，新公布的在前） |
| 官方英文名 | 每組在官網的英文頁（`/en/portfolio-item/…`）標題 | `lineup.json` 的 `en` |
| 連結 | 每組在官網的頁面上的按鈕：FACEBOOK、INSTAGRAM、YOUTUBE、X、OFFICIAL | `lineup.json` 的 `links` |
| 試聽 | Spotify、Apple Music、YouTube 上這組自己的帳號，用歌名互相核對（`.claude/skills/stream-preview`） | `data/artists.json` 的 `embeds`、`links` |
| 簡介 | 先看那一組自己的官方網站（官網頁上的 OFFICIAL 連結）的簡介頁；沒有官網或官網沒寫，再看 Blow 吹音樂（blow.streetvoice.com）的專訪或報導 | `data/artists.json` 的 `bio`，`sources` 是用到的那幾頁 |

## 資料規則

- **社群與官方網站的連結只放官方列出的**。試聽另外找，照 `.claude/skills/stream-preview` 一次一組，核對後給 Chi 審核才放；確認不了就不放（陰式搖滾 Radiohand 是致敬團、黑狼找到就放回去那卡西沒有自己的帳號，2026/12/23 都沒有）。官方寫 `http://` 的連結，https 打得開才改用 https，打不開就先不放。
- **不放圖**：藝人照片、官網的「演出確認」宣傳圖都不放（照片的權利在攝影師或唱片公司，宣傳圖上還有主辦與贊助商的標誌）。真的要放，要先有主辦方的書面同意，而且一律做成 WebP、跟著 PWA 版本的快取更新或移除。
- **簡介用自己的話寫事實，不抄句子**：官網、藝人官網或吹音樂的文字都不整段放進來，也不逐句換字改寫（文章受著作權保護，事實不受）。只寫來源頁明確寫出的事實（成軍年份、地方、成員、代表作與年份、重要經歷），一到兩句，簡單就好。吹音樂文章裡記者的評論、形容詞不算事實，不寫；舊文章寫的成員或狀態可能已經變了，用最新的那篇。
- **不確定就不寫**：頁面沒寫清楚、要推算、宣傳用語（最、唯一、破紀錄、串流次數）都不寫。日期寫法有歧義（例如 11/03/2004）只寫年份。官網沒有簡介頁或沒有官方網站的組，簡介留空（卡片顯示「目前沒有找到可靠的介紹資料」）。
- 寫簡介前，每一句都要能對到來源頁上的原文；`rules.bioSource: "official"` 加上 `rules.bioMedia: ["blow.streetvoice.com"]`，validate 只收這組的官方網站和吹音樂當來源。
- 作品名照官網寫法，放在《》或〈〉裡；作品有台灣通用譯名時用譯名（例如《進擊的巨人》）。

## 每天更新

1. `node scripts/lineup.mjs megaport2027`：沒有變動就結束。
2. 有新增或改動：`node scripts/lineup.mjs megaport2027 --write`（新的組 `added` 記今天，並排進示範排法），新的組照上面的規則寫簡介（先官網、再吹音樂），`node scripts/validate.mjs megaport2027`、`npm test`。
3. 做預覽給 Chi 看，Chi 說發版才部署（只換內容，部署後跟 chiparashi session 回報）。

## 分享預覽圖

`assets/og-image.png`（2400×1260，1200×630 的兩倍，小字才不會糊）。四周留 60px，黑底，沒有光暈。左邊「大港開唱 2027」用字標的漸層，其他字是灰的。左邊「大港開唱 2027」大字、「排團工具」、「撞團幫你抽籤・免登入・離線可用」；右邊兩支一樣大的 iPhone（照實機比例）：後面橫的是時間表，前面直的是選好的團（有撞團）。畫面是示範排法，右下角寫「手機畫面為示意，舞台與時間以官方公布為準」。

## 時間表公布後

1. 照 `events/megaport2026/` 的做法轉時間表（資料規則見 [megaport2026 的 CLAUDE.md](../megaport2026/CLAUDE.md)），放進 `data/schedule.json`，每一場的 `id`、`seq` 沿用 `data/tryout.json`（大家先選好的團靠它留著）；簡介沿用這裡的規則，不改回照貼官方原文。
2. `event.json` 補 `days`（`start` 至少比第一場早 10 分鐘，舞台名稱下緣有一小段漸層）、`stages`、`subtitle` 等，拿掉 `status`、`tryout`、`urls.lineup`。`data/lineup.json` 和 `data/tryout.json` 留著：大家在陣容頁標的「想看」要靠它換成選好的團，`node scripts/validate.mjs megaport2027` 會列出對不上場次的組，在那一場加 `"lineup": "<id>"`。
3. 分享預覽圖換成 2027 真正的時間表，拿掉「示意」那行；標題改成「大港開唱 2027 時間表・排團工具」。
4. 照根目錄 CLAUDE.md「新增一個活動」的檢查與測試做完再部署；再部署一次 `site`，首頁的票券才會換成日期與倒數。
