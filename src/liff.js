import liff from "@line/liff";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";

const LIFF_ID = "2012904886-5CessCqh";

export async function initLiffAndGetUser() {
  await liff.init({ liffId: LIFF_ID });

  // 如果尚未登入 LINE，自動導向 LINE 登入畫面
  if (!liff.isLoggedIn()) {
    liff.login();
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
    // 第一次登入：在 Firestore users 集合建立新文件
    await setDoc(userRef, {
      ...userData,
      paymentLink: "", // 預留個人收款連結欄位
      createdAt: serverTimestamp(),
    });
  } else {
    // 已存在：更新最新頭像與名稱
    await setDoc(userRef, userData, { merge: true });
  }

  const finalSnap = await getDoc(userRef);
  return finalSnap.data();
}

export function logoutLiff() {
  if (liff.isLoggedIn()) {
    liff.logout();
    window.location.reload();
  }
}
