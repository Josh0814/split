import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../firebase";

/**
 * 產生 6 碼大寫英數邀請碼（排除容易混淆的字元 I, O, 1, 0）
 */
export function generateInviteCode(length = 6) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < length; i += 1) {
    const idx = Math.floor(Math.random() * chars.length);
    code += chars[idx];
  }
  return code;
}

/**
 * 建立新群組，並自動將建立者加入為群組管理員成員
 */
export async function createGroup({ name, description = "", creatorUser }) {
  if (!name || !name.trim()) {
    throw new Error("請輸入群組名稱。");
  }
  if (!creatorUser || !creatorUser.userId) {
    throw new Error("尚未取得使用者資訊，請重新登入。");
  }

  let inviteCode = generateInviteCode(6);
  let exists = true;
  let attempts = 0;

  while (exists && attempts < 5) {
    const q = query(
      collection(db, "groups"),
      where("inviteCode", "==", inviteCode)
    );
    const snap = await getDocs(q);
    if (snap.empty) {
      exists = false;
    } else {
      inviteCode = generateInviteCode(6);
      attempts += 1;
    }
  }

  const groupRef = doc(collection(db, "groups"));
  const groupData = {
    name: name.trim(),
    description: description.trim(),
    inviteCode,
    settlementDeadline: "",
    createdBy: creatorUser.userId,
    status: "active",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(groupRef, groupData);

  const memberId = `${groupRef.id}_${creatorUser.userId}`;
  const memberRef = doc(db, "groupMembers", memberId);
  await setDoc(memberRef, {
    groupId: groupRef.id,
    userId: creatorUser.userId,
    displayName: creatorUser.displayName || "LINE 使用者",
    pictureUrl: creatorUser.pictureUrl || "",
    role: "admin",
    isGuest: false,
    joinedAt: serverTimestamp(),
  });

  return {
    id: groupRef.id,
    ...groupData,
  };
}

/**
 * 透過邀請碼加入現有群組
 */
export async function joinGroupByInviteCode({ inviteCode, user }) {
  const normalizedCode = (inviteCode || "").trim().toUpperCase();
  if (!normalizedCode) {
    throw new Error("請輸入邀請碼。");
  }
  if (!user || !user.userId) {
    throw new Error("尚未取得使用者資訊，請重新登入。");
  }

  const q = query(
    collection(db, "groups"),
    where("inviteCode", "==", normalizedCode)
  );
  const snap = await getDocs(q);

  if (snap.empty) {
    throw new Error("找不到此邀請碼對應的群組，請確認是否輸入正確。");
  }

  const groupDoc = snap.docs[0];
  const groupData = { id: groupDoc.id, ...groupDoc.data() };
  if (groupData.status === "archived") {
    throw new Error("此群組已封存，請先請群組成員還原後再加入。");
  }

  const memberId = `${groupDoc.id}_${user.userId}`;
  const memberRef = doc(db, "groupMembers", memberId);
  const memberSnap = await getDoc(memberRef);

  if (!memberSnap.exists()) {
    await setDoc(memberRef, {
      groupId: groupDoc.id,
      userId: user.userId,
      displayName: user.displayName || "LINE 使用者",
      pictureUrl: user.pictureUrl || "",
      role: "member",
      isGuest: false,
      joinedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(memberRef, {
      displayName: user.displayName || memberSnap.data().displayName,
      pictureUrl: user.pictureUrl || memberSnap.data().pictureUrl || "",
    });
  }

  return groupData;
}

/**
 * 取得使用者所參與的所有群組
 */
export async function getUserGroups(userId, includeArchived = false) {
  if (!userId) return [];

  const memberQuery = query(
    collection(db, "groupMembers"),
    where("userId", "==", userId)
  );
  const memberSnap = await getDocs(memberQuery);

  const groupIds = Array.from(
    new Set(memberSnap.docs.map((d) => d.data().groupId).filter(Boolean))
  );

  if (groupIds.length === 0) return [];

  const groupDocs = await Promise.all(
    groupIds.map(async (gid) => {
      const gSnap = await getDoc(doc(db, "groups", gid));
      if (!gSnap.exists()) return null;
      return { id: gSnap.id, ...gSnap.data() };
    })
  );

  return groupDocs.filter(
    (g) => g && (includeArchived || g.status !== "archived")
  );
}

/**
 * 取得群組內所有成員
 */
export async function getGroupMembers(groupId) {
  if (!groupId) return [];
  const q = query(
    collection(db, "groupMembers"),
    where("groupId", "==", groupId)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * 新增無 LINE 帳號的同行友人（Guest 成員），並阻擋重複名稱 (BUG-06)
 */
export async function addGuestMemberToGroup({ groupId, guestName }) {
  const trimmed = (guestName || "").trim();
  if (!groupId) {
    throw new Error("缺少群組 ID。");
  }
  if (!trimmed) {
    throw new Error("請輸入同行友人名稱。");
  }

  const existingMembers = await getGroupMembers(groupId);
  const isDuplicate = existingMembers.some(
    (m) => (m.displayName || "").trim().toLowerCase() === trimmed.toLowerCase()
  );
  if (isDuplicate) {
    throw new Error(`群組中已有名為「${trimmed}」的成員，請加註區別。`);
  }

  const guestId = `guest_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const memberId = `${groupId}_${guestId}`;
  const memberRef = doc(db, "groupMembers", memberId);

  const guestData = {
    groupId,
    userId: guestId,
    displayName: trimmed,
    pictureUrl: "",
    role: "member",
    isGuest: true,
    joinedAt: serverTimestamp(),
  };

  await setDoc(memberRef, guestData);
  return { id: memberId, ...guestData };
}

/**
 * 更新群組的結清截止日期 (YYYY-MM-DD 格式，傳入空字串代表清除期限)
 */
export async function updateGroupDeadline({ groupId, settlementDeadline }) {
  if (!groupId) {
    throw new Error("缺少群組 ID。");
  }
  const groupRef = doc(db, "groups", groupId);
  await updateDoc(groupRef, {
    settlementDeadline: settlementDeadline ? settlementDeadline.trim() : "",
    updatedAt: serverTimestamp(),
  });
}

/**
 * 封存群組：主畫面與跨群組統計不再計入，資料完整保留
 */
export async function archiveGroup(groupId) {
  if (!groupId) {
    throw new Error("缺少群組 ID。");
  }
  await updateDoc(doc(db, "groups", groupId), {
    status: "archived",
    updatedAt: serverTimestamp(),
  });
}

/**
 * 還原已封存群組
 */
export async function unarchiveGroup(groupId) {
  if (!groupId) {
    throw new Error("缺少群組 ID。");
  }
  await updateDoc(doc(db, "groups", groupId), {
    status: "active",
    updatedAt: serverTimestamp(),
  });
}

/**
 * 退出群組：移除該成員在 groupMembers 的紀錄
 */
export async function leaveGroup({ groupId, userId }) {
  if (!groupId || !userId) {
    throw new Error("缺少群組或使用者資訊。");
  }

  const memberId = `${groupId}_${userId}`;
  const memberRef = doc(db, "groupMembers", memberId);
  const memberSnap = await getDoc(memberRef);

  if (memberSnap.exists()) {
    await deleteDoc(memberRef);
    return;
  }

  const q = query(
    collection(db, "groupMembers"),
    where("groupId", "==", groupId),
    where("userId", "==", userId)
  );
  const snap = await getDocs(q);
  if (!snap.empty) {
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

/**
 * 移除手動成員（僅供群組建立者在 UI 呼叫；有未結清餘額時 UI 會先擋下）
 */
export async function removeGuestMember({ groupId, guestUserId }) {
  if (!groupId || !guestUserId) {
    throw new Error("缺少群組或成員資訊。");
  }
  if (!String(guestUserId).startsWith("guest_")) {
    throw new Error("只能移除手動成員。");
  }
  await deleteDoc(doc(db, "groupMembers", `${groupId}_${guestUserId}`));
}

/**
 * 設定自己的顯示名稱：同步 users 文件與所有群組的成員名稱
 */
export async function updateDisplayName({ userId, displayName }) {
  const name = (displayName || "").trim();
  if (!userId || !name) {
    throw new Error("請輸入顯示名稱。");
  }
  await setDoc(
    doc(db, "users", userId),
    { displayName: name, displayNameCustom: true, updatedAt: serverTimestamp() },
    { merge: true }
  );
  const snap = await getDocs(
    query(collection(db, "groupMembers"), where("userId", "==", userId))
  );
  if (!snap.empty) {
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.update(d.ref, { displayName: name }));
    await batch.commit();
  }
  return name;
}
