# festival-planner

音樂祭排團工具。看時間表、選想看的演出、時間撞到時抽籤決定，活動當天會標出現在時間和下一場。加到手機主畫面之後，現場沒有訊號也能開。

所有活動列在 https://chiparashi.tw/ 。

| 活動 | 網址 |
| --- | --- |
| 大港開唱 2027（陣容陸續公布，時間表待公布） | https://chiparashi.tw/megaport2027/ |
| 浪人祭 2026（11/7–8，臺南，已結束） | https://chiparashi.tw/vagabond2026/ |
| 大港開唱 2026（3/21–22，高雄，已結束） | https://luchichitw.github.io/megaport2026/index.html （舊版） |

非官方工具。演出異動以主辦方現場公告為準。

## 自己做一個

想幫別的音樂祭做一份，有兩條路：

### 用 Claude 做成 artifact（不用架網站）

把下面這段貼給 Claude，再附上你要做的音樂祭的官方時間表圖片，「（活動名稱）」換成那個音樂祭。做法、會用到的檔案和資料格式都在 https://chiparashi.tw/claude/ 。

```
請讀 https://chiparashi.tw/claude/ ，照上面的做法，幫我做一個音樂祭排團工具的 artifact：
1. 用那頁連到的單檔（https://raw.githubusercontent.com/luchichiTW/festival-planner/main/events/vagabond2026/artifact/index.html）當起點，保留時間表、「我的」（選好的演出）、撞團抽籤、搜尋與藝人介紹這些功能。
2. 把活動換成「（活動名稱）」，時間表照我附上的官方時間表圖片逐格轉，格式跟 https://chiparashi.tw/vagabond2026/data/schedule.json 一樣。
3. 發佈成 artifact，開 db 和 user 能力，讓每個人選的演出存在自己的帳號裡。
4. 資料照那頁的「規則」：只放官方公布的，簡介用自己的話寫並附來源，不放藝人照片，查不到就留空。
```

想自己動手：下載 [浪人祭 2026 的單檔版本](events/vagabond2026/artifact/index.html)，照 [artifact/README.md](events/vagabond2026/artifact/README.md) 請 Claude 發成你自己的 artifact。

### Fork 這個 repo，做成網站

1. Fork 之後照 [CLAUDE.md](CLAUDE.md) 的「新增一個活動」建資料夾。檔案結構可以照 `events/vagabond2026/`，但它的 `CLAUDE.md` 不要照抄，規則看下一步。
2. 資料怎麼轉、簡介和連結怎麼查證，照「每個活動都適用的規則」。用 Claude Code 打開 repo 並信任資料夾，規則、skill（`.claude/skills/`）和 hook 會自動套用；不用 Claude 的話，下面的檢查一樣會擋。
3. 在電腦上確認：

   ```bash
   node scripts/validate.mjs <slug>
   npm test
   node scripts/build.mjs <slug>
   node scripts/serve.mjs
   ```

   打開 `http://localhost:8787/<slug>/`。只需要 Node 26 以上，不用安裝任何套件。
4. `dist/<slug>/` 是純靜態檔案，可以放到任何靜態網站服務。網址的路徑要跟活動代號一樣（`/<slug>/`）。

詳細的結構、資料格式和規則見 [CLAUDE.md](CLAUDE.md)。

## 授權

程式碼採 MIT 授權。活動資料、字型與各音樂祭的名稱商標另有說明，見 [LICENSE](LICENSE)。
