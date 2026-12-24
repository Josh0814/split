import { useState } from "react";

export default function LoginPage({ onLineLogin, onGoogleLogin, onJoinWithInviteCode, loading = false, error = "" }) {
  const [inviteCode, setInviteCode] = useState("");
  const [joining, setJoining] = useState(false);

  async function handleJoinSubmit(e) {
    e.preventDefault();
    const code = inviteCode.trim().toUpperCase();
    if (!code || !onJoinWithInviteCode) return;
    setJoining(true);
    try {
      await onJoinWithInviteCode(code);
    } finally {
      setJoining(false);
    }
  }

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        minHeight: "100vh",
        width: "100%",
        backgroundColor: "var(--bg)",
        color: "var(--text-h)",
      }}
    >
      {/* 左側珊瑚橘視覺區 */}
      <div
        style={{
          flex: "1 1 420px",
          backgroundColor: "#f0542c",
          padding: "48px 40px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          color: "#ffffff",
        }}
      >
        <div style={{ maxWidth: "420px", width: "100%" }}>
          {/* 帳單與硬幣插畫 */}
          <div
            aria-hidden="true"
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: "12px",
              marginBottom: "36px",
              position: "relative",
              height: "140px",
            }}
          >
            <div
              style={{
                width: "84px",
                height: "116px",
                backgroundColor: "#fff4ef",
                borderRadius: "8px",
                padding: "12px",
                transform: "rotate(-6deg)",
                boxShadow: "0 10px 24px rgba(0,0,0,0.16)",
              }}
            >
              <div style={{ height: "6px", background: "#f7b5a3", borderRadius: "3px", marginBottom: "8px" }} />
              <div style={{ height: "6px", background: "#f7b5a3", borderRadius: "3px", marginBottom: "8px" }} />
              <div style={{ height: "6px", background: "#f7b5a3", borderRadius: "3px", width: "65%" }} />
            </div>
            <div
              style={{
                width: "88px",
                height: "128px",
                backgroundColor: "#ffd8cc",
                borderRadius: "8px",
                padding: "12px",
                zIndex: 2,
                boxShadow: "0 12px 26px rgba(0,0,0,0.18)",
              }}
            >
              <div style={{ height: "6px", background: "#f0542c", borderRadius: "3px", marginBottom: "8px", opacity: 0.45 }} />
              <div style={{ height: "6px", background: "#f0542c", borderRadius: "3px", marginBottom: "8px", opacity: 0.45 }} />
              <div style={{ height: "8px", background: "#2a2f3a", borderRadius: "4px", marginTop: "28px" }} />
            </div>
            <div
              style={{
                width: "84px",
                height: "116px",
                backgroundColor: "#ffffff",
                borderRadius: "8px",
                padding: "12px",
                transform: "rotate(5deg)",
                boxShadow: "0 10px 24px rgba(0,0,0,0.16)",
              }}
            >
              <div style={{ height: "6px", background: "#f7b5a3", borderRadius: "3px", marginBottom: "8px" }} />
              <div style={{ height: "6px", background: "#f7b5a3", borderRadius: "3px", marginBottom: "8px" }} />
              <div style={{ height: "8px", background: "#2a2f3a", borderRadius: "4px", marginTop: "28px" }} />
            </div>
            <div
              style={{
                width: "34px",
                height: "34px",
                borderRadius: "50%",
                backgroundColor: "#fbbf24",
                border: "2px solid #fef08a",
                marginLeft: "-18px",
                marginBottom: "4px",
                zIndex: 3,
              }}
            />
          </div>

          <h1 style={{ color: "#ffffff", fontSize: "40px", lineHeight: 1.25, marginBottom: "24px" }}>
            出遊開銷，
            <br />
            一鍵分清楚。
          </h1>

          <ul
            style={{
              listStyle: "disc",
              paddingLeft: "20px",
              margin: 0,
              fontSize: "16px",
              lineHeight: 2.1,
              color: "#fff7f4",
            }}
          >
            <li>免下載，點連結就能加入群組</li>
            <li>平分、個別金額都能算</li>
            <li>旅程結束自動算出最少轉帳</li>
          </ul>
        </div>
      </div>

      {/* 右側深色登入區 */}
      <div
        style={{
          flex: "1 1 420px",
          padding: "48px 40px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: "#0f1115",
        }}
      >
        <div style={{ maxWidth: "420px", width: "100%" }}>
          {/* 品牌 Logo */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "28px" }}>
            <span
              style={{
                width: "32px",
                height: "32px",
                borderRadius: "8px",
                backgroundColor: "#f0542c",
                color: "#ffffff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: "15px",
              }}
            >
              ¥
            </span>
            <span style={{ fontSize: "17px", fontWeight: 700, color: "#f3f4f6" }}>分帳小幫手</span>
          </div>

          <h2 style={{ fontSize: "30px", fontWeight: 700, color: "#ffffff", marginBottom: "8px" }}>登入</h2>
          <p style={{ color: "#9ca3af", fontSize: "14px", marginBottom: "24px" }}>
            使用常用帳號授權登入，免填註冊表單
          </p>

          {error && (
            <div
              style={{
                backgroundColor: "rgba(239, 68, 68, 0.14)",
                border: "1px solid rgba(239, 68, 68, 0.45)",
                color: "#fca5a5",
                padding: "10px 14px",
                borderRadius: "10px",
                fontSize: "14px",
                marginBottom: "16px",
              }}
            >
              {error}
            </div>
          )}

          {/* 使用 LINE 帳號登入 */}
          <button
            type="button"
            onClick={onLineLogin}
            disabled={loading || joining}
            style={{
              width: "100%",
              backgroundColor: "#06c755",
              color: "#ffffff",
              border: "none",
              borderRadius: "12px",
              padding: "18px 20px",
              fontSize: "16px",
              fontWeight: 700,
              cursor: loading || joining ? "not-allowed" : "pointer",
              opacity: loading || joining ? 0.7 : 1,
              marginBottom: "12px",
            }}
          >
            {loading ? "正在連接 LINE..." : "使用 LINE 帳號登入"}
          </button>

          {/* 使用 Google 帳號登入 */}
          <button
            type="button"
            onClick={onGoogleLogin}
            disabled={loading || joining}
            style={{
              width: "100%",
              backgroundColor: "transparent",
              color: "#e5e7eb",
              border: "1px solid #2a2f3a",
              borderRadius: "12px",
              padding: "18px 20px",
              fontSize: "16px",
              fontWeight: 600,
              cursor: loading || joining ? "not-allowed" : "pointer",
              opacity: loading || joining ? 0.7 : 1,
            }}
          >
            使用 Google 帳號登入
          </button>

          <div
            style={{
              textAlign: "center",
              color: "#6b7280",
              fontSize: "13px",
              margin: "24px 0",
            }}
          >
            或
          </div>

          {/* 邀請碼加入 */}
          <form onSubmit={handleJoinSubmit}>
            <label
              htmlFor="login-invite-code"
              style={{ display: "block", fontSize: "14px", fontWeight: 600, color: "#e5e7eb", marginBottom: "8px" }}
            >
              有朋友給的邀請碼？
            </label>
            <div style={{ display: "flex", gap: "10px" }}>
              <input
                id="login-invite-code"
                type="text"
                placeholder="OKA4D3"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                style={{
                  flex: 1,
                  backgroundColor: "#181b21",
                  border: "1px solid #2a2f3a",
                  borderRadius: "10px",
                  padding: "12px 14px",
                  color: "#f3f4f6",
                  fontSize: "15px",
                  textTransform: "uppercase",
                  outline: "none",
                }}
              />
              <button
                type="submit"
                disabled={joining || !inviteCode.trim()}
                style={{
                  backgroundColor: "#262b36",
                  color: "#ffffff",
                  border: "1px solid #2e3442",
                  borderRadius: "10px",
                  padding: "0 20px",
                  fontSize: "15px",
                  fontWeight: 600,
                  cursor: joining || !inviteCode.trim() ? "not-allowed" : "pointer",
                  opacity: joining || !inviteCode.trim() ? 0.6 : 1,
                }}
              >
                {joining ? "加入中..." : "加入"}
              </button>
            </div>
          </form>

          <p style={{ color: "#6b7280", fontSize: "12px", lineHeight: 1.6, marginTop: "24px" }}>
            登入即表示同意服務條款與隱私權政策。帳務資料全程加密傳輸。
          </p>
        </div>
      </div>
    </div>
  );
}
