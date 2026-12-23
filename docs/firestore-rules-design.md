# Firestore 安全規則設計

> ⚠️ **此規則檔（`firestore.rules`）尚未部署，請勿直接部署。**
> 現行前端只有 LINE 登入、未使用 Firebase Auth，`request.auth` 為 `null`，
> 直接部署草稿規則會擋掉所有現有存取（App 將無法讀寫任何資料）。
> 部署前必須先完成下述「身分橋接」，並在 Firebase 模擬器或測試專案驗證。

## 現況

- 前端以 LINE LIFF 取得 LINE profile（`userId`），直接以該 ID 讀寫 Firestore。
- `src/firebase.js` 有匯出 Firebase `auth`，但程式從未呼叫 Firebase Auth 登入。
- 因此 Firestore 規則無法辨識「你是誰」：`request.auth` 恆為 `null`。
- 若正式環境規則目前為全開放（`allow read, write: if true`），任何人取得專案設定即可讀寫全部群組資料，這是目前最大的安全風險，需優先處理；但處理方式不是直接套用草稿規則，而是先完成身分橋接。

## 建議方案：LINE id token 換 Firebase custom token（正式方案）

1. 前端 LIFF 登入後取得 LINE id token（`liff.getIDToken()`）。
2. 將 id token 送到後端（Cloud Functions 或其他可信伺服器）。
3. 後端向 LINE 驗證 id token（`https://api.line.me/oauth2/v2.1/verify`），確認 `sub` 為 LINE userId。
4. 後端以 Firebase Admin SDK 簽發 custom token，`uid` 設為 LINE userId。
5. 前端以 `signInWithCustomToken` 登入 Firebase Auth，之後所有 Firestore 存取都帶有 `request.auth.uid == LINE userId`。
6. 部署 `firestore.rules` 草稿，規則以 `request.auth.uid` 對照 `groupMembers` 文件（ID 格式 `${groupId}_${userId}`）判斷群組成員身分。

注意：簽發 custom token 需要後端與服務帳號金鑰，金鑰不可放在前端。Cloud Functions 需 Blaze 方案；若不想綁卡，可用其他免費後端（如 Cloudflare Workers）驗證 LINE token 並簽發 custom token（需自行實作 JWT 簽章）。

## 過渡方案：匿名登入（限制多，僅供過渡）

前端改以 `signInAnonymously` 登入 Firebase Auth，規則只能要求 `request.auth != null`，擋掉完全未登入的存取。

限制：

- 匿名 uid 與 LINE userId 無對應關係，規則無法驗證「你是不是這個群組的成員」，任何人登入後仍可讀寫他人群組。
- 只能當作比全開放稍好的過渡，**不能**取代正式方案，也不能套用草稿規則中的成員檢查（會因 uid 對不上而擋掉正常使用者）。

## 草稿規則（firestore.rules）說明

草稿以正式方案為前提（`request.auth.uid` = LINE userId）：

- `users`：登入者可讀（結算頁需看他人收款資訊）；只能建立／更新自己的文件；不可刪除。
- `groups`：成員可讀與更新（截止日、封存）；建立時 `createdBy` 必須是自己；刪除限建立者。
- `groupMembers`：成員可讀；可建立自己的成員文件（加入群組）或由成員新增手動成員；更新限本人；刪除限本人或同群組成員（刪群組清理）。
- `expenses`／`splitDetails`／`settlements`：群組成員可讀寫；金額需大於 0 且不超過 NT$10,000,000。
- `activities`：群組成員可讀與新增（`actorId` 必須是自己）；不可修改；刪除限群組成員（刪群組清理）。

## 已知需配合調整的流程

1. **邀請碼加入**：現行 `joinGroupByInviteCode` 先以 `inviteCode` 查詢 `groups`，但加入者尚非成員，草稿規則會擋下此查詢。需改為後端查詢／加入，或另建公開的邀請對照集合（只含邀請碼與 groupId）供查詢後再建立成員文件。
2. **手動成員（guest_*)**：無 LINE 帳號、無法登入，僅作為分攤對象存在，不受規則影響；但其資料只能由群組成員代為寫入（草稿已允許）。
3. **訪客模式**：未設定 `VITE_LIFF_ID` 時的「測試訪客」沒有 Firebase Auth，部署規則後本機訪客測試將無法存取正式 Firestore，需改用測試專案或模擬器。
4. **刪除群組**：草稿限建立者刪 `groups` 文件，但成員文件與帳目等子資料的批次刪除需逐項通過各自規則；部署前須實測刪群組流程。

## 部署前檢查清單

- [ ] 身分橋接後端完成，custom token 的 uid = LINE userId。
- [ ] 前端登入流程改為 LIFF → 換 token → Firebase Auth 登入，失敗時有明確錯誤訊息。
- [ ] 邀請碼加入流程改為後端或公開對照集合。
- [ ] 在 Firebase 模擬器以兩個不同 uid 測試：成員可讀寫自己群組、非成員讀不到、金額異常被擋、刪群組可清理。
- [ ] 先在測試專案部署規則並跑完整流程（建群組、邀請、記帳、結算、封存、刪群組），再部署正式環境。
- [ ] 部署由專案維護者本人執行，並保留舊規則備份以便回滾。
