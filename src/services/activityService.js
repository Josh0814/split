import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 寫入一筆群組活動紀錄。
 * 活動紀錄是輔助資訊，寫入失敗不可擋住主流程，因此內部 catch 後只警告。
 */
export async function logActivity({
  groupId,
  type,
  actorId,
  actorName,
  message,
  amount,
}) {
  if (!groupId || !message) return;
  try {
    await addDoc(collection(db, "activities"), {
      groupId,
      type: type || "info",
      actorId: actorId || "",
      actorName: actorName || "成員",
      message,
      ...(Number.isFinite(Number(amount)) && amount !== undefined && amount !== null
        ? { amount: Number(Number(amount).toFixed(2)) }
        : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn("活動紀錄寫入失敗（不影響主流程）", err);
  }
}

/**
 * 取得某群組的活動紀錄（依時間由新到舊）。
 * 讀取失敗回傳空陣列，不擋群組載入。
 */
export async function getGroupActivities(groupId) {
  if (!groupId) return [];
  try {
    const q = query(
      collection(db, "activities"),
      where("groupId", "==", groupId)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return list.sort((a, b) => {
      const aTime = a.createdAt?.toMillis?.() ?? 0;
      const bTime = b.createdAt?.toMillis?.() ?? 0;
      return bTime - aTime;
    });
  } catch (err) {
    console.warn("活動紀錄讀取失敗", err);
    return [];
  }
}
