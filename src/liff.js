import liff from "@line/liff";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "./firebase";
import { signInWithCustomToken } from "firebase/auth";

const LIFF_ID = import.meta.env.VITE_LIFF_ID;

function getGuestUser() {
  let guestId = sessionStorage.getItem("guest_user_id");
  if (!guestId) {
    guestId = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    sessionStorage.setItem("guest_user_id", guestId);
  }
  return {
    userId: guestId,
    displayName: "測試訪客",
    pictureUrl: "",
    isGuest: true,
    paymentLink: "",
  };
}

export async function initLiffAndGetUser() {
  if (!LIFF_ID) {
    return getGuestUser();
  }

  await liff.init({ liffId: LIFF_ID });

  if (!liff.isLoggedIn()) {
    return null;
  }

  const profile = await liff.getProfile();

  // LINE 身分橋接：換 Firebase custom token，讓 Firestore 規則能驗身分
  try {
    const idToken = liff.getIDToken();
    if (idToken && auth.currentUser?.uid !== profile.userId) {
      const res = await fetch(
        "https://split-auth.justin20051102.workers.dev/auth/line",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken }),
        }
      );
      const data = await res.json();
      if (res.ok && data.token) {
        await signInWithCustomToken(auth, data.token);
        sessionStorage.removeItem("auth_bridge_retried");
      } else {
        console.warn("auth bridge failed", data);
        // ID token 過期時重新登入取得新 token（只試一次避免迴圈）
        if (!sessionStorage.getItem("auth_bridge_retried")) {
          sessionStorage.setItem("auth_bridge_retried", "1");
          liff.logout();
          liff.login({ redirectUri: window.location.href });
          return null;
        }
      }
    }
  } catch (e) {
    console.warn("auth bridge error", e);
  }
  const userRef = doc(db, "users", profile.userId);
  const snap = await getDoc(userRef);
  const existingData = snap.exists() ? snap.data() : {};

  const userPayload = {
    userId: profile.userId,
    displayName: profile.displayName || "LINE 使用者",
    pictureUrl: profile.pictureUrl || "",
    updatedAt: serverTimestamp(),
  };

  if (!snap.exists()) {
    userPayload.createdAt = serverTimestamp();
    userPayload.paymentLink = "";
  }

  await setDoc(userRef, userPayload, { merge: true });

  return {
    userId: profile.userId,
    displayName: userPayload.displayName,
    pictureUrl: userPayload.pictureUrl,
    isGuest: false,
    paymentLink: existingData.paymentLink || "",
  };
}

export async function loginWithLiff() {
  if (!LIFF_ID) {
    return getGuestUser();
  }
  if (!liff.isLoggedIn()) {
    liff.login({ redirectUri: window.location.href });
  }
  return null;
}

export async function logoutLiff() {
  sessionStorage.removeItem("guest_user_id");
  if (LIFF_ID && liff.isLoggedIn()) {
    liff.logout();
  }
}

export function buildInviteUrl(inviteCode) {
  const cleanCode = encodeURIComponent(
    String(inviteCode || "").trim().toUpperCase()
  );
  const baseUrl = LIFF_ID
    ? `https://liff.line.me/${LIFF_ID}`
    : `${window.location.origin}${window.location.pathname}`;
  return `${baseUrl}?invite=${cleanCode}`;
}

export async function shareGroupInvite({ groupName, inviteCode }) {
  const inviteUrl = buildInviteUrl(inviteCode);
  const shareText = `邀請你加入「${groupName}」分帳群組！邀請碼：${inviteCode}\n${inviteUrl}`;

  if (
    LIFF_ID &&
    typeof liff !== "undefined" &&
    liff.isInClient() &&
    liff.isApiAvailable("shareTargetPicker")
  ) {
    await liff.ready;
    const res = await liff.shareTargetPicker([
      {
        type: "flex",
        altText: `邀請你加入「${groupName}」分帳群組（邀請碼：${inviteCode}）`,
        contents: {
          type: "bubble",
          header: {
            type: "box",
            layout: "vertical",
            backgroundColor: "#1f2937",
            contents: [
              {
                type: "text",
                text: "分帳小幫手群組邀請",
                color: "#ffffff",
                weight: "bold",
                size: "md",
              },
            ],
          },
          body: {
            type: "box",
            layout: "vertical",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: String(groupName || "分帳群組"),
                weight: "bold",
                size: "lg",
                wrap: true,
              },
              {
                type: "text",
                text: `邀請碼：${inviteCode}`,
                size: "sm",
                color: "#6b7280",
              },
            ],
          },
          footer: {
            type: "box",
            layout: "vertical",
            contents: [
              {
                type: "button",
                style: "primary",
                color: "#10b981",
                action: {
                  type: "uri",
                  label: "立即加入群組",
                  uri: inviteUrl,
                },
              },
            ],
          },
        },
      },
    ]);

    if (!res) {
      return { cancelled: true };
    }
    return { sharedViaLine: true };
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(shareText);
  }
  return { sharedViaLine: false };
}

