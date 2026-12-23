import {
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 更新使用者的個人收款資訊（文字連結/帳號）與收款 QR Code / 帳戶照片
 */
export async function updateUserPaymentLink(
  userId,
  paymentLink,
  paymentQrImage = undefined,
  paymentMethods = undefined
) {
  if (!userId) throw new Error("找不到使用者 ID");
  const payload = {
    paymentLink: String(paymentLink || "").trim(),
    updatedAt: new Date().toISOString(),
  };
  if (paymentQrImage !== undefined) {
    payload.paymentQrImage = paymentQrImage || "";
  }
  if (Array.isArray(paymentMethods)) {
    payload.paymentMethods = paymentMethods.slice(0, 5).map((m, i) => ({
      id: String(m?.id || `pm_${Date.now()}_${i}`),
      label: String(m?.label || "").trim(),
      account: String(m?.account || "").trim(),
      qrImage: String(m?.qrImage || ""),
    }));
  }
  await setDoc(doc(db, "users", userId), payload, { merge: true });
}

/**
 * 建立一筆結算紀錄
 * status:
 * - "pending_recipient"：付款人回報「我已轉帳」，尚待收款人確認（不計入已結清餘額）
 * - "confirmed"：收款人已確認收到款項（正式計入已結清餘額）
 */
export async function recordSettlement({
  groupId,
  fromUserId,
  fromUserName,
  toUserId,
  toUserName,
  amount,
  status = "confirmed",
}) {
  if (!groupId || !fromUserId || !toUserId) {
    throw new Error("缺少必要的結算成員資訊");
  }
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("結算金額必須大於 0");
  }

  const docRef = await addDoc(collection(db, "settlements"), {
    groupId,
    fromUserId,
    fromUserName: fromUserName || "成員",
    toUserId,
    toUserName: toUserName || "成員",
    amount: Number(numericAmount.toFixed(2)),
    status,
    createdAt: serverTimestamp(),
    ...(status === "confirmed" ? { confirmedAt: serverTimestamp() } : {}),
  });

  return docRef.id;
}

/**
 * 收款人確認收到款項，將 pending_recipient 更新為 confirmed
 */
export async function confirmSettlement(settlementId) {
  if (!settlementId) throw new Error("找不到結算紀錄 ID");
  await updateDoc(doc(db, "settlements", settlementId), {
    status: "confirmed",
    confirmedAt: serverTimestamp(),
  });
}

/**
 * 刪除/取消一筆結算紀錄（用於取消「我已轉帳」回報或復原結清）
 */
export async function deleteSettlement(settlementId) {
  if (!settlementId) throw new Error("找不到結算紀錄 ID");
  await deleteDoc(doc(db, "settlements", settlementId));
}

/**
 * 取得某群組的所有結算紀錄
 */
export async function getGroupSettlements(groupId) {
  if (!groupId) return [];
  const q = query(
    collection(db, "settlements"),
    where("groupId", "==", groupId)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));
}

/**
 * 根據每位成員的淨額（net > 0 代表應收回，net < 0 代表應付出）
 * 計算最少筆數的最佳化轉帳建議清單
 */
export function calculateSuggestedTransfers(balances = []) {
  const debtors = [];
  const creditors = [];

  for (const b of balances) {
    const net = Number(Number(b.net || 0).toFixed(2));
    if (net < -0.004) {
      debtors.push({
        userId: b.userId || b.id,
        userName: b.displayName || "成員",
        amount: Math.abs(net),
      });
    } else if (net > 0.004) {
      creditors.push({
        userId: b.userId || b.id,
        userName: b.displayName || "成員",
        amount: net,
      });
    }
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const transfers = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transferAmt = Number(
      Math.min(debtor.amount, creditor.amount).toFixed(2)
    );

    if (transferAmt > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        fromUserName: debtor.userName,
        toUserId: creditor.userId,
        toUserName: creditor.userName,
        amount: transferAmt,
      });
    }

    debtor.amount = Number((debtor.amount - transferAmt).toFixed(2));
    creditor.amount = Number((creditor.amount - transferAmt).toFixed(2));

    if (debtor.amount <= 0.004) i += 1;
    if (creditor.amount <= 0.004) j += 1;
  }

  return transfers;
}
