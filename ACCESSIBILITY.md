# 無障礙

希望每個人在音樂祭現場都能用，包括用螢幕閱讀器、鍵盤、放大文字或看不清楚顏色的人。以 WCAG 2.2 AA 為目標，**目前還沒有全部做到**，也沒有經過外部檢測。

## 做到的

- 按鈕和分頁有名稱給螢幕閱讀器；深色和淺色都能用。
- 只用鍵盤可以排團：在時間表上按 Enter 選或取消，按 Shift + Enter（或選單鍵）打開演出者的卡片，按 Esc 關閉。
- 面板、搜尋、地圖、指南和卡片打開時，Tab 鍵只會停在打開的那一層；關閉後回到原本的位置。
- 選好的演出除了顏色還有勾，撞場有文字，不只靠顏色分辨。
- 系統開「減少動態效果」時，過場動畫會關掉。大港開唱 2027 在開「減少透明度」或「增加對比」時，會改用不透明的背景。
- 文字不會被切掉或變成「…」，頁面可以放大。

## 還沒做到的

- 地圖的放大和拖曳還不能用鍵盤，要用瀏覽器的放大功能（WCAG 2.1.1）。
- 大港開唱 2027 的簡介和入坑指南有中文、英文和日文；其他活動的簡介只有中文。

## 測試過的環境

主要是 iPhone 的 Safari 和加到主畫面的版本，另外用電腦的 Chrome 做自動測試。沒有做過完整的 VoiceOver 或 TalkBack 測試。

## 遇到障礙時

開 issue 選「畫面或功能有問題」，寫下用的裝置和輔助工具；不想公開的話，寫信到 chi@chiparashi.tw。

## In English

The goal is WCAG 2.2 AA; it is not fully met yet and has not been audited. With a keyboard, Enter picks a set on the timetable, Shift + Enter opens its artist card and Esc closes it; focus stays inside an open panel and returns to where it was. Known gap: zooming and dragging the map needs a pointer (2.1.1). Megaport 2027 has artist intros and guides in Chinese, English and Japanese; the other events' intros are in Chinese only. Tested mainly in Safari on iPhone, without a full screen reader pass. Report barriers in an issue or to chi@chiparashi.tw.
