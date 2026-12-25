import {
  collection, doc, getDoc, getDocs, query, where, setDoc, updateDoc, serverTimestamp, runTransaction,
} from "firebase/firestore";
import { auth, db } from "../firebase";

const WORKER = "https://split-auth.justin20051102.workers.dev";

export async function createInvite({ groupId, email, personalCode, inviterName }) {
  const current = auth.currentUser;
  if (!current) throw new Error("登入已失效，請重新登入");
  const firebaseIdToken = await current.getIdToken();
  const res = await fetch(`${WORKER}/invite/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ firebaseIdToken, groupId, email, personalCode, inviterName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "邀請失敗");
  return data;
}

export async function getMyPendingInvites(user) {
  if (!user?.userId) return [];
  const found = new Map();
  const queries = [query(collection(db, "invites"), where("inviteeUserId", "==", user.userId))];
  if (user.email) {
    queries.push(query(collection(db, "invites"), where("inviteeEmail", "==", user.email.toLowerCase())));
  }
  for (const q of queries) {
    try {
      const snap = await getDocs(q);
      snap.docs.forEach((d) => found.set(d.id, { id: d.id, ...d.data() }));
    } catch {}
  }
  const now = Date.now();
  return [...found.values()].filter((i) => i.status === "pending" && Number(i.expiresAtMs || 0) > now);
}

export async function respondInvite(invite, user, accept) {
  if (Number(invite.expiresAtMs || 0) <= Date.now()) {
    throw new Error("這個邀請已過期，請對方重新邀請");
  }
  if (accept) {
    const groupSnap = await getDoc(doc(db, "groups", invite.groupId));
    if (!groupSnap.exists()) throw new Error("群組已不存在");
    if (groupSnap.data().status === "archived") {
      throw new Error("此群組已封存，請先請群組成員還原後再加入");
    }
    await setDoc(doc(db, "groupMembers", `${invite.groupId}_${user.userId}`), {
      groupId: invite.groupId,
      userId: user.userId,
      displayName: user.displayName || "使用者",
      pictureUrl: user.pictureUrl || "",
      role: "member",
      isGuest: false,
      joinedAt: serverTimestamp(),
    });
  }
  await updateDoc(doc(db, "invites", invite.id), {
    status: accept ? "accepted" : "declined",
    respondedAtMs: Date.now(),
  });
}

export async function ensurePersonalInviteCode(user) {
  if (user.personalInviteCode) return user.personalInviteCode;
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 8; i += 1) code += chars[Math.floor(Math.random() * chars.length)];
  // 交易確保多裝置同時產生時只保留第一組
  return runTransaction(db, async (tx) => {
    const ref = doc(db, "users", user.userId);
    const snap = await tx.get(ref);
    const existing = snap.exists() ? snap.data().personalInviteCode : "";
    if (existing) return existing;
    tx.set(ref, { personalInviteCode: code }, { merge: true });
    return code;
  });
}