/**
 * 透過 LINE shareTargetPicker 發送催繳提醒卡片（不支援時自動改為複製文字）
 */
export async function sendPaymentReminderViaLine({
  groupName,
  fromUserName,
  toUserName,
  amountText,
  deadline,
  daysLeft,
  paymentLink,
}) {
  const safeGroupName = String(groupName || "分帳群組").trim();
  const safeFrom = String(fromUserName || "成員").trim();
  const safeTo = String(toUserName || "收款人").trim();
  const safeAmount = String(amountText || "NT$ 0").trim();
  const safeLink = String(paymentLink || "").trim();
  const liffEntryUrl = LIFF_ID
    ? `https://liff.line.me/${LIFF_ID}`
    : window.location.origin;

  const statusText =
    daysLeft < 0
      ? `已逾期 ${Math.abs(daysLeft)} 天（截止日：${deadline || "未設定"}）`
      : daysLeft === 0
      ? `今天就是結清日（${deadline || "未設定"}）`
      : daysLeft === 1
      ? `明天就是結清日（${deadline || "未設定"}）`
      : deadline
      ? `結清截止日：${deadline}`
      : "結清提醒";

  const fallbackText = [
    `【分帳催繳通知】${safeGroupName}`,
    `⏰ ${statusText}`,
    `💸 ${safeFrom} 需轉帳給 ${safeTo}：${safeAmount}`,
    safeLink ? `🔗 收款資訊：${safeLink}` : "",
    `👉 開啟分帳小幫手：${liffEntryUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  // LINE 內建瀏覽器，或外部瀏覽器已用 LINE 登入，都嘗試開啟好友選擇器
  if (LIFF_ID && (liff.isInClient() || liff.isLoggedIn())) {
    await liff.ready;

    if (!liff.isApiAvailable("shareTargetPicker")) {
      throw new Error(
        "此 LIFF 尚未啟用 shareTargetPicker，請到 LINE Developers Console 開啟後再試。"
      );
    }

    const bodyContents = [
      {
        type: "text",
        text: safeGroupName,
        weight: "bold",
        size: "lg",
        wrap: true,
      },
      {
        type: "text",
        text: statusText,
        size: "xs",
        color: "#ef4444",
        wrap: true,
      },
      {
        type: "separator",
        margin: "md",
      },
      {
        type: "text",
        text: `${safeFrom} → ${safeTo}`,
        size: "md",
        weight: "bold",
        margin: "md",
        wrap: true,
      },
      {
        type: "text",
        text: safeAmount,
        size: "xl",
        weight: "bold",
        color: "#10b981",
      },
    ];

    if (safeLink) {
      bodyContents.push({
        type: "text",
        text: `收款資訊：${safeLink}`,
        size: "xs",
        color: "#6b7280",
        wrap: true,
        margin: "sm",
      });
    }

    const res = await liff.shareTargetPicker([
      {
        type: "flex",
        altText: `【分帳催繳】${safeGroupName}：${safeFrom} 需轉帳 ${safeAmount} 給 ${safeTo}`,
        contents: {
          type: "bubble",
          header: {
            type: "box",
            layout: "vertical",
            backgroundColor: daysLeft <= 1 ? "#f0542c" : "#1f2937",
            contents: [
              {
                type: "text",
                text: daysLeft === 1 ? "⏰ 明日結清提醒" : "💸 分帳催繳通知",
                color: "#ffffff",
                weight: "bold",
                size: "md",
              },
            ],
          },
          body: {
            type: "box",
            layout: "vertical",
            spacing: "sm",
            contents: bodyContents,
          },
          footer: {
            type: "box",
            layout: "vertical",
            contents: [
              {
                type: "button",
                style: "primary",
                color: "#f0542c",
                action: {
                  type: "uri",
                  label: "前往分帳小幫手結算",
                  uri: liffEntryUrl,
                },
              },
            ],
          },
        },
      },
    ]);

    if (!res) {
      return { cancelled: true };
    }
    return { sharedViaLine: true };
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(fallbackText);
  }
  return { sharedViaLine: false };
}