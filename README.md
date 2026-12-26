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

有官方時間表的圖就能做。AI 只負責把圖讀成資料，網站由這個 repo 的程式檢查過才產生，樣子和大港開唱 2027 那套一樣：時間表、「我的」、撞場抽籤、活動當天的下一場。英文說明在 https://chiparashi.tw/claude/ 。

先準備：

- 官方時間表的圖片，越大張越好。
- 官方公布的演出者文字名單。有這份，名稱讀錯一個字也會被擋下來。

### 只有 Claude

做好的是你的 Claude 帳號裡的一個 artifact，有網路才打得開；免費方案可能存不住選好的演出。把圖附給 Claude，貼上這段：

```
請讀 https://chiparashi.tw/claude/ ，用那裡的公開程式幫我做一個音樂祭排團工具。
活動：（活動名稱、日期、地點）
官方時間表的圖片我附上了。
官方公布的演出者文字名單：（貼在這裡；沒有就刪掉這一行）

1. 用 git clone --depth 1 https://github.com/luchichiTW/festival-planner 下載，照 README「自己做一個」的「給 AI 的步驟」一步一步做。不要自己寫網頁，也不要改程式。
2. 圖要讀兩次，第二次由沒看過第一次結果的 AI 讀。看不清楚的地方直接問我，不要猜。
3. 檢查通過後，把 dist-artifact/ 裡的 index.html 原樣做成 artifact，開 db 和 user 能力，讓選好的演出存在我的帳號裡。
4. 最後把程式列出的「請把這幾點原樣告訴使用者」告訴我。
```

### 有 GitHub 帳號

做好的是你自己的網址，加到手機主畫面後，沒有網路也能開。

1. 打開 https://github.com/luchichiTW/festival-planner ，按「Use this template」→「Create a new repository」，選 Public。沒有這個按鈕就按「Fork」。
2. 在你的 repo 打開 Settings → Pages，Source 選「GitHub Actions」。用 Fork 的話，再到 Actions 頁按一次啟用。
3. 用 Claude Code 打開你的 repo，把時間表的圖檔放進資料夾，貼上下面這段。

```
請照這個 repo 的 README「自己做一個」的「給 AI 的步驟」，幫我做一個音樂祭排團工具。
活動：（活動名稱、日期、地點）
官方時間表的圖片我附上了。
官方公布的演出者文字名單：（貼在這裡；沒有就刪掉這一行）

1. 一步一步做，不要自己寫網頁，也不要改程式。
2. 圖要讀兩次，第二次由沒看過第一次結果的 AI 讀。看不清楚的地方直接問我，不要猜。
3. 檢查通過後，把 events/ 裡新的資料夾 commit，push 到 main。等 GitHub Actions 的「Pages」跑完，把網址給我。
4. 最後把程式列出的「請把這幾點原樣告訴使用者」告訴我。
```

### 給 AI 的步驟

網站由程式產生。**不要自己寫網頁，不要改 `core/` 和 `scripts/`，產生出來的檔案也不要手動改。** 需要 Node 20 以上和 Python 的 Pillow，不用安裝其他套件。

1. **切開放大。** 圖要是檔案才切得開；只貼在對話裡、找不到檔案時，請使用者把圖檔放進資料夾。先看整張圖，找出每個舞台的左右位置，每張圖都切，一個範圍一個舞台：

   ```bash
   python3 scripts/crop.py day1.png
   python3 scripts/crop.py day1.png 88-266 266-444
   ```

   第一行印出圖的大小，第二行把放大的圖存在 `crops/`。
2. **第一次讀。** 名稱從放大的圖讀，不要從整張圖讀。先數每天每個舞台有幾格，再逐格寫，存成 `timetable.json`（寫法在下面）。
3. **檢查，拿到第二次讀的說明。**

   ```bash
   node scripts/new-event.mjs timetable.json
   ```

   沒過會列出是哪裡不對。過了會印出一段文字，交給**沒看過第一次結果的 AI** 再讀一次：開新的子代理，或請使用者開新對話。不要自己抄一份。
4. **兩次比對，產生網站。**

   ```bash
   node scripts/new-event.mjs timetable.json second.json
   ```

   兩次不一樣的，只會說是哪一格。放大那一格再看圖，把看錯的那一份改對，再跑一次：

   ```bash
   python3 scripts/crop.py day1.png 620,700,800,860 --zoom 6
   ```

   **看不出來就問使用者，不要為了通過直接改成一樣。** 不一樣的很多時，是圖太小或太糊，先請使用者給大一點的圖。
5. 通過後，網站在 `dist/<slug>/`，單一檔案在 `dist-artifact/<slug>/index.html`。資料已經檢查過，不用再跑 `npm test`。把程式列出的那幾點原樣告訴使用者。

`timetable.json`：

```json
{
  "slug": "myfest2027",
  "name": "活動名稱 2027",
  "place": "地點",
  "dates": ["2027-05-01", "2027-05-02"],
  "images": ["day1.png", "day2.png"],
  "stages": ["舞台一", "舞台二"],
  "counts": [{ "day": 1, "stage": "舞台一", "n": 7 }],
  "names": ["官方名單上的演出者"],
  "shows": [
    { "day": 1, "stage": "舞台一", "start": "13:00", "end": "13:40", "end_written": true, "name": "圖上的名稱" }
  ]
}
```

- `slug`：小寫英文、數字和連字號，會出現在網址裡。
- `stages`：照圖上由左到右。`counts` 每天每個舞台都要寫，那天沒有演出就寫 0。
- `names`：使用者給的官方文字名單，照抄。沒有就不要寫這一欄。
- `name`：照圖上一字不差，不要猜成常見的詞。兩組一起演的寫成 `A × B` 或 `A ft. B`，空格要留。
- `end_written`：圖上有寫結束時間是 `true`；沒寫、看方塊高度估的是 `false`，取到 10 分鐘。
- `minutes`：圖上只有開始時間、也看不出長度時，問使用者一場大約幾分鐘，寫在這裡，例如 `40`。

### 主辦改時間時

改 `events/<slug>/timetable.json`，再跑一次。演出名稱沒變的，大家選好的都會留著。

```bash
node scripts/new-event.mjs events/<slug>/timetable.json --one-read
```

`--one-read` 是只讀一次、不比對；改很多場時，照上面的步驟重讀兩次。

### 想加介紹、試聽，或改成自己的樣子

照 [CLAUDE.md](CLAUDE.md) 的「新增一個活動」和「每個活動都適用的規則」。用 Claude Code 打開 repo 並信任資料夾，規則、skill（`.claude/skills/`）和 hook 會自動套用。改完在電腦上確認（`npm test` 需要 Node 26 以上）：

```bash
node scripts/validate.mjs <slug>
npm test
node scripts/build.mjs <slug>
node scripts/serve.mjs
```

打開 `http://localhost:8787/<slug>/`。`dist/<slug>/` 是純靜態檔案，可以放到任何靜態網站服務，網址的路徑要跟活動代號一樣（`/<slug>/`）。

## 授權

程式碼採 MIT 授權。活動資料、字型與各音樂祭的名稱商標另有說明，見 [LICENSE](LICENSE)。
