import {
  collection,
  doc,
  getDoc,
  getDocs,
  writeBatch,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 新增消費紀錄並建立各成員分攤明細（平均分攤）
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
 * 新增消費紀錄並建立各成員自訂金額分攤明細（各別單價）
 * @param {Array} customSplits - [{ userId, displayName, amount }]
 */
export async function addExpenseWithCustomSplit({
  groupId,
  title,
  amount,
  payer,
  customSplits,
  expenseDate,
}) {
  const numericAmount = Number(amount);
  if (!title.trim()) {
    throw new Error("請輸入消費項目名稱。");
  }
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error("消費總金額必須大於 0。");
  }

  const validSplits = (customSplits || [])
    .map((s) => ({
      userId: s.userId,
      displayName: s.displayName,
      owedAmount: Number(Number(s.amount || 0).toFixed(2)),
    }))
    .filter((s) => s.owedAmount > 0);

  if (validSplits.length === 0) {
    throw new Error("請至少輸入一位成員的分攤金額。");
  }

  const sumSplits = Number(
    validSplits.reduce((acc, s) => acc + s.owedAmount, 0).toFixed(2)
  );
  if (Math.abs(sumSplits - numericAmount) > 0.01) {
    throw new Error(
      `各別金額加總（NT$ ${sumSplits}）與總金額（NT$ ${numericAmount}）不一致。`
    );
  }

  const batch = writeBatch(db);
  const expenseRef = doc(collection(db, "expenses"));

  batch.set(expenseRef, {
    groupId,
    title: title.trim(),
    amount: numericAmount,
    paidBy: payer.userId,
    paidByName: payer.displayName,
    splitType: "exact",
    participantIds: validSplits.map((s) => s.userId),
    expenseDate: expenseDate || new Date().toISOString().slice(0, 10),
    createdAt: serverTimestamp(),
  });

  validSplits.forEach((member) => {
    const splitId = `${expenseRef.id}_${member.userId}`;
    const splitRef = doc(db, "splitDetails", splitId);

    batch.set(splitRef, {
      expenseId: expenseRef.id,
      groupId,
      userId: member.userId,
      displayName: member.displayName,
      owedAmount: member.owedAmount,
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
 * 刪除單筆消費紀錄及其對應的所有分攤明細；
 * 若刪除後該群組已無任何帳目，一併清除該群組的結清紀錄避免餘額反轉鎖死 (BUG-01)
 */
export async function deleteExpense(expenseId) {
  if (!expenseId) {
    throw new Error("缺少帳目 ID。");
  }

  const expenseRef = doc(db, "expenses", expenseId);
  const expenseSnap = await getDoc(expenseRef);
  const groupId = expenseSnap.exists() ? expenseSnap.data().groupId : null;

  const batch = writeBatch(db);
  batch.delete(expenseRef);

  const splitQuery = query(
    collection(db, "splitDetails"),
    where("expenseId", "==", expenseId)
  );
  const splitSnap = await getDocs(splitQuery);
  splitSnap.docs.forEach((d) => {
    batch.delete(d.ref);
  });

  if (groupId) {
    const remainingExpensesSnap = await getDocs(
      query(collection(db, "expenses"), where("groupId", "==", groupId))
    );
    const hasOtherExpenses = remainingExpensesSnap.docs.some(
      (d) => d.id !== expenseId
    );

    if (!hasOtherExpenses) {
      const settlementsSnap = await getDocs(
        query(collection(db, "settlements"), where("groupId", "==", groupId))
      );
      settlementsSnap.docs.forEach((d) => {
        batch.delete(d.ref);
      });
    }
  }

  await batch.commit();
}