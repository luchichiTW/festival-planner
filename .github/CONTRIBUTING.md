# 一起改這個專案

歡迎回報錯誤、補資料、改程式。用中文或英文都可以。

## 回報問題

- 時間、舞台、簡介或連結寫錯：開 issue 選「資料有誤」，附上官方公告的連結。
- 畫面或功能有問題：開 issue 選「畫面或功能有問題」，寫下手機型號、瀏覽器和怎麼重現。
- 安全性問題不要開公開的 issue，照 [SECURITY.md](SECURITY.md) 回報。

## 送出修改

1. 比較大的改動，先開 issue 說想改什麼，免得白做。
2. Fork 之後開一個分支。需要 Node 26 以上，不用安裝套件。
3. 規則和資料格式都在 [CLAUDE.md](../CLAUDE.md)。動手前先看「每個活動都適用的規則」：只放官方公布的資料、簡介用自己的話寫並附來源、不放藝人照片。
4. 送出前跑過：

   ```bash
   node scripts/validate.mjs
   npm test
   ```

   端對端測試用 Chrome for Testing，不用電腦上平常的 Chrome。安裝：`npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer`。沒有裝時用 `FP_E2E=0 npm test`。
5. 改到畫面時，用 `node scripts/build.mjs <slug>` 和 `node scripts/serve.mjs` 在手機寬度實際操作過，把截圖放進 pull request。
6. Commit 用英文，格式是 `type(scope): subject`，例如 `fix(megaport2027): correct a stage name`。

送出的程式碼以 MIT 授權公開，見 [LICENSE](../LICENSE)。

想幫別的音樂祭做一份，不用送回這裡，直接 fork 就好，做法見 [README](../README.md) 的「自己做一個」。

## In English

Bug reports, corrections and code are welcome, in Chinese or English. For wrong timetable data, please link the festival's own announcement. Before sending a pull request, read the shared rules in [CLAUDE.md](../CLAUDE.md) (in Chinese), run `node scripts/validate.mjs` and `npm test`, and add screenshots for anything visible. Contributions are released under the MIT License.
