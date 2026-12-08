import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 更新使用者的個人收款連結 (paymentLink)
 */
export async function updateUserPaymentLink(userId, paymentLink) {
  await updateDoc(doc(db, "users", userId), {
    paymentLink: paymentLink.trim(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * 建立一筆結算還款紀錄 (settlements)
 * status 可為 "pending_recipient"（付款人已申報，待收款人確認）或 "confirmed"（收款人已確認結清）
 */
export async function recordSettlement({
  groupId,
  fromUserId,
  fromUserName,
  toUserId,
  toUserName,
  amount,
  status = "confirmed",
  note = "",
}) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("結算金額必須大於 0。");
  }

  const normalizedStatus =
    status === "pending_recipient" ? "pending_recipient" : "confirmed";

  const settlementRef = doc(collection(db, "settlements"));
  await setDoc(settlementRef, {
    groupId,
    fromUserId,
    fromUserName,
    toUserId,
    toUserName,
    amount: numericAmount,
    status: normalizedStatus,
    note: note.trim(),
    createdAt: serverTimestamp(),
    confirmedAt: normalizedStatus === "confirmed" ? serverTimestamp() : null,
  });

  return { id: settlementRef.id };
}

/**
 * 收款人確認已收到款項，將待確認紀錄正式變更為 confirmed
 */
export async function confirmSettlement(settlementId) {
  if (!settlementId) {
    throw new Error("缺少結算紀錄 ID。");
  }
  await updateDoc(doc(db, "settlements", settlementId), {
    status: "confirmed",
    confirmedAt: serverTimestamp(),
  });
}

/**
 * 取得某群組的所有結算紀錄
 */
export async function getGroupSettlements(groupId) {
  const q = query(
    collection(db, "settlements"),
    where("groupId", "==", groupId)
  );
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return list.sort((a, b) => {
    const aTime = a.createdAt?.toMillis?.() ?? 0;
    const bTime = b.createdAt?.toMillis?.() ?? 0;
    return bTime - aTime;
  });
}

/**
 * 根據每位成員的淨額（已計入既有結算）計算最少筆數的轉帳建議
 * @param {Array} memberBalances - [{ userId, displayName, net }]
 */
export function calculateSuggestedTransfers(memberBalances) {
  const debtors = [];
  const creditors = [];

  for (const m of memberBalances) {
    const net = Number(m.net.toFixed(2));
    if (net < -0.01) {
      debtors.push({ userId: m.userId, displayName: m.displayName, amount: Math.abs(net) });
    } else if (net > 0.01) {
      creditors.push({ userId: m.userId, displayName: m.displayName, amount: net });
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
    const payAmount = Number(Math.min(debtor.amount, creditor.amount).toFixed(2));

    if (payAmount > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        fromUserName: debtor.displayName,
        toUserId: creditor.userId,
        toUserName: creditor.displayName,
        amount: payAmount,
      });
    }

    debtor.amount = Number((debtor.amount - payAmount).toFixed(2));
    creditor.amount = Number((creditor.amount - payAmount).toFixed(2));

    if (debtor.amount <= 0.01) i++;
    if (creditor.amount <= 0.01) j++;
  }

  return transfers;
}
