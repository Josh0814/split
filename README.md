# 分帳小幫手

分帳工具：建立群組、邀請朋友、記錄共同支出，自動計算最少轉帳次數的結算清單，並可透過 LINE／Gmail 傳送催繳提醒。支援 LINE 與 Google 登入。

## 功能特色

- **群組與邀請**：建立分帳群組；邀請方式有邀請碼／QR Code、LINE 分享、email 站內邀請、個人邀請碼，接受後綁定帳號並帶入顯示名稱；也可新增無帳號的手動成員（建立者可代確認結清、移除）。
- **多種分帳方式**：平均分攤、各別金額（依單價）；支援多幣別與即時匯率換算台幣記帳。
- **帳目管理**：分類（餐飲、交通、住宿、門票、購物、其他）、搜尋與分類篩選、分類總額、編輯／刪除帳目、收據照片、CSV 匯出、常用分攤記憶；電子發票 QR 掃描（左右 QR 明細）與本地 OCR 辨識自動填表。
- **結算**：最佳化轉帳清單、回報「我已轉帳」、確認收款（含部分付款）、退回／取消待確認、復原結清、結清截止日與逾期提醒、複製催款清單、LINE 催繳卡片與 Gmail 催繳。
- **跨群組總覽**：彙整各群組往來，一併回報轉帳或確認收款。
- **活動紀錄**：誰在何時新增／編輯／刪除帳目、確認收款、復原結清等操作一目了然。
- **群組封存**：結束的群組可封存不計入統計，隨時還原；也可退出群組（不提供刪除群組，避免誤刪全體資料）。
- **個人設定**：自訂顯示名稱（同步所有群組）；多筆收款方式（銀行代碼選單、帳號、收款 QR 照片），結算頁可切換查看。

## 技術架構

- 前端：React + Vite（單頁應用）
- 登入與分享：LINE LIFF（`@line/liff`）、Google 登入（Firebase Auth）；LINE 身分經 Cloudflare Worker（`auth-worker/`）換 Firebase custom token
- 資料庫：Firebase Firestore（群組、成員、帳目、分攤明細、結算紀錄、活動紀錄）
- 部署：Vercel（前端）

## 安裝與啟動

需求：Node.js 與 pnpm。

```bash
pnpm install
pnpm dev
```

本機開發注意：LINE 登入回跳網址需在 LINE Developers Console 的 LINE Login channel Callback URL 中登記（例如 `https://localhost:5173/`），否則登入會回傳 400。未設定 `VITE_LIFF_ID` 時，程式會以匿名登入的「測試訪客」身分進入，方便本機測試（資料仍寫入正式 Firestore，請用測試群組）。

## 環境變數

在專案根目錄建立 `.env`（不要提交到版本控制），需包含以下變數名稱（值請向專案維護者索取或至 LINE Developers／Firebase Console 查詢）：

| 變數 | 說明 |
|---|---|
| `VITE_LIFF_ID` | LINE LIFF App ID |
| `VITE_FIREBASE_API_KEY` | Firebase Web API Key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth 網域 |
| `VITE_FIREBASE_PROJECT_ID` | Firebase 專案 ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase Messaging sender ID |
| `VITE_FIREBASE_APP_ID` | Firebase App ID |

## 部署

部署由專案維護者本人執行：改版先部署 Cloudflare 預覽站確認，再推送至 GitHub 走 PR，正式站由 Vercel 自動部署。Firestore 安全規則 `firestore.rules` 已部署（帳目限群組成員讀寫、結算限收款人確認、站內邀請限被邀請者接受）；規則更新時需同步到 Firebase Console 發布，設計說明見 `docs/firestore-rules-design.md`。
