import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

function generateInviteCode(length = 6) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < length; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/**
 * 建立新分帳群組，並自動將建立者加入為 owner
 */
export async function createGroup({ name, description = "", creatorUser }) {
  const groupRef = doc(collection(db, "groups"));
  const inviteCode = generateInviteCode();

  await setDoc(groupRef, {
    name: name.trim(),
    description: description.trim(),
    inviteCode,
    createdBy: creatorUser.userId,
    status: "active",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const memberId = `${groupRef.id}_${creatorUser.userId}`;
  await setDoc(doc(db, "groupMembers", memberId), {
    groupId: groupRef.id,
    userId: creatorUser.userId,
    displayName: creatorUser.displayName,
    role: "owner",
    joinedAt: serverTimestamp(),
  });

  return {
    id: groupRef.id,
    name: name.trim(),
    description: description.trim(),
    inviteCode,
  };
}

/**
 * 透過 6 碼邀請碼加入群組
 */
export async function joinGroupByInviteCode({ inviteCode, user }) {
  const normalizedCode = inviteCode.trim().toUpperCase();
  const q = query(
    collection(db, "groups"),
    where("inviteCode", "==", normalizedCode),
    where("status", "==", "active")
  );
  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    throw new Error("找不到對應的分帳群組，請確認邀請碼是否正確。");
  }

  const groupDoc = snapshot.docs[0];
  const memberId = `${groupDoc.id}_${user.userId}`;
  const memberRef = doc(db, "groupMembers", memberId);
  const existingMember = await getDoc(memberRef);

  if (!existingMember.exists()) {
    await setDoc(memberRef, {
      groupId: groupDoc.id,
      userId: user.userId,
      displayName: user.displayName,
      role: "member",
      joinedAt: serverTimestamp(),
    });
  }

  return { id: groupDoc.id, ...groupDoc.data() };
}

/**
 * 取得目前使用者所屬的所有群組
 */
export async function getUserGroups(userId) {
  const memberQuery = query(
    collection(db, "groupMembers"),
    where("userId", "==", userId)
  );
  const memberSnap = await getDocs(memberQuery);

  const groupIds = memberSnap.docs.map((d) => d.data().groupId);
  if (groupIds.length === 0) return [];

  const groups = [];
  for (const groupId of groupIds) {
    const gSnap = await getDoc(doc(db, "groups", groupId));
    if (gSnap.exists()) {
      groups.push({ id: gSnap.id, ...gSnap.data() });
    }
  }
  return groups;
}

/**
 * 取得特定群組的所有成員（於前端依 joinedAt 排序，避免複合索引需求）
 */
export async function getGroupMembers(groupId) {
  const q = query(
    collection(db, "groupMembers"),
    where("groupId", "==", groupId)
  );
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return list.sort((a, b) => {
    const aTime = a.joinedAt?.toMillis?.() ?? 0;
    const bTime = b.joinedAt?.toMillis?.() ?? 0;
    return aTime - bTime;
  });
}

/**
 * 手動新增未登入 LINE 的同行友人（虛擬成員）至群組
 */
export async function addGuestMemberToGroup({ groupId, guestName }) {
  const trimmedName = guestName.trim();
  if (!trimmedName) {
    throw new Error("請輸入成員名稱。");
  }

  const guestUserId = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const memberId = `${groupId}_${guestUserId}`;

  await setDoc(doc(db, "groupMembers", memberId), {
    groupId,
    userId: guestUserId,
    displayName: trimmedName,
    role: "guest",
    joinedAt: serverTimestamp(),
  });

  return {
    id: memberId,
    groupId,
    userId: guestUserId,
    displayName: trimmedName,
    role: "guest",
  };
}

/**
 * 更新群組名稱或說明
 */
export async function updateGroupInfo(groupId, { name, description }) {
  await updateDoc(doc(db, "groups", groupId), {
    name: name.trim(),
    description: description.trim(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * 退出群組（刪除 groupMembers 中對應的成員文件）
 */
export async function leaveGroup({ groupId, userId }) {
  if (!groupId || !userId) {
    throw new Error("缺少群組或使用者資訊。");
  }
  const memberId = `${groupId}_${userId}`;
  await deleteDoc(doc(db, "groupMembers", memberId));
}
