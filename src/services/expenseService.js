import {
  collection,
  doc,
  getDocs,
  writeBatch,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 新增消費紀錄並建立各成員分攤明細（支援平均分攤）
 * @param {Object} params
 * @param {string} params.groupId
 * @param {string} params.title - 消費項目名稱
 * @param {number} params.amount - 總金額
 * @param {Object} params.payer - 代墊者 { userId, displayName }
 * @param {Array} params.participants - 參與分帳的成員陣列 [{ userId, displayName }]
 * @param {string} params.expenseDate - 消費日期 (YYYY-MM-DD)
 */
export async function addExpenseWithEqualSplit({
  groupId,
  title,
  amount,
  payer,
  participants,
  expenseDate,
}) {
  const numericAmount = Number(amount);
  if (!title.trim()) {
    throw new Error("請輸入消費項目名稱。");
  }
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("消費金額必須大於 0。");
  }
  if (!participants || participants.length === 0) {
    throw new Error("請至少勾選一位參與分帳的成員。");
  }

  const batch = writeBatch(db);
  const expenseRef = doc(collection(db, "expenses"));

  batch.set(expenseRef, {
    groupId,
    title: title.trim(),
    amount: numericAmount,
    paidBy: payer.userId,
    paidByName: payer.displayName,
    splitType: "equal",
    participantIds: participants.map((p) => p.userId),
    expenseDate: expenseDate || new Date().toISOString().slice(0, 10),
    createdAt: serverTimestamp(),
  });

  // 以「分」為單位整數運算，避免浮點數誤差，餘數補在第一位成員
  const totalCents = Math.round(numericAmount * 100);
  const count = participants.length;
  const baseShareCents = Math.floor(totalCents / count);
  const remainderCents = totalCents - baseShareCents * count;

  participants.forEach((member, idx) => {
    const shareCents = baseShareCents + (idx === 0 ? remainderCents : 0);
    const owedAmount = Number((shareCents / 100).toFixed(2));
    const splitId = `${expenseRef.id}_${member.userId}`;
    const splitRef = doc(db, "splitDetails", splitId);

    batch.set(splitRef, {
      expenseId: expenseRef.id,
      groupId,
      userId: member.userId,
      displayName: member.displayName,
      owedAmount,
      isSettled: member.userId === payer.userId,
      createdAt: serverTimestamp(),
    });
  });

  await batch.commit();
  return { id: expenseRef.id };
}

/**
 * 取得某群組的所有消費紀錄（依建立時間由新到舊排序）
 */
export async function getGroupExpenses(groupId) {
  const q = query(
    collection(db, "expenses"),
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
 * 取得某群組的所有分攤明細
 */
export async function getGroupSplitDetails(groupId) {
  const q = query(
    collection(db, "splitDetails"),
    where("groupId", "==", groupId)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 刪除單筆消費紀錄及其對應的所有分攤明細
 */
export async function deleteExpense(expenseId) {
  if (!expenseId) {
    throw new Error("缺少帳目 ID。");
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, "expenses", expenseId));

  const splitQuery = query(
    collection(db, "splitDetails"),
    where("expenseId", "==", expenseId)
  );
  const splitSnap = await getDocs(splitQuery);
  splitSnap.docs.forEach((d) => {
    batch.delete(d.ref);
  });

  await batch.commit();
}
