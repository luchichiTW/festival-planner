# 無障礙

希望每個人在音樂祭現場都能用，包括用螢幕閱讀器、鍵盤、放大文字或看不清楚顏色的人。以 WCAG 2.2 AA 為目標，**目前還沒有全部做到**，也沒有經過外部檢測。

## 做到的

- 按鈕和分頁有名稱給螢幕閱讀器；深色和淺色都能用。
- 選好的演出除了顏色還有勾，撞場有文字，不只靠顏色分辨。
- 系統開「減少動態效果」時，過場動畫會關掉。大港開唱 2027 在開「減少透明度」或「增加對比」時，會改用不透明的背景。
- 文字不會被切掉或變成「…」，頁面可以放大。

## 還沒做到的

- 面板、地圖和藝人卡片打開時，Tab 鍵會跑到被蓋住的頁面（WCAG 2.4.3）。
- 時間表上的藝人卡片只能長按或按滑鼠右鍵打開，用鍵盤要先加進「我的」，再從那裡點開（WCAG 2.1.1）。
- 藝人簡介和入坑指南只有中文。

## 測試過的環境

主要是 iPhone 的 Safari 和加到主畫面的版本，另外用電腦的 Chrome 做自動測試。沒有做過完整的 VoiceOver 或 TalkBack 測試。

## 遇到障礙時

開 issue 選「畫面或功能有問題」，寫下用的裝置和輔助工具；不想公開的話，寫信到 chi@chiparashi.tw。

## In English

The goal is WCAG 2.2 AA; it is not fully met yet and has not been audited. Known gaps: keyboard focus is not kept inside open panels (2.4.3), and an artist card on the timetable opens only by long press or right click (2.1.1). Artist intros are in Chinese only. Tested mainly in Safari on iPhone, without a full screen reader pass. Report barriers in an issue or to chi@chiparashi.tw.
