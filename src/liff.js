import liff from "@line/liff";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

const LIFF_ID = "2012904886-5CessCqh";

let initialized = false;

async function ensureLiffInit() {
  if (!initialized) {
    await liff.init({ liffId: LIFF_ID });
    initialized = true;
  }
}

export async function initLiffAndGetUser() {
  await ensureLiffInit();

  // 尚未登入時不自動跳轉，回傳 null 讓畫面停留在自訂的 LoginPage
  if (!liff.isLoggedIn()) {
    return null;
  }

  // 取得 LINE 使用者基本資料
  const profile = await liff.getProfile();
  const userRef = doc(db, "users", profile.userId);
  const userSnap = await getDoc(userRef);

  const userData = {
    userId: profile.userId,
    displayName: profile.displayName,
    pictureUrl: profile.pictureUrl || "",
    statusMessage: profile.statusMessage || "",
    updatedAt: serverTimestamp(),
  };

  if (!userSnap.exists()) {
    await setDoc(userRef, {
      ...userData,
      paymentLink: "",
      createdAt: serverTimestamp(),
    });
  } else {
    await setDoc(userRef, userData, { merge: true });
  }

  const finalSnap = await getDoc(userRef);
  return finalSnap.data();
}

// 只有在使用者點擊「使用 LINE 帳號登入」時才執行跳轉
export async function loginWithLiff() {
  await ensureLiffInit();
  if (!liff.isLoggedIn()) {
    liff.login();
  }
}

export function logoutLiff() {
  if (liff.isLoggedIn()) {
    liff.logout();
    window.location.reload();
  }
}

// 分享群組邀請：支援 LINE shareTargetPicker，否則複製邀請文字到剪貼簿
export async function shareGroupInvite({ groupName, inviteCode }) {
  await ensureLiffInit();

  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const inviteUrl = `${baseUrl}?invite=${encodeURIComponent(inviteCode)}`;
  const shareText = `邀請你加入「${groupName}」一起記帳分帳！\n邀請碼：${inviteCode}\n加入連結：${inviteUrl}`;

  if (liff.isInClient() && liff.isApiAvailable("shareTargetPicker")) {
    const res = await liff.shareTargetPicker([
      {
        type: "text",
        text: shareText,
      },
    ]);
    if (res) {
      return { sharedViaLine: true, inviteUrl };
    }
    return { cancelled: true, inviteUrl };
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(shareText);
  }
  return { sharedViaLine: false, inviteUrl };
}
