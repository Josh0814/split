import { useEffect, useMemo, useState } from "react";
import { initLiffAndGetUser, loginWithLiff, logoutLiff } from "./liff";
import {
  createGroup,
  joinGroupByInviteCode,
  getUserGroups,
  getGroupMembers,
  addGuestMemberToGroup,
} from "./services/groupService";
import {
  addExpenseWithEqualSplit,
  getGroupExpenses,
  getGroupSplitDetails,
} from "./services/expenseService";
import {
  updateUserPaymentLink,
  recordSettlement,
  getGroupSettlements,
  calculateSuggestedTransfers,
} from "./services/settlementService";
import LoginPage from "./pages/LoginPage";
import "./App.css";

const COVER_PALETTES = [
  "linear-gradient(135deg, #f0542c, #d9381e)",
  "linear-gradient(135deg, #10b981, #059669)",
  "linear-gradient(135deg, #3b82f6, #2563eb)",
];

function toSafeNumber(val) {
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [groups, setGroups] = useState([]);
  const [groupSnapshots, setGroupSnapshots] = useState({});
  const [activeGroup, setActiveGroup] = useState(null);
  const [activeTab, setActiveTab] = useState("expenses");

  const [members, setMembers] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [splitDetails, setSplitDetails] = useState([]);
  const [settlements, setSettlements] = useState([]);

  const [modalMode, setModalMode] = useState(null);
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [guestNameInput, setGuestNameInput] = useState("");
  const [paymentLinkInput, setPaymentLinkInput] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [paidByUserId, setPaidByUserId] = useState("");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState([]);

  function calcBalances(memberList, expenseList, splitList, settlementList) {
    const paid = {};
    const owed = {};
    const settled = {};

    for (const e of expenseList) {
      paid[e.paidBy] = (paid[e.paidBy] || 0) + toSafeNumber(e.amount);
    }
    for (const s of splitList) {
      owed[s.userId] = (owed[s.userId] || 0) + toSafeNumber(s.owedAmount);
    }
    for (const st of settlementList) {
      if (st.status === "confirmed") {
        const a = toSafeNumber(st.amount);
        settled[st.fromUserId] = (settled[st.fromUserId] || 0) + a;
        settled[st.toUserId] = (settled[st.toUserId] || 0) - a;
      }
    }

    return memberList.map((m) => {
      const p = Number((paid[m.userId] || 0).toFixed(2));
      const o = Number((owed[m.userId] || 0).toFixed(2));
      const net = Number((p - o + (settled[m.userId] || 0)).toFixed(2));
      return { ...m, paid: p, owed: o, net };
    });
  }

  async function loadGroupsAndStats(userId) {
    const list = await getUserGroups(userId);
    setGroups(list);
    const now = new Date();

    const entries = await Promise.all(
      list.map(async (g) => {
        try {
          const [mList, eList, spList, stList] = await Promise.all([
            getGroupMembers(g.id),
            getGroupExpenses(g.id),
            getGroupSplitDetails(g.id),
            getGroupSettlements(g.id),
          ]);
          const bal = calcBalances(mList, eList, spList, stList);
          const myNet = toSafeNumber(bal.find((b) => b.userId === userId)?.net);
          const monthly = eList.reduce((sum, item) => {
            const amt = toSafeNumber(item.amount);
            const dt = item.createdAt?.toDate
              ? item.createdAt.toDate()
              : item.createdAt
              ? new Date(item.createdAt)
              : null;
            if (!dt || Number.isNaN(dt.getTime())) return sum + amt;
            return dt.getFullYear() === now.getFullYear() &&
              dt.getMonth() === now.getMonth()
              ? sum + amt
              : sum;
          }, 0);
          return [
            g.id,
            {
              memberCount: mList.length,
              myNet,
              monthly: Number(monthly.toFixed(2)),
            },
          ];
        } catch {
          return [g.id, { memberCount: 1, myNet: 0, monthly: 0 }];
        }
      })
    );

    setGroupSnapshots(Object.fromEntries(entries));
  }

  async function openGroup(group, currentUser = user) {
    setActiveGroup(group);
    setActiveTab("expenses");
    setShowAddExpense(false);
    setExpenses([]);
    setMembers([]);
    setSplitDetails([]);
    setSettlements([]);

    try {
      const [mList, eList, spList, stList] = await Promise.all([
        getGroupMembers(group.id),
        getGroupExpenses(group.id),
        getGroupSplitDetails(group.id),
        getGroupSettlements(group.id),
      ]);
      setMembers(mList);
      setExpenses(eList);
      setSplitDetails(spList);
      setSettlements(stList);
      setPaidByUserId(
        mList.find((m) => m.userId === currentUser?.userId)?.userId ||
          mList[0]?.userId ||
          ""
      );
      setSelectedParticipantIds(mList.map((m) => m.userId));
    } catch (err) {
      setActionMsg(err.message || "載入群組資料失敗");
    }
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const u = await initLiffAndGetUser();
        if (u) {
          setUser(u);
          setPaymentLinkInput(u.paymentLink || "");
          const pending = sessionStorage.getItem("pendingInviteCode");
          if (pending) {
            sessionStorage.removeItem("pendingInviteCode");
            try {
              const joined = await joinGroupByInviteCode({
                inviteCode: pending,
                user: u,
              });
              await loadGroupsAndStats(u.userId);
              await openGroup(joined, u);
              setActionMsg(`已加入「${joined.name}」`);
              return;
            } catch (err) {
              setActionMsg(err.message || "加入群組失敗");
            }
          }
          await loadGroupsAndStats(u.userId);
        }
      } catch (err) {
        setError(err.message || "登入發生錯誤");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const overallStats = useMemo(() => {
    let toReceive = 0;
    let toPay = 0;
    let monthly = 0;

    for (const g of groups) {
      const s = groupSnapshots[g.id];
      if (!s) continue;
      const net = toSafeNumber(s.myNet);
      if (net > 0) toReceive += net;
      if (net < 0) toPay += Math.abs(net);
      monthly += toSafeNumber(s.monthly);
    }

    return {
      toReceive: Number(toReceive.toFixed(2)),
      toPay: Number(toPay.toFixed(2)),
      monthly: Number(monthly.toFixed(2)),
    };
  }, [groups, groupSnapshots]);

  const balances = useMemo(
    () =>
      activeGroup
        ? calcBalances(members, expenses, splitDetails, settlements)
        : [],
    [activeGroup, members, expenses, splitDetails, settlements]
  );

  const transfers = useMemo(
    () => (activeGroup ? calculateSuggestedTransfers(balances) : []),
    [activeGroup, balances]
  );

  if (loading && !user) {
    return (
      <div style={{ padding: "4rem", textAlign: "center", color: "#9ca3af" }}>
        正在連接 LINE 帳號...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLineLogin={loginWithLiff}
        onJoinWithInviteCode={async (code) => {
          sessionStorage.setItem("pendingInviteCode", code);
          await loginWithLiff();
        }}
        loading={loading}
        error={error}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div
            className="brand-badge"
            onClick={() => {
              setActiveGroup(null);
              loadGroupsAndStats(user.userId);
            }}
          >
            <div className="brand-icon">¥</div>
            <span>分帳小幫手</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setModalMode("payment")}
            >
              收款連結
            </button>
            <span style={{ fontSize: "0.88rem" }}>{user.displayName}</span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={async () => {
                await logoutLiff();
                setUser(null);
                setGroups([]);
                setActiveGroup(null);
              }}
            >
              登出
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {actionMsg && (
          <div
            className="card-surface"
            style={{
              marginBottom: "1rem",
              color: "#6ee7b7",
              borderColor: "rgba(34,197,139,0.4)",
            }}
          >
            {actionMsg}
          </div>
        )}

        {!activeGroup ? (
          <>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "1rem",
                marginBottom: "1.25rem",
              }}
            >
              <h1 style={{ margin: 0, fontSize: "1.5rem" }}>我的群組</h1>
              <div style={{ display: "flex", gap: "0.6rem" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setModalMode("join")}
                >
                  輸入邀請碼
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setModalMode("create")}
                >
                  ＋ 建立新群組
                </button>
              </div>
            </div>

            <div className="summary-grid">
              <div className="stat-card">
                <div className="stat-label">總共會收回</div>
                <div className="stat-value" style={{ color: "#22c58b" }}>
                  +${overallStats.toReceive}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">總共要付出</div>
                <div className="stat-value" style={{ color: "#f0542c" }}>
                  -${overallStats.toPay}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">本月記帳</div>
                <div className="stat-value">${overallStats.monthly}</div>
              </div>
            </div>

            <div className="groups-grid">
              {groups.map((g, i) => (
                <div
                  key={g.id}
                  className="group-card"
                  onClick={() => openGroup(g, user)}
                >
                  <div
                    className="group-cover"
                    style={{
                      background: COVER_PALETTES[i % COVER_PALETTES.length],
                    }}
                  >
                    <span className="group-tag">分帳群組</span>
                    <span className="group-code-pill">#{g.inviteCode}</span>
                  </div>
                  <div style={{ padding: "1rem" }}>
                    <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>
                      {g.name}
                    </div>
                    <div
                      style={{
                        fontSize: "0.85rem",
                        color: "#9ca3af",
                        marginTop: "0.25rem",
                      }}
                    >
                      {g.description ||
                        `${groupSnapshots[g.id]?.memberCount || 1} 位成員`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ marginBottom: "1rem" }}
              onClick={() => {
                setActiveGroup(null);
                loadGroupsAndStats(user.userId);
              }}
            >
              ← 返回我的群組
            </button>

            <div
              className="card-surface"
              style={{
                marginBottom: "1rem",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "1rem",
              }}
            >
              <div>
                <h1 style={{ margin: 0, fontSize: "1.4rem" }}>
                  {activeGroup.name}
                </h1>
                <small style={{ color: "#9ca3af" }}>
                  邀請碼：{activeGroup.inviteCode}
                </small>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setActiveTab("expenses");
                  setShowAddExpense((p) => !p);
                }}
              >
                {showAddExpense ? "收起表單" : "＋ 記一筆"}
              </button>
            </div>

            <div className="card-surface" style={{ marginBottom: "1rem" }}>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!guestNameInput.trim()) return;
                  try {
                    await addGuestMemberToGroup({
                      groupId: activeGroup.id,
                      guestName: guestNameInput.trim(),
                    });
                    setGuestNameInput("");
                    setActionMsg("已新增同行友人");
                    await openGroup(activeGroup, user);
                    await loadGroupsAndStats(user.userId);
                  } catch (err) {
                    setActionMsg(err.message || "新增友人失敗");
                  }
                }}
                style={{
                  display: "flex",
                  gap: "0.5rem",
                  marginBottom: "0.85rem",
                }}
              >
                <input
                  type="text"
                  className="input-dark"
                  placeholder="新增同行友人姓名"
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary">
                  ＋ 加入
                </button>
              </form>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                {balances.map((m) => (
                  <span
                    key={m.id}
                    style={{
                      padding: "0.3rem 0.7rem",
                      borderRadius: "999px",
                      backgroundColor: "#0f1115",
                      border: "1px solid #2a2f3a",
                      fontSize: "0.85rem",
                    }}
                  >
                    {m.displayName}
                  </span>
                ))}
              </div>
            </div>

            <div className="tab-bar">
              <button
                type="button"
                className={`tab-btn ${activeTab === "expenses" ? "active" : ""}`}
                onClick={() => setActiveTab("expenses")}
              >
                消費紀錄（{expenses.length}）
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === "balances" ? "active" : ""}`}
                onClick={() => setActiveTab("balances")}
              >
                成員餘額（{balances.length}）
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === "settle" ? "active" : ""}`}
                onClick={() => setActiveTab("settle")}
              >
                結算建議（{transfers.length}）
              </button>
            </div>

            {activeTab === "expenses" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.9rem",
                }}
              >
                {showAddExpense && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!expenseTitle.trim() || !expenseAmount) return;
                      if (selectedParticipantIds.length === 0) {
                        setActionMsg("請至少勾選一位參與分攤的成員");
                        return;
                      }
                      try {
                        const payer =
                          members.find((m) => m.userId === paidByUserId) || {
                            userId: user.userId,
                            displayName: user.displayName,
                          };
                        const parts = members.filter((m) =>
                          selectedParticipantIds.includes(m.userId)
                        );
                        await addExpenseWithEqualSplit({
                          groupId: activeGroup.id,
                          title: expenseTitle.trim(),
                          amount: toSafeNumber(expenseAmount),
                          payer,
                          participants: parts,
                        });
                        setExpenseTitle("");
                        setExpenseAmount("");
                        setShowAddExpense(false);
                        setActionMsg("已新增消費紀錄");
                        await openGroup(activeGroup, user);
                        await loadGroupsAndStats(user.userId);
                      } catch (err) {
                        setActionMsg(err.message || "新增消費失敗");
                      }
                    }}
                    className="card-surface"
                  >
                    <h3 style={{ marginTop: 0 }}>新增消費（平均分攤）</h3>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "2fr 1fr",
                        gap: "0.6rem",
                        marginBottom: "0.75rem",
                      }}
                    >
                      <input
                        type="text"
                        className="input-dark"
                        placeholder="項目"
                        value={expenseTitle}
                        onChange={(e) => setExpenseTitle(e.target.value)}
                        required
                      />
                      <input
                        type="number"
                        min="1"
                        step="any"
                        className="input-dark"
                        placeholder="金額"
                        value={expenseAmount}
                        onChange={(e) => setExpenseAmount(e.target.value)}
                        required
                      />
                    </div>
                    <div style={{ marginBottom: "0.75rem" }}>
                      <label
                        style={{
                          fontSize: "0.85rem",
                          color: "#9ca3af",
                          marginRight: "0.5rem",
                        }}
                      >
                        誰先代墊：
                      </label>
                      <select
                        className="select-dark"
                        style={{ maxWidth: "220px" }}
                        value={paidByUserId}
                        onChange={(e) => setPaidByUserId(e.target.value)}
                      >
                        {members.map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {m.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "0.6rem",
                        marginBottom: "0.9rem",
                      }}
                    >
                      {members.map((m) => (
                        <label
                          key={m.userId}
                          style={{ fontSize: "0.88rem", cursor: "pointer" }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedParticipantIds.includes(m.userId)}
                            onChange={() =>
                              setSelectedParticipantIds((p) =>
                                p.includes(m.userId)
                                  ? p.filter((id) => id !== m.userId)
                                  : [...p, m.userId]
                              )
                            }
                          />{" "}
                          {m.displayName}
                        </label>
                      ))}
                    </div>
                    <button type="submit" className="btn btn-primary">
                      確認新增
                    </button>
                  </form>
                )}

                {expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="card-surface"
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <div>
                      <strong>{exp.title}</strong>
                      <div style={{ fontSize: "0.85rem", color: "#9ca3af" }}>
                        {exp.paidByName} 代墊 ・{" "}
                        {exp.participantIds?.length || 0} 人分攤
                      </div>
                    </div>
                    <strong>${toSafeNumber(exp.amount)}</strong>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "balances" && (
              <div
                className="card-surface"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
                }}
              >
                {balances.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "0.6rem 0",
                      borderBottom: "1px solid #2a2f3a",
                    }}
                  >
                    <span>
                      {b.displayName}（已付 ${b.paid} / 應付 ${b.owed}）
                    </span>
                    <strong
                      style={{
                        color:
                          b.net > 0
                            ? "#22c58b"
                            : b.net < 0
                            ? "#f0542c"
                            : "#9ca3af",
                      }}
                    >
                      {b.net > 0
                        ? `應收 +$${b.net}`
                        : b.net < 0
                        ? `應付 -$${Math.abs(b.net)}`
                        : "已打平"}
                    </strong>
                  </div>
                ))}
              </div>
            )}

            {activeTab === "settle" && (
              <div
                className="card-surface"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.7rem",
                }}
              >
                {transfers.length === 0 ? (
                  <p style={{ color: "#9ca3af", margin: 0 }}>
                    目前帳目皆已打平！
                  </p>
                ) : (
                  transfers.map((t, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <span>
                        <strong>{t.fromUserName}</strong> 轉給{" "}
                        <strong>{t.toUserName}</strong>{" "}
                        <strong style={{ color: "#fbbf24" }}>${t.amount}</strong>
                      </span>
                      <button
                        type="button"
                        className="btn btn-success"
                        onClick={async () => {
                          try {
                            await recordSettlement({
                              groupId: activeGroup.id,
                              ...t,
                            });
                            setActionMsg("已記錄還款");
                            await openGroup(activeGroup, user);
                            await loadGroupsAndStats(user.userId);
                          } catch (err) {
                            setActionMsg(err.message || "記錄還款失敗");
                          }
                        }}
                      >
                        標記已還款
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </main>

      {modalMode && (
        <div className="modal-backdrop" onClick={() => setModalMode(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            {modalMode === "create" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!groupName.trim()) return;
                  try {
                    const created = await createGroup({
                      name: groupName.trim(),
                      description: groupDesc.trim(),
                      creatorUser: user,
                    });
                    setGroupName("");
                    setGroupDesc("");
                    setModalMode(null);
                    setActionMsg(`已建立「${created.name}」`);
                    await loadGroupsAndStats(user.userId);
                    await openGroup(created, user);
                  } catch (err) {
                    setActionMsg(err.message || "建立群組失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>建立新群組</h3>
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "0.65rem" }}
                  placeholder="群組名稱"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  required
                  autoFocus
                />
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "1rem" }}
                  placeholder="備註說明（選填）"
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "0.5rem",
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setModalMode(null)}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary">
                    建立
                  </button>
                </div>
              </form>
            )}
            {modalMode === "join" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!inviteCodeInput.trim()) return;
                  try {
                    const joined = await joinGroupByInviteCode({
                      inviteCode: inviteCodeInput.trim(),
                      user,
                    });
                    setInviteCodeInput("");
                    setModalMode(null);
                    setActionMsg(`已加入「${joined.name}」`);
                    await loadGroupsAndStats(user.userId);
                    await openGroup(joined, user);
                  } catch (err) {
                    setActionMsg(err.message || "加入群組失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>加入現有群組</h3>
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "1rem", textTransform: "uppercase" }}
                  placeholder="輸入 6 碼邀請碼"
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value)}
                  required
                  autoFocus
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "0.5rem",
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setModalMode(null)}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary">
                    加入
                  </button>
                </div>
              </form>
            )}
            {modalMode === "payment" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await updateUserPaymentLink(user.userId, paymentLinkInput);
                    setUser((p) => ({
                      ...p,
                      paymentLink: paymentLinkInput.trim(),
                    }));
                    setModalMode(null);
                    setActionMsg("已更新個人收款連結！");
                  } catch (err) {
                    setActionMsg(err.message || "更新收款連結失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>個人收款資訊</h3>
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "1rem" }}
                  placeholder="LINE Pay 連結或銀行帳號"
                  value={paymentLinkInput}
                  onChange={(e) => setPaymentLinkInput(e.target.value)}
                  autoFocus
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "0.5rem",
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setModalMode(null)}
                  >
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary">
                    儲存
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
