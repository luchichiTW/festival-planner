---
name: stream-preview
description: 幫藝人補上長按卡片裡的試聽（Spotify、Apple Music、YouTube 播放器）：找出每位藝人在各平台的正確帳號，核對後寫進 artists.json 的 embeds。使用者說「補試聽」「加音樂預覽」「卡片要能聽歌」「這組沒有播放器」「試聽放錯人」，或有新陣容要補播放器時使用。只改介紹文字、連結或時間表時不用。
---

# 卡片裡的試聽

長按任一演出打開卡片，上面的播放器來自 `events/<slug>/data/artists.json` 每位藝人的 `embeds`，由 `core/embed.js` 顯示。播放器打開卡片才載入，離線不顯示。活動要在 `event.json` 開 `features.embeds`。

## 每個平台放什麼

| 平台 | `embeds` 的鍵 | 放什麼 |
| --- | --- | --- |
| Spotify | `spotify` | 整個藝人（22 碼藝人 ID），會自己播熱門歌曲，出新歌不用改 |
| Apple Music | `appleMusic` | 最新的專輯；沒有專輯才放 EP 或單曲。不放伴奏版、原聲帶 |
| YouTube | `youtube` | 官方頻道上觀看最多的官方 MV。歌迷頻道不算 |

`links` 同時放藝人頁（`spotify`、`apple`、`youtube`），格式見根目錄 CLAUDE.md。官方頁已經列了 YouTube 頻道的，不重複放。

活動開了 `rules.picks`（每個平台一首推薦曲、附理由和來源）的，照那個活動 CLAUDE.md 的「推薦曲目」做，不用這裡的規則。

## 步驟（一次一組，審核過才寫入）

1. **看還缺哪些**：`node scripts/find-embeds.mjs <slug> --list`。使用者沒指定就從新公布的開始，一次挑一組。
2. **找 Spotify 藝人 ID**。Spotify 沒有公開搜尋：有 Spotify 連接器就用它查，沒有就到 open.spotify.com 搜尋，ID 是藝人頁網址最後一段。寫成 JSON 檔 `{ "<artists.json 裡的名字>": "<藝人 ID>" }`，放在不進 commit 的地方。同名的有好幾個時挑有歌的那個，猜錯會在下一步被歌名擋下來。
3. **查並核對，先不寫入**：`node scripts/find-embeds.mjs <slug> --spotify <檔案> --only "<名字>"`。它拿各平台的歌名互相比對，有兩首以上相同才算同一個人；和官方列的 YouTube 頻道比，一首就算。「對不上」的要另外找到一項佐證：
   - 平台上的合作曲連到同一個藝人。
   - 平台上的名字和官方公布的帳號一樣。
   - 還是不確定就不放。致敬團、只為這次演出組的團通常沒有自己的帳號，不要放被致敬的那個團。
4. **給使用者審核**：列出每個平台放什麼（藝人、專輯、影片的名稱和可以點的連結）和核對依據，問要不要放。沒有明確同意就不寫。要換專輯或影片就換，換完再給看一次。
5. **寫入**：同一個指令加 `--write`（一次只能寫一組），或照審核結果手動改 `artists.json`。
6. **檢查**：`node scripts/check-embeds.mjs <slug>`（✗ 不能上，! 要看過）、`node scripts/validate.mjs <slug>`、`npm test`。
7. **實際打開卡片**：`node scripts/build.mjs <slug>`、`node scripts/serve.mjs`，長按這一組，每個平台切一次，確認是對的人、放得出聲音。
8. 記在活動的 `CHANGELOG.md`。示範排法（`tryout`）的畫面上，有 `embeds` 的組會自動標「♫」，不用另外設定。

## 不要做

- 不自己拼 ID，不放搜尋結果頁。
- 不放藝人照片。播放器裡的封面由平台自己顯示，不要另存。
- 不因為名字一樣就當成同一個人。
