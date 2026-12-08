import React, { useState } from "react";
import { buildInviteUrl, shareGroupInvite } from "../liff";

export default function GroupInviteQrCode({ group, onInviteSuccess }) {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const groupName = group?.name || "分帳群組";
  const inviteCode = String(group?.inviteCode || "").trim().toUpperCase();
  const inviteUrl = inviteCode ? buildInviteUrl(inviteCode) : "";

  const qrImageUrl = inviteUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=12&data=${encodeURIComponent(
        inviteUrl
      )}`
    : "";

  async function handleCopyLink() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setStatusMsg("已複製群組邀請連結，可貼上或轉傳給成員。");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setStatusMsg("複製失敗，請手動長按下方連結複製。");
    }
  }

  async function handleShareLine() {
    if (!inviteCode || sharing) return;
    setSharing(true);
    setStatusMsg("");
    try {
      const result = await shareGroupInvite({ groupName, inviteCode });
      if (result?.sharedViaLine) {
        setStatusMsg("已透過 LINE 分享群組邀請卡片！");
      } else if (result?.cancelled) {
        setStatusMsg("已取消分享。");
      } else {
        setStatusMsg("已複製群組邀請文字，請貼到 LINE 聊天室傳送。");
      }
      onInviteSuccess?.(result);
    } catch (err) {
      setStatusMsg(err?.message || "分享時發生錯誤，請稍後再試。");
    } finally {
      setSharing(false);
    }
  }

  if (!inviteCode) {
    return (
      <div
        style={{
          padding: "1rem",
          borderRadius: "12px",
          backgroundColor: "#18181b",
          border: "1px solid #27272a",
          color: "#a1a1aa",
          fontSize: "0.9rem",
        }}
      >
        目前尚未取得群組邀請碼，請先選擇或建立一個群組。
      </div>
    );
  }

  return (
    <div
      style={{
        marginTop: "1rem",
        padding: "1.25rem",
        borderRadius: "14px",
        backgroundColor: "#18181b",
        border: "1px solid #27272a",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "0.75rem",
      }}
    >
      <div style={{ fontWeight: 700, fontSize: "1rem", textAlign: "center" }}>
        掃描 QR Code 加入「{groupName}」
      </div>

      <div style={{ fontSize: "0.85rem", color: "#a1a1aa", textAlign: "center" }}>
        請對方使用手機相機或 LINE 掃描下方條碼，即可開啟並加入群組
      </div>

      <img
        src={qrImageUrl}
        alt={`${groupName} 邀請 QR Code`}
        width={220}
        height={220}
        style={{
          borderRadius: "12px",
          backgroundColor: "#ffffff",
          padding: "8px",
          display: "block",
        }}
      />

      <div
        style={{
          padding: "0.45rem 0.9rem",
          borderRadius: "999px",
          backgroundColor: "#27272a",
          fontSize: "0.9rem",
          fontWeight: 600,
          letterSpacing: "0.08em",
        }}
      >
        邀請碼：{inviteCode}
      </div>

      <div
        style={{
          width: "100%",
          maxWidth: "360px",
          padding: "0.6rem 0.75rem",
          borderRadius: "8px",
          backgroundColor: "#09090b",
          border: "1px solid #27272a",
          fontSize: "0.78rem",
          color: "#d4d4d8",
          wordBreak: "break-all",
          textAlign: "center",
        }}
      >
        {inviteUrl}
      </div>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.6rem",
          justifyContent: "center",
          width: "100%",
        }}
      >
        <button
          type="button"
          onClick={handleShareLine}
          disabled={sharing}
          style={{
            padding: "0.6rem 1rem",
            borderRadius: "8px",
            border: "none",
            backgroundColor: "#10b981",
            color: "#ffffff",
            fontWeight: 600,
            cursor: sharing ? "not-allowed" : "pointer",
            opacity: sharing ? 0.7 : 1,
          }}
        >
          {sharing ? "分享中..." : "LINE 分享邀請"}
        </button>

        <button
          type="button"
          onClick={handleCopyLink}
          style={{
            padding: "0.6rem 1rem",
            borderRadius: "8px",
            border: "1px solid #3f3f46",
            backgroundColor: "#27272a",
            color: "#ffffff",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {copied ? "已複製連結" : "複製邀請連結"}
        </button>
      </div>

      {statusMsg && (
        <div
          style={{
            fontSize: "0.82rem",
            color: "#34d399",
            textAlign: "center",
          }}
        >
          {statusMsg}
        </div>
      )}
    </div>
  );
}
