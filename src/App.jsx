import { useEffect, useState } from "react";
import { initLiffAndGetUser, logoutLiff } from "./liff";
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

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [groups, setGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [splitDetails, setSplitDetails] = useState([]);
  const [settlements, setSettlements] = useState([]);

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
  const [submittingExpense, setSubmittingExpense] = useState(false);

  async function refreshGroups(userId) {
    const list = await getUserGroups(userId);
    setGroups(list);
    return list;
  }

  async function loadGroupWorkspace(group, currentUser = user) {
    setSelectedGroup(group);
    const [memberList, expenseList, splitList, settlementList] = await Promise.all([
      getGroupMembers(group.id),
      getGroupExpenses(group.id),
      getGroupSplitDetails(group.id),
      getGroupSettlements(group.id),
    ]);

    setMembers(memberList);
    setExpenses(expenseList);
    setSplitDetails(splitList);
    setSettlements(settlementList);

    const defaultPayer =
      memberList.find((m) => m.userId === currentUser?.userId)?.userId ||
      memberList[0]?.userId ||
      "";
    setPaidByUserId(defaultPayer);
    setSelectedParticipantIds(memberList.map((m) => m.userId));
  }

  useEffect(() => {
    initLiffAndGetUser()
      .then(async (userData) => {
        if (userData) {
          setUser(userData);
          setPaymentLinkInput(userData.paymentLink || "");
          const list = await refreshGroups(userData.userId);
          if (list.length > 0) {
            await loadGroupWorkspace(list[0], userData);
          }
        }
      })
      .catch((err) => {
        console.error("初始化失敗:", err);
        setError(err.message || "登入發生錯誤");
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSavePaymentLink(e) {
    e.preventDefault();
    if (!user) return;
    setActionMsg("");
    try {
      await updateUserPaymentLink(user.userId, paymentLinkInput);
      setUser((prev) => ({ ...prev, paymentLink: paymentLinkInput.trim() }));
      setActionMsg("已更新個人收款連結！");
    } catch (err) {
      setActionMsg(err.message || "更新收款連結失敗");
    }
  }

  async function handleCreateGroup(e) {
    e.preventDefault();
    if (!groupName.trim() || !user) return;
    setActionMsg("");
    try {
      const created = await createGroup({
        name: groupName,
        description: groupDesc,
        creatorUser: user,
      });
      setGroupName("");
      setGroupDesc("");
      await refreshGroups(user.userId);
      await loadGroupWorkspace(
        {
          id: created.id,
          name: created.name,
          description: created.description,
          inviteCode: created.inviteCode,
        },
        user
      );
      setActionMsg(`已建立群組「${created.name}」，邀請碼：${created.inviteCode}`);
    } catch (err) {
      setActionMsg(err.message || "建立群組失敗");
    }
  }

  async function handleJoinGroup(e) {
    e.preventDefault();
    if (!inviteCodeInput.trim() || !user) return;
    setActionMsg("");
    try {
      const joined = await joinGroupByInviteCode({
        inviteCode: inviteCodeInput,
        user,
      });
      setInviteCodeInput("");
      await refreshGroups(user.userId);
      await loadGroupWorkspace(joined, user);
      setActionMsg(`已加入群組「${joined.name}」`);
    } catch (err) {
      setActionMsg(err.message || "加入群組失敗");
    }
  }

  async function handleAddGuest(e) {
    e.preventDefault();
    if (!selectedGroup || !guestNameInput.trim()) return;
    setActionMsg("");
    try {
      await addGuestMemberToGroup({
        groupId: selectedGroup.id,
        guestName: guestNameInput,
      });
      setGuestNameInput("");
      await loadGroupWorkspace(selectedGroup, user);
      setActionMsg("已新增同行友人至分帳名單！");
    } catch (err) {
      setActionMsg(err.message || "新增成員失敗");
    }
  }

  function toggleParticipant(userId) {
    setSelectedParticipantIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  async function handleAddExpense(e) {
    e.preventDefault();
    if (!selectedGroup || !expenseTitle.trim() || !expenseAmount) return;
    setActionMsg("");
    setSubmittingExpense(true);
    try {
      const payerObj = members.find((m) => m.userId === paidByUserId) || {
        userId: user.userId,
        displayName: user.displayName,
      };
      const participantObjs = members.filter((m) =>
        selectedParticipantIds.includes(m.userId)
      );

      await addExpenseWithEqualSplit({
        groupId: selectedGroup.id,
        title: expenseTitle,
        amount: Number(expenseAmount),
        payer: payerObj,
        participants: participantObjs,
      });

      setExpenseTitle("");
      setExpenseAmount("");
      await loadGroupWorkspace(selectedGroup, user);
      setActionMsg(`已新增消費「${expenseTitle.trim()}」並完成分帳計算`);
    } catch (err) {
      setActionMsg(err.message || "新增消費失敗");
    } finally {
      setSubmittingExpense(false);
    }
  }

  async function handleConfirmTransfer(transfer) {
    if (!selectedGroup) return;
    setActionMsg("");
    try {
      await recordSettlement({
        groupId: selectedGroup.id,
        fromUserId: transfer.fromUserId,
        fromUserName: transfer.fromUserName,
        toUserId: transfer.toUserId,
        toUserName: transfer.toUserName,
        amount: transfer.amount,
      });
      await loadGroupWorkspace(selectedGroup, user);
      setActionMsg(
        `已記錄結算：${transfer.fromUserName} 轉給 ${transfer.toUserName} $${transfer.amount}`
      );
    } catch (err) {
      setActionMsg(err.message || "結算紀錄失敗");
    }
  }

  // 計算每位成員的淨額（已代墊 - 應分攤 + 已還款給別人 - 已收到別人還款）
  function getMemberBalances() {
    const paidMap = {};
    const owedMap = {};
    const settledDeltaMap = {};

    for (const exp of expenses) {
      paidMap[exp.paidBy] = (paidMap[exp.paidBy] || 0) + Number(exp.amount || 0);
    }
    for (const sp of splitDetails) {
      owedMap[sp.userId] = (owedMap[sp.userId] || 0) + Number(sp.owedAmount || 0);
    }
    for (const st of settlements) {
      if (st.status === "confirmed") {
        const amt = Number(st.amount || 0);
        settledDeltaMap[st.fromUserId] = (settledDeltaMap[st.fromUserId] || 0) + amt;
        settledDeltaMap[st.toUserId] = (settledDeltaMap[st.toUserId] || 0) - amt;
      }
    }

    return members.map((m) => {
      const paid = Number((paidMap[m.userId] || 0).toFixed(2));
      const owed = Number((owedMap[m.userId] || 0).toFixed(2));
      const settledDelta = Number((settledDeltaMap[m.userId] || 0).toFixed(2));
      const net = Number((paid - owed + settledDelta).toFixed(2));
      return { ...m, paid, owed, net };
    });
  }

  if (loading) {
    return <div style={{ padding: "2rem", textAlign: "center" }}>正在連接 LINE 帳號...</div>;
  }

  if (error) {
    return (
      <div style={{ padding: "2rem", color: "#ef4444" }}>
        <h3>登入失敗</h3>
        <p>{error}</p>
      </div>
    );
  }

  if (!user) return null;

  const balances = selectedGroup ? getMemberBalances() : [];
  const suggestedTransfers = selectedGroup ? calculateSuggestedTransfers(balances) : [];

  return (
    <div style={{ maxWidth: "700px", margin: "2rem auto", padding: "1.5rem", fontFamily: "sans-serif" }}>
      {/* 頂部導覽與個人收款設定 */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
        <div>
          <h2 style={{ margin: 0 }}>分帳小幫手</h2>
          <small style={{ color: "#9ca3af" }}>登入身分：{user.displayName}</small>
        </div>
        <button onClick={logoutLiff} style={{ padding: "0.45rem 0.9rem", cursor: "pointer" }}>
          登出
        </button>
      </div>

      <form
        onSubmit={handleSavePaymentLink}
        style={{
          padding: "0.85rem 1rem",
          border: "1px solid #374151",
          borderRadius: "10px",
          marginBottom: "1.25rem",
          display: "flex",
          gap: "0.5rem",
          alignItems: "center",
        }}
      >
        <input
          type="text"
          placeholder="我的收款連結 / 轉帳帳號（例如 LINE Pay 連結或銀行帳號）"
          value={paymentLinkInput}
          onChange={(e) => setPaymentLinkInput(e.target.value)}
          style={{ flex: 1, padding: "0.45rem" }}
        />
        <button type="submit" style={{ padding: "0.45rem 0.85rem", cursor: "pointer" }}>
          儲存收款資訊
        </button>
      </form>

      {actionMsg && (
        <div style={{ padding: "0.75rem 1rem", marginBottom: "1rem", borderRadius: "8px", background: "#1f2937", color: "#86efac" }}>
          {actionMsg}
        </div>
      )}

      {/* 建立群組 & 加入群組 */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem", marginBottom: "1.5rem" }}>
        <form onSubmit={handleCreateGroup} style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
          <h3 style={{ marginTop: 0 }}>建立新群組</h3>
          <input
            type="text"
            placeholder="群組名稱（如：台中兩天一夜）"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            style={{ width: "100%", padding: "0.45rem", marginBottom: "0.5rem", boxSizing: "border-box" }}
            required
          />
          <input
            type="text"
            placeholder="備註說明（選填）"
            value={groupDesc}
            onChange={(e) => setGroupDesc(e.target.value)}
            style={{ width: "100%", padding: "0.45rem", marginBottom: "0.5rem", boxSizing: "border-box" }}
          />
          <button type="submit" style={{ padding: "0.45rem 0.9rem", cursor: "pointer" }}>建立</button>
        </form>

        <form onSubmit={handleJoinGroup} style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
          <h3 style={{ marginTop: 0 }}>加入現有群組</h3>
          <input
            type="text"
            placeholder="輸入 6 碼邀請碼"
            value={inviteCodeInput}
            onChange={(e) => setInviteCodeInput(e.target.value)}
            style={{ width: "100%", padding: "0.45rem", marginBottom: "0.5rem", textTransform: "uppercase", boxSizing: "border-box" }}
            required
          />
          <button type="submit" style={{ padding: "0.45rem 0.9rem", cursor: "pointer" }}>加入</button>
        </form>
      </div>

      {/* 我的群組 */}
      <div style={{ marginBottom: "1.5rem" }}>
        <h3>我的群組（{groups.length}）</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {groups.map((g) => (
            <div
              key={g.id}
              onClick={() => loadGroupWorkspace(g, user)}
              style={{
                padding: "0.8rem 1rem",
                borderRadius: "10px",
                border: selectedGroup?.id === g.id ? "2px solid #22c55e" : "1px solid #374151",
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div>
                <strong>{g.name}</strong>
                {g.description && <div style={{ fontSize: "0.85rem", color: "#9ca3af" }}>{g.description}</div>}
              </div>
              <span style={{ fontSize: "0.85rem", color: "#a7f3d0" }}>邀請碼：{g.inviteCode}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 選中群組的分帳工作區 */}
      {selectedGroup && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
          {/* 成員管理與淨額總覽 */}
          <div style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
            <h3 style={{ marginTop: 0 }}>「{selectedGroup.name}」成員與分帳餘額</h3>

            <form onSubmit={handleAddGuest} style={{ display: "flex", gap: "0.5rem", marginBottom: "0.9rem" }}>
              <input
                type="text"
                placeholder="新增同行友人姓名（免登入 LINE 也能分帳）"
                value={guestNameInput}
                onChange={(e) => setGuestNameInput(e.target.value)}
                style={{ flex: 1, padding: "0.4rem" }}
              />
              <button type="submit" style={{ padding: "0.4rem 0.85rem", cursor: "pointer" }}>
                加入成員
              </button>
            </form>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
              {balances.map((b) => (
                <div key={b.id} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.95rem" }}>
                  <span>
                    {b.displayName}{" "}
                    {b.role === "owner" ? "（建立者）" : b.role === "guest" ? "（同行友人）" : ""}
                  </span>
                  <span>
                    已付 ${b.paid} ／ 應付 ${b.owed} ／{" "}
                    <strong style={{ color: b.net > 0 ? "#4ade80" : b.net < 0 ? "#f87171" : "#d1d5db" }}>
                      {b.net > 0 ? `應收 +$${b.net}` : b.net < 0 ? `應付 -$${Math.abs(b.net)}` : "已打平"}
                    </strong>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 結算建議區塊 */}
          <div style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
            <h3 style={{ marginTop: 0 }}>結算轉帳建議</h3>
            {suggestedTransfers.length === 0 ? (
              <p style={{ color: "#9ca3af", margin: 0 }}>目前所有成員帳目皆已打平，無需轉帳！</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                {suggestedTransfers.map((t, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: "0.65rem 0.9rem",
                      borderRadius: "8px",
                      border: "1px solid #27272a",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>
                      <strong>{t.fromUserName}</strong> 應轉給 <strong>{t.toUserName}</strong>{" "}
                      <strong style={{ color: "#fbbf24" }}>${t.amount}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleConfirmTransfer(t)}
                      style={{ padding: "0.35rem 0.75rem", cursor: "pointer" }}
                    >
                      標記已還款
                    </button>
                  </div>
                ))}
              </div>
            )}

            {settlements.length > 0 && (
              <div style={{ marginTop: "0.9rem", paddingTop: "0.75rem", borderTop: "1px solid #27272a" }}>
                <div style={{ fontSize: "0.85rem", color: "#9ca3af", marginBottom: "0.4rem" }}>
                  已結清紀錄（{settlements.length}）
                </div>
                {settlements.map((st) => (
                  <div key={st.id} style={{ fontSize: "0.85rem", color: "#86efac" }}>
                    ✓ {st.fromUserName} 已轉給 {st.toUserName} ${st.amount}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 新增消費表單 */}
          <form onSubmit={handleAddExpense} style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
            <h3 style={{ marginTop: 0 }}>新增消費（平均分攤）</h3>
            <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.6rem" }}>
              <input
                type="text"
                placeholder="項目（例如：午餐、加油、門票）"
                value={expenseTitle}
                onChange={(e) => setExpenseTitle(e.target.value)}
                style={{ flex: 2, padding: "0.5rem" }}
                required
              />
              <input
                type="number"
                min="1"
                step="any"
                placeholder="金額"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                style={{ flex: 1, padding: "0.5rem" }}
                required
              />
            </div>

            <div style={{ marginBottom: "0.6rem" }}>
              <label style={{ fontSize: "0.9rem", marginRight: "0.5rem" }}>誰先代墊：</label>
              <select
                value={paidByUserId}
                onChange={(e) => setPaidByUserId(e.target.value)}
                style={{ padding: "0.4rem" }}
              >
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: "0.8rem" }}>
              <div style={{ fontSize: "0.9rem", marginBottom: "0.3rem" }}>參與分帳成員：</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
                {members.map((m) => (
                  <label key={m.userId} style={{ cursor: "pointer", fontSize: "0.9rem" }}>
                    <input
                      type="checkbox"
                      checked={selectedParticipantIds.includes(m.userId)}
                      onChange={() => toggleParticipant(m.userId)}
                    />{" "}
                    {m.displayName}
                  </label>
                ))}
              </div>
            </div>

            <button type="submit" disabled={submittingExpense} style={{ padding: "0.5rem 1.1rem", cursor: "pointer" }}>
              {submittingExpense ? "儲存中..." : "新增消費"}
            </button>
          </form>

          {/* 消費紀錄列表 */}
          <div style={{ padding: "1rem", border: "1px solid #374151", borderRadius: "12px" }}>
            <h3 style={{ marginTop: 0 }}>消費紀錄（{expenses.length}）</h3>
            {expenses.length === 0 ? (
              <p style={{ color: "#9ca3af", margin: 0 }}>尚無消費紀錄，先新增一筆吧！</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                {expenses.map((exp) => {
                  const perPerson =
                    exp.participantIds?.length > 0
                      ? (Number(exp.amount) / exp.participantIds.length).toFixed(2)
                      : exp.amount;
                  return (
                    <div
                      key={exp.id}
                      style={{
                        padding: "0.7rem 0.9rem",
                        borderRadius: "8px",
                        border: "1px solid #27272a",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <strong>{exp.title}</strong>
                        <div style={{ fontSize: "0.85rem", color: "#9ca3af" }}>
                          {exp.paidByName} 代墊 ・ {exp.participantIds?.length || 0} 人分攤（約每人 ${perPerson}）
                        </div>
                      </div>
                      <strong style={{ fontSize: "1.05rem" }}>${exp.amount}</strong>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
