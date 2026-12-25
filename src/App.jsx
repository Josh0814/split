import { useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, getDoc, onSnapshot, query, where } from "firebase/firestore";
import { db } from "./firebase";
import {
  initLiffAndGetUser,
  loginWithLiff,
  loginWithGoogle,
  logoutLiff,
  shareGroupInvite,
  sendPaymentReminderViaLine,
} from "./liff";
import {
  createGroup,
  joinGroupByInviteCode,
  getUserGroups,
  getGroupMembers,
  addGuestMemberToGroup,
  removeGuestMember,
  updateDisplayName,
  leaveGroup,
  archiveGroup,
  unarchiveGroup,
  updateGroupDeadline,
} from "./services/groupService";
import {
  addExpenseWithEqualSplit,
  addExpenseWithCustomSplit,
  updateExpense,
  getGroupExpenses,
  getGroupSplitDetails,
  deleteExpense,
} from "./services/expenseService";
import {
  updateUserPaymentLink,
  recordSettlement,
  confirmSettlement,
  deleteSettlement,
  getGroupSettlements,
  calculateSuggestedTransfers,
} from "./services/settlementService";
import {
  SUPPORTED_CURRENCIES,
  fetchRatesToTwd,
  formatForeignAmount,
} from "./services/currencyService";
import { logActivity, getGroupActivities } from "./services/activityService";
import {
  createInvite,
  getMyPendingInvites,
  respondInvite,
  ensurePersonalInviteCode,
} from "./services/inviteService";
import {
  decodeQrFromImageFile,
  scanInvoiceWithCamera,
  ocrReceipt,
} from "./services/invoiceService";
import LoginPage from "./pages/LoginPage";
import GroupInviteQrCode from "./components/GroupInviteQrCode";
import "./App.css";

const COVER_PALETTES = [
  "linear-gradient(135deg, #f0542c, #d9381e)",
  "linear-gradient(135deg, #10b981, #059669)",
  "linear-gradient(135deg, #8b5cf6, #6d28d9)",
  "linear-gradient(135deg, #3b82f6, #2563eb)",
];

const AVATAR_COLORS = ["#f0542c", "#10b981", "#8b5cf6", "#f59e0b", "#3b82f6"];
const MAX_EXPENSE_AMOUNT_TWD = 10_000_000;

// BUG-09: 各幣別小數位數規則（JPY / KRW 僅整數，其餘最多 2 位）
const ZERO_DECIMAL_CURRENCIES = new Set(["JPY", "KRW"]);
function getCurrencyStep(code) {
  return ZERO_DECIMAL_CURRENCIES.has(code) || code === "TWD" ? "1" : "0.01";
}
function roundByCurrency(amount, code) {
  const n = toSafeNumber(amount);
  return ZERO_DECIMAL_CURRENCIES.has(code)
    ? Math.round(n)
    : Number(n.toFixed(2));
}

// 金額輸入不顯示無意義的前導零（05151 -> 5151），但保留 0 與 0.5
function stripLeadingZeros(value) {
  return String(value).replace(/^0+(?=\d)/, "");
}

function toSafeNumber(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  if (Math.abs(num) > MAX_EXPENSE_AMOUNT_TWD * 100) return 0;
  return num;
}

function toCents(val) {
  return Math.round(toSafeNumber(val) * 100);
}

function fromCents(cents) {
  return Number((cents / 100).toFixed(2));
}

function formatNTD(val) {
  const n = toSafeNumber(val);
  return `NT$ ${n.toLocaleString("zh-TW", {
    maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
  })}`;
}

function formatExpenseDateTime(createdAt) {
  if (!createdAt) return "";
  const dt = createdAt?.toDate
    ? createdAt.toDate()
    : createdAt instanceof Date
    ? createdAt
    : new Date(createdAt);

  if (Number.isNaN(dt.getTime())) return "";

  return dt.toLocaleString("zh-TW", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function compressImageToDataUrl(file, maxSide = 720, quality = 0.78) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) {
      reject(new Error("請選擇有效的圖片檔案（JPG / PNG / WebP）"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const targetW = Math.round(img.width * scale);
        const targetH = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error("圖片讀取失敗，請換一張再試"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("無法讀取選取的檔案"));
    reader.readAsDataURL(file);
  });
}

function addDaysToDateStr(baseDateStr, addDays) {
  const base = baseDateStr
    ? new Date(`${baseDateStr}T00:00:00`)
    : new Date();
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + addDays);
    return fallback.toISOString().slice(0, 10);
  }
  const next = new Date(base);
  next.setDate(next.getDate() + addDays);
  const y = next.getFullYear();
  const m = String(next.getMonth() + 1).padStart(2, "0");
  const d = String(next.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getDeadlineStatus(deadlineStr) {
  if (!deadlineStr) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${deadlineStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;

  const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    const severity =
      overdueDays >= 8 ? "critical" : overdueDays >= 3 ? "warning" : "mild";
    const severityLabel =
      severity === "critical"
        ? "高優先逾期"
        : severity === "warning"
        ? "中度逾期"
        : "剛逾期";
    return {
      isOverdue: true,
      isTomorrow: false,
      severity,
      severityLabel,
      days: overdueDays,
      shortBadge: `已逾期 ${overdueDays} 天`,
      label: `已逾期 ${overdueDays} 天（截止日 ${deadlineStr}）`,
    };
  }
  if (diffDays === 0) {
    return {
      isOverdue: false,
      isTomorrow: false,
      severity: "today",
      severityLabel: "今日到期",
      days: 0,
      shortBadge: "今天結清",
      label: `今天就是結清日（${deadlineStr}）`,
    };
  }
  if (diffDays === 1) {
    return {
      isOverdue: false,
      isTomorrow: true,
      severity: "soon",
      severityLabel: "明日到期",
      days: 1,
      shortBadge: "剩 1 天",
      label: `明天就是結清日！（截止日 ${deadlineStr}）`,
    };
  }
  return {
    isOverdue: false,
    isTomorrow: false,
    severity: "normal",
    severityLabel: "期限內",
    days: diffDays,
    shortBadge: `剩 ${diffDays} 天`,
    label: `距離結清日還有 ${diffDays} 天（${deadlineStr}）`,
  };
}

function parseExpenseCategoryAndTitle(rawTitle = "") {
  const match = String(rawTitle).match(/^\[([^\]]+)\]\s*(.*)$/);
  if (match) {
    return { category: match[1], title: match[2] };
  }
  return { category: "餐飲", title: String(rawTitle) };
}

const BANK_CODES = [
  ["004","臺灣銀行"],["005","土地銀行"],["006","合作金庫"],["007","第一銀行"],["008","華南銀行"],["009","彰化銀行"],["011","上海商銀"],["012","台北富邦"],["013","國泰世華"],["017","兆豐銀行"],["021","花蓮二信"],["048","王道銀行"],["050","臺灣企銀"],["052","渣打銀行"],["053","台中銀行"],["054","京城銀行"],["081","匯豐銀行"],["101","瑞興銀行"],["102","華泰銀行"],["103","新光銀行"],["108","陽信銀行"],["118","板信銀行"],["147","三信銀行"],["700","中華郵政"],["803","聯邦銀行"],["806","元大銀行"],["807","永豐銀行"],["808","玉山銀行"],["809","凱基銀行"],["810","星展銀行"],["812","台新銀行"],["822","中國信託"],["824","連線銀行"],["823","將來銀行"],["826","樂天銀行"],
];
const EXPENSE_CATEGORIES = ["餐飲", "交通", "住宿", "門票", "購物", "其他"];

// 篩選用分類：無 [分類] 前綴的舊帳目歸「其他」（不影響編輯流程的預設餐飲）
function getExpenseFilterCategory(exp) {
  const match = String(exp?.title || "").match(/^\[([^\]]+)\]\s*/);
  if (match && EXPENSE_CATEGORIES.includes(match[1])) return match[1];
  return "其他";
}

function splitMemoryKey(groupId, userId) {
  return `split-memory:${groupId}:${userId}`;
}


function normalizePaymentMethods(source) {
  const list = Array.isArray(source?.paymentMethods) ? source.paymentMethods : [];
  const cleaned = list.slice(0, 5).map((m, i) => ({
    id: String(m?.id || `pm_${i}`),
    label: String(m?.label || "").trim(),
    account: String(m?.account || "").trim(),
    qrImage: String(m?.qrImage || ""),
  })).filter((m) => m.label || m.account || m.qrImage);
  if (cleaned.length) return cleaned;
  const link = String(source?.paymentLink || "").trim();
  const qr = String(source?.paymentQrImage || "");
  if (link || qr) return [{ id: "pm_legacy", label: "", account: link, qrImage: qr }];
  return [];
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [groups, setGroups] = useState([]);
  const [archivedGroups, setArchivedGroups] = useState([]);
  const [groupSnapshots, setGroupSnapshots] = useState({});
  const [activeGroup, setActiveGroup] = useState(null);
  const [groupSubTab, setGroupSubTab] = useState("overview");

  const [members, setMembers] = useState([]);
  const [paymentMap, setPaymentMap] = useState({});
  const [paymentImageMap, setPaymentImageMap] = useState({});
  const [paymentMethodsMap, setPaymentMethodsMap] = useState({});
  const [memberEmailMap, setMemberEmailMap] = useState({});
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState({});
  const [expenses, setExpenses] = useState([]);
  const [splitDetails, setSplitDetails] = useState([]);
  const [settlements, setSettlements] = useState([]);
  const [activities, setActivities] = useState([]);
  const [partialAmounts, setPartialAmounts] = useState({});
  const [expandedExpenseIds, setExpandedExpenseIds] = useState([]);

  const [modalMode, setModalMode] = useState(null);
  const [previewQrData, setPreviewQrData] = useState(null);
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState(null);

  const [groupName, setGroupName] = useState("");
  const [groupDesc, setGroupDesc] = useState("");
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [guestNameInput, setGuestNameInput] = useState("");
  const [guestError, setGuestError] = useState("");
  const [modalError, setModalError] = useState("");
  const [expenseFormError, setExpenseFormError] = useState("");

  const [paymentLinkInput, setPaymentLinkInput] = useState("");
  const [paymentQrInput, setPaymentQrInput] = useState("");
  const [paymentMethodsInput, setPaymentMethodsInput] = useState([]);
  const [displayNameInput, setDisplayNameInput] = useState("");
  const [pendingInvites, setPendingInvites] = useState([]);
  const [inviteEmailInput, setInviteEmailInput] = useState("");
  const [invitePersonalCodeInput, setInvitePersonalCodeInput] = useState("");
  const [myPersonalCode, setMyPersonalCode] = useState("");
  const [activityLimit, setActivityLimit] = useState(50);
  const [activePaymentMethodIdx, setActivePaymentMethodIdx] = useState(0);
  const [processingQr, setProcessingQr] = useState(false);
  const [deadlineInput, setDeadlineInput] = useState("");
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [settlingPeerKey, setSettlingPeerKey] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [leavingGroup, setLeavingGroup] = useState(false);
  const [archivingGroup, setArchivingGroup] = useState(false);
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState("全部");

  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseCategory, setExpenseCategory] = useState("餐飲");
  const [expenseCurrency, setExpenseCurrency] = useState("TWD");
  const [exchangeRateInput, setExchangeRateInput] = useState("1");
  const [rateTable, setRateTable] = useState(() =>
    Object.fromEntries(SUPPORTED_CURRENCIES.map((c) => [c.code, c.defaultRate]))
  );
  const [rateMeta, setRateMeta] = useState({ isLive: false, updatedAt: "" });
  const [paidByUserId, setPaidByUserId] = useState("");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState([]);
  const [splitMode, setSplitMode] = useState("equal");
  const [customAmounts, setCustomAmounts] = useState({});
  const [receiptImage, setReceiptImage] = useState("");
  const [invoiceStatus, setInvoiceStatus] = useState("");
  const [scanningInvoice, setScanningInvoice] = useState(false);
  const invoiceVideoRef = useRef(null);
  const [invoiceLeftFound, setInvoiceLeftFound] = useState(false);
  const invoiceScanAbortRef = useRef(null);

  useEffect(() => {
    if (!user?.userId) return;
    getMyPendingInvites(user).then(setPendingInvites).catch(() => {});
    ensurePersonalInviteCode(user).then(setMyPersonalCode).catch(() => {});
  }, [user?.userId]);

  // BUG-12: 按 Esc 關閉彈窗
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === "Escape") {
        if (previewQrData) {
          setPreviewQrData(null);
        } else if (modalMode) {
          setModalMode(null);
          setModalError("");
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalMode, previewQrData]);

  // 瀏覽器上一頁：群組內按返回先回首頁，不退出 App
  useEffect(() => {
    function onPopState() {
      setActiveGroup((prev) => {
        if (prev) {
          setGroupSubTab("overview");
          return null;
        }
        return prev;
      });
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // 即時同步：群組開啟時訂閱帳目/分攤/結算/成員/紀錄
  useEffect(() => {
    if (!activeGroup?.id) return;
    const gid = activeGroup.id;
    const subs = [
      ["expenses", setExpenses],
      ["splitDetails", setSplitDetails],
      ["settlements", setSettlements],
      ["activities", setActivities],
    ].map(([col, setter]) =>
      onSnapshot(
        query(collection(db, col), where("groupId", "==", gid)),
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (col === "activities") {
            rows.sort(
              (a, b) =>
                (b.createdAt?.toMillis?.() || 0) -
                (a.createdAt?.toMillis?.() || 0)
            );
          }
          setter(rows);
        },
        () => {}
      )
    );
    const unsubMembers = onSnapshot(
      query(collection(db, "groupMembers"), where("groupId", "==", gid)),
      (snap) =>
        setMembers(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    return () => {
      subs.forEach((u) => u());
      unsubMembers();
    };
  }, [activeGroup?.id]);

  // 首頁即時同步：停留在首頁時，任一群組帳目/結算變動就背景重算跨群組總額
  const homeGroupIdsKey = groups.map((g) => g.id).join(",");
  useEffect(() => {
    if (!user?.userId || !homeGroupIdsKey) return;
    const allIds = homeGroupIdsKey.split(",");
    const chunks = [];
    for (let i = 0; i < allIds.length; i += 30) chunks.push(allIds.slice(i, i + 30));
    let timer = null;
    let first = true;
    const schedule = () => {
      if (first) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        loadGroupsAndStats(user.userId, user).catch(() => {});
      }, 800);
    };
    const unsubs = ["expenses", "splitDetails", "settlements", "groupMembers"].flatMap(
      (col) =>
        chunks.map((ids) =>
          onSnapshot(
            query(collection(db, col), where("groupId", "in", ids)),
            schedule,
            () => {}
          )
        )
    );
    const t = setTimeout(() => { first = false; }, 1500);
    return () => {
      clearTimeout(timer);
      clearTimeout(t);
      unsubs.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.userId, homeGroupIdsKey]);

  async function refreshExchangeRates(selectedCode = expenseCurrency, force = false) {
    const res = await fetchRatesToTwd(force);
    setRateTable(res.rates);
    setRateMeta({ isLive: res.isLive, updatedAt: res.updatedAt });
    if (selectedCode && res.rates[selectedCode]) {
      setExchangeRateInput(String(res.rates[selectedCode]));
    }
  }

  function handleCurrencyChange(nextCode) {
    setExpenseCurrency(nextCode);
    if (nextCode === "TWD") {
      setExchangeRateInput("1");
    } else {
      const rate = rateTable[nextCode] || 1;
      setExchangeRateInput(String(rate));
    }
    // BUG-09: 切換到零小數幣別時，自動四捨五入現有輸入值
    if (ZERO_DECIMAL_CURRENCIES.has(nextCode) || nextCode === "TWD") {
      if (expenseAmount) {
        setExpenseAmount(String(Math.round(toSafeNumber(expenseAmount))));
      }
      setCustomAmounts((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev)) {
          next[k] = v === "" ? "" : String(Math.round(toSafeNumber(v)));
        }
        return next;
      });
    }
  }

  function applyInvoiceResult(result, source) {
    if (!result) {
      setInvoiceStatus("辨識不到發票內容，請換一張清楚的照片或手動輸入。");
      return;
    }
    if (result.total) {
      setExpenseCurrency("TWD");
      setExpenseAmount(String(result.total));
    }
    const itemNames = (result.items || []).map((i) => i.name).filter(Boolean);
    const titleParts = [];
    if (result.title) titleParts.push(result.title);
    if (itemNames.length) titleParts.push(itemNames.slice(0, 3).join("、"));
    if (result.invoiceNo) titleParts.push(`發票${result.invoiceNo}`);
    if (titleParts.length && !expenseTitle.trim()) {
      setExpenseTitle(titleParts.join(" "));
    }
    setInvoiceStatus(
      `${source}辨識完成：${result.invoiceNo ? `發票 ${result.invoiceNo}・` : ""}${
        result.date ? `${result.date}・` : ""
      }${result.total ? `總額 NT$ ${result.total}` : "總額未辨識，請手動填"}${itemNames.length ? `・明細 ${itemNames.length} 項` : ""}。請確認付款人與分攤後再儲存。`
    );
  }

  function resetExpenseForm() {
    setInvoiceStatus("");
    setEditingExpenseId(null);
    setExpenseTitle("");
    setExpenseAmount("");
    setExpenseCurrency("TWD");
    setExchangeRateInput("1");
    setCustomAmounts({});
    setReceiptImage("");
    setExpenseFormError("");

    // 常用分攤記憶：帶入上次新增帳目的分類／付款人／分攤方式／成員
    let memory = null;
    try {
      if (activeGroup?.id && user?.userId) {
        const raw = localStorage.getItem(
          splitMemoryKey(activeGroup.id, user.userId)
        );
        if (raw) memory = JSON.parse(raw);
      }
    } catch {
      memory = null;
    }
    const memberIds = members.map((m) => m.userId || m.id);
    const rememberedParticipants = Array.isArray(memory?.participantIds)
      ? memory.participantIds.filter((id) => memberIds.includes(id))
      : [];

    setExpenseCategory(
      EXPENSE_CATEGORIES.includes(memory?.category)
        ? memory.category
        : "餐飲"
    );
    setSplitMode(memory?.splitMode === "exact" ? "exact" : "equal");
    setPaidByUserId(
      memberIds.includes(memory?.paidByUserId)
        ? memory.paidByUserId
        : members.find((m) => m.userId === user?.userId)?.userId ||
            members[0]?.userId ||
            ""
    );
    setSelectedParticipantIds(
      rememberedParticipants.length > 0 ? rememberedParticipants : memberIds
    );
  }

  function saveSplitMemory() {
    try {
      if (!activeGroup?.id || !user?.userId) return;
      const participantIds =
        splitMode === "exact"
          ? members
              .filter((m) => toSafeNumber(customAmounts[m.userId]) > 0)
              .map((m) => m.userId || m.id)
          : selectedParticipantIds;
      localStorage.setItem(
        splitMemoryKey(activeGroup.id, user.userId),
        JSON.stringify({
          participantIds,
          splitMode,
          category: expenseCategory,
          paidByUserId,
        })
      );
    } catch {
      // localStorage 不可用時忽略，不影響新增帳目
    }
  }

  // 活動紀錄：寫入失敗不擋主流程（activityService 內部已 catch）
  function logAct(type, message, amount, groupId = activeGroup?.id) {
    if (!groupId || !user) return Promise.resolve();
    return logActivity({
      groupId,
      type,
      actorId: user.userId,
      actorName: user.displayName,
      message,
      amount,
    });
  }

  function exportExpensesCsv() {
    if (!activeGroup || expenses.length === 0) return;
    const escapeCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = ["日期", "分類", "名稱", "金額(TWD)", "付款人", "分攤人數", "分攤方式"];
    const safeCell = (v) =>
      /^[=+\-@]/.test(String(v || "")) ? `'${v}` : v;
    const rows = expenses.map((exp) => [
      exp.expenseDate || formatExpenseDateTime(exp.createdAt).slice(0, 10),
      getExpenseFilterCategory(exp),
      safeCell(parseExpenseCategoryAndTitle(exp.title).title),
      toSafeNumber(exp.amount),
      safeCell(exp.paidByName || ""),
      exp.participantIds?.length || 0,
      exp.splitType === "exact" ? "個別分攤" : "平均分攤",
    ]);
    const csv =
      "\uFEFF" +
      [header, ...rows].map((r) => r.map(escapeCsv).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = String(activeGroup.name || "群組").replace(/[\\/:*?"<>|]/g, "_");
    a.href = url;
    a.download = `${safeName}_帳目_${getTodayDateStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setActionMsg("已匯出 CSV");
  }

  function startEditExpense(exp) {
    if (!exp) return;
    const { category, title } = parseExpenseCategoryAndTitle(exp.title);
    setEditingExpenseId(exp.id);
    setExpenseCategory(category);
    setExpenseTitle(title.replace(/\s*\([A-Z]{3} [\d,]+(?:\.\d+)?\)\s*$/, ""));
    setExpenseAmount(String(Math.round(Number(exp.amount) || 0)));
    setExpenseCurrency("TWD");
    setExchangeRateInput("1");
    setPaidByUserId(exp.paidBy || exp.payerId || "");
    setReceiptImage(exp.receiptImage || "");
    setExpenseFormError("");

    const relatedSplits = splitDetails.filter((s) => s.expenseId === exp.id);
    if (exp.splitType === "exact" && relatedSplits.length > 0) {
      setSplitMode("exact");
      const nextCustom = {};
      relatedSplits.forEach((s) => {
        nextCustom[s.userId] = String(Math.round(Number(s.owedAmount) || 0));
      });
      setCustomAmounts(nextCustom);
      setSelectedParticipantIds(relatedSplits.map((s) => s.userId));
    } else {
      setSplitMode("equal");
      setCustomAmounts({});
      setSelectedParticipantIds(
        Array.isArray(exp.participantIds) && exp.participantIds.length > 0
          ? exp.participantIds
          : members.map((m) => m.userId || m.id)
      );
    }

    setShowAddExpense(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resolveMemberKey(memberList, rawId, rawName) {
    if (rawId) {
      const byId = memberList.find(
        (m) => m.userId === rawId || m.id === rawId
      );
      if (byId) return byId.userId || byId.id;
    }
    if (!rawId && rawName) {
      const byName = memberList.find((m) => m.displayName === rawName);
      if (byName) return byName.userId || byName.id;
    }
    return rawId || rawName || "";
  }

  function getMemberDisplayName(memberList, rawId, rawName) {
    if (rawName) return rawName;
    if (rawId) {
      const found = memberList.find(
        (m) => m.userId === rawId || m.id === rawId
      );
      if (found?.displayName) return found.displayName;
    }
    return rawId || "未知成員";
  }

  function getExpenseBreakdowns(exp) {
    if (!exp) return [];
    const totalAmt = toSafeNumber(exp.amount);
    const relatedSplits = splitDetails.filter(
      (s) => s.expenseId && exp.id && s.expenseId === exp.id
    );

    if (relatedSplits.length > 0) {
      return relatedSplits.map((s, idx) => ({
        key: s.id || `${exp.id}_${s.userId || idx}`,
        userId: s.userId || "",
        name: getMemberDisplayName(members, s.userId, s.displayName),
        owedAmount: fromCents(toCents(s.owedAmount)),
      }));
    }

    const rawParticipants =
      Array.isArray(exp.participantIds) && exp.participantIds.length > 0
        ? exp.participantIds
        : members.map((m) => m.userId || m.id);

    const resolvedParticipants = rawParticipants
      .map((pid) => resolveMemberKey(members, pid, ""))
      .filter(Boolean);

    if (resolvedParticipants.length === 0) return [];
    const totalCents = toCents(totalAmt);
    const baseCents = Math.floor(totalCents / resolvedParticipants.length);
    const remCents = totalCents - baseCents * resolvedParticipants.length;

    return resolvedParticipants.map((uid, idx) => ({
      key: `${exp.id}_${uid}_${idx}`,
      userId: uid,
      name: getMemberDisplayName(members, uid, ""),
      owedAmount: fromCents(baseCents + (idx === 0 ? remCents : 0)),
    }));
  }

  function toggleExpenseExpand(expId) {
    if (!expId) return;
    setExpandedExpenseIds((prev) =>
      prev.includes(expId) ? prev.filter((id) => id !== expId) : [...prev, expId]
    );
  }

  // BUG-07: 以整數「分」計算避免浮點精度殘差
  function calcBalances(memberList, expenseList, splitList, settlementList) {
    const paidCents = {};
    const owedCents = {};
    const settledCents = {};

    const validExpenseIds = new Set(
      expenseList.map((e) => e.id).filter(Boolean)
    );

    const validSplitList = splitList.filter(
      (s) => s.expenseId && validExpenseIds.has(s.expenseId)
    );

    const expenseIdsWithSplit = new Set(
      validSplitList.map((s) => s.expenseId).filter(Boolean)
    );

    for (const e of expenseList) {
      const amtCents = toCents(e.amount);
      const payerKey = resolveMemberKey(
        memberList,
        e.paidBy || e.payerId,
        e.paidByName || e.payerName
      );
      if (payerKey) {
        paidCents[payerKey] = (paidCents[payerKey] || 0) + amtCents;
      }

      if (!e.id || !expenseIdsWithSplit.has(e.id)) {
        const rawParticipants =
          Array.isArray(e.participantIds) && e.participantIds.length > 0
            ? e.participantIds
            : memberList.map((m) => m.userId || m.id);
        const resolvedParticipants = rawParticipants
          .map((pid) => resolveMemberKey(memberList, pid, ""))
          .filter(Boolean);

        if (resolvedParticipants.length > 0) {
          const baseShare = Math.floor(amtCents / resolvedParticipants.length);
          const rem = amtCents - baseShare * resolvedParticipants.length;
          resolvedParticipants.forEach((uid, idx) => {
            owedCents[uid] =
              (owedCents[uid] || 0) + baseShare + (idx === 0 ? rem : 0);
          });
        }
      }
    }

    for (const s of validSplitList) {
      const uid = resolveMemberKey(memberList, s.userId, s.displayName);
      if (uid) {
        owedCents[uid] = (owedCents[uid] || 0) + toCents(s.owedAmount);
      }
    }

    for (const st of settlementList) {
      if (st.status === "confirmed") {
        const aCents = toCents(st.amount);
        const fromKey = resolveMemberKey(
          memberList,
          st.fromUserId,
          st.fromUserName
        );
        const toKey = resolveMemberKey(memberList, st.toUserId, st.toUserName);
        if (fromKey) settledCents[fromKey] = (settledCents[fromKey] || 0) + aCents;
        if (toKey) settledCents[toKey] = (settledCents[toKey] || 0) - aCents;
      }
    }

    const knownKeys = new Set(memberList.map((m) => m.userId || m.id));
    const phantomNames = {};
    for (const e of expenseList) {
      const k = resolveMemberKey(memberList, e.paidBy || e.payerId, e.paidByName || e.payerName);
      if (k && !knownKeys.has(k)) phantomNames[k] = e.paidByName || e.payerName || "已退出成員";
    }
    for (const sp of validSplitList) {
      const k = resolveMemberKey(memberList, sp.userId, sp.displayName);
      if (k && !knownKeys.has(k)) phantomNames[k] = sp.displayName || phantomNames[k] || "已退出成員";
    }
    const allMembers = [
      ...memberList,
      ...Object.entries(phantomNames).map(([userId, displayName]) => ({
        userId,
        displayName: `${displayName}（已退出）`,
        isExited: true,
      })),
    ];
    return allMembers.map((m) => {
      const key = m.userId || m.id;
      const pCents = paidCents[key] || 0;
      const oCents = owedCents[key] || 0;
      const netCents = pCents - oCents + (settledCents[key] || 0);
      return {
        ...m,
        userId: key,
        paid: fromCents(pCents),
        owed: fromCents(oCents),
        net: fromCents(netCents),
      };
    });
  }

  async function loadMemberPaymentLinks(memberList, currentUser) {
    const map = {};
    const imgMap = {};
    const methodsMap = {};
    const emailMap = {};
    if (currentUser?.userId && currentUser.email) emailMap[currentUser.userId] = currentUser.email;
    if (currentUser?.userId) {
      const methods = normalizePaymentMethods(currentUser);
      if (methods.length) methodsMap[currentUser.userId] = methods;
      if (currentUser.paymentLink) {
        map[currentUser.userId] = currentUser.paymentLink.trim();
      }
      if (currentUser.paymentQrImage) {
        imgMap[currentUser.userId] = currentUser.paymentQrImage;
      }
    }

    await Promise.all(
      memberList.map(async (m) => {
        if (!m.userId || String(m.userId).startsWith("guest_")) return;
        if (map[m.userId] && imgMap[m.userId]) return;
        try {
          const snap = await getDoc(doc(db, "users", m.userId));
          if (snap.exists()) {
            const data = snap.data() || {};
            const link = String(data.paymentLink || "").trim();
            const qrImg = String(data.paymentQrImage || "").trim();
            const methods = normalizePaymentMethods(data);
            if (methods.length) methodsMap[m.userId] = methods;
            if (data.email) emailMap[m.userId] = data.email;
            if (link) map[m.userId] = link;
            if (qrImg) imgMap[m.userId] = qrImg;
          }
        } catch {
          // 忽略單一成員讀取失敗
        }
      })
    );

    setPaymentMap(map);
    setPaymentImageMap(imgMap);
    setPaymentMethodsMap(methodsMap);
    setMemberEmailMap(emailMap);
  }

  async function loadGroupsAndStats(userId, currentUserObj = user) {
    const allGroups = await getUserGroups(userId, true);
    const list = allGroups.filter((g) => g.status !== "archived");
    setGroups(list);
    setArchivedGroups(allGroups.filter((g) => g.status === "archived"));
    const now = new Date();
    const myName = currentUserObj?.displayName || "";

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
          const myMember = bal.find((b) => b.userId === userId);
          const myNet = toSafeNumber(myMember?.net);
          const groupTransfers = calculateSuggestedTransfers(bal);

          let monthlyCount = 0;
          const monthlyAmountCents = eList.reduce((sum, item) => {
            const c = toCents(item.amount);
            const dt = item.createdAt?.toDate
              ? item.createdAt.toDate()
              : item.createdAt
              ? new Date(item.createdAt)
              : null;
            if (!dt || Number.isNaN(dt.getTime())) {
              monthlyCount += 1;
              return sum + c;
            }
            if (
              dt.getFullYear() === now.getFullYear() &&
              dt.getMonth() === now.getMonth()
            ) {
              monthlyCount += 1;
              return sum + c;
            }
            return sum;
          }, 0);

          const totalSpentCents = eList.reduce(
            (sum, item) => sum + toCents(item.amount),
            0
          );

          return [
            g.id,
            {
              memberCount: mList.length,
              memberNames: mList.map((m) => m.displayName || "?"),
              myNet,
              transfers: groupTransfers,
              settlements: stList,
              monthlyAmount: fromCents(monthlyAmountCents),
              monthlyCount,
              totalSpent: fromCents(totalSpentCents),
              expenseCount: eList.length,
            },
          ];
        } catch {
          return [
            g.id,
            {
              memberCount: 1,
              memberNames: [],
              myNet: 0,
              transfers: [],
              settlements: [],
              monthlyAmount: 0,
              monthlyCount: 0,
              totalSpent: 0,
              expenseCount: 0,
            },
          ];
        }
      })
    );

    const snapshots = Object.fromEntries(entries);
    setGroupSnapshots(snapshots);
    try {
      localStorage.setItem(
        "split-home-cache",
        JSON.stringify({ user: currentUserObj, groups: list, snapshots })
      );
    } catch {}
  }

  async function handleReportTransferAcrossGroups(peer) {
    if (!user || !peer || settlingPeerKey) return;
    const relatedTransfers = (peer.groupItems || []).filter(
      (i) => i.direction === "i_owe"
    );
    if (relatedTransfers.length === 0) return;

    const confirmed = window.confirm(
      `確定要回報已轉帳給「${peer.peerName}」（涉及 ${
        new Set(relatedTransfers.map((r) => r.groupId)).size
      } 個群組、${relatedTransfers.length} 筆轉帳）嗎？送出後需由「${
        peer.peerName
      }」確認收款才會正式結清。`
    );
    if (!confirmed) return;

    setSettlingPeerKey(peer.peerKey);
    try {
      for (const item of relatedTransfers) {
        if (item.pendingItem?.id) continue;
        await recordSettlement({
          groupId: item.groupId,
          fromUserId: item.fromUserId,
          fromUserName: item.fromUserName,
          toUserId: item.toUserId,
          toUserName: item.toUserName,
          amount: item.amount,
          status: "pending_recipient",
        });
        logAct(
          "settlement_report",
          `回報已轉帳給 ${item.toUserName}，待對方確認`,
          item.amount,
          item.groupId
        );
      }

      setActionMsg(
        `已送出與「${peer.peerName}」在 ${
          new Set(relatedTransfers.map((r) => r.groupId)).size
        } 個群組的「我已轉帳（待確認）」，等待 ${peer.peerName} 確認收款！`
      );
      await loadGroupsAndStats(user.userId, user);
      if (activeGroup) {
        await openGroup(activeGroup, user, groupSubTab);
      }
    } catch (err) {
      setActionMsg(err.message || "送出轉帳待確認失敗，請稍後再試");
    } finally {
      setSettlingPeerKey("");
    }
  }

  async function handleCancelPendingAcrossGroups(peer, direction) {
    if (!user || !peer || settlingPeerKey) return;
    const items = (peer.groupItems || []).filter(
      (i) => i.direction === direction && i.pendingItem?.id
    );
    if (items.length === 0) return;
    const isMine = direction === "i_owe";
    const confirmed = window.confirm(
      isMine
        ? `確定要取消給「${peer.peerName}」的「我已轉帳」回報（${items.length} 筆）嗎？取消後將回到待結清狀態。`
        : `確定要退回「${peer.peerName}」的轉帳回報（${items.length} 筆）嗎？退回後將回到待結清狀態，對方可重新回報。`
    );
    if (!confirmed) return;
    setSettlingPeerKey(peer.peerKey);
    try {
      for (const item of items) {
        await deleteSettlement(item.pendingItem.id);
        logAct(
          isMine ? "settlement_cancel_report" : "settlement_reject",
          isMine
            ? `取消「我已轉帳」回報（給 ${item.toUserName}）`
            : `退回 ${item.fromUserName} 的轉帳回報（未收到）`,
          item.pendingItem.amount,
          item.groupId
        );
      }
      setActionMsg(
        isMine
          ? `已取消給「${peer.peerName}」的轉帳回報`
          : `已退回「${peer.peerName}」的轉帳回報`
      );
      await loadGroupsAndStats(user.userId, user);
    } catch (err) {
      setActionMsg(err.message || "取消回報失敗，請稍後再試");
    } finally {
      setSettlingPeerKey("");
    }
  }

  async function handleConfirmPeerAcrossGroups(peer) {
    if (!user || !peer || settlingPeerKey) return;
    const items = (peer.groupItems || []).filter(
      (i) => i.direction === "owes_me"
    );
    if (items.length === 0) return;
    const total = items.reduce((sum, i) => sum + i.amount, 0);
    const lines = items
      .map((i) => `・${i.groupName}：${formatNTD(i.amount)}`)
      .join("\n");
    const confirmed = window.confirm(
      `確定要確認收到「${peer.peerName}」的款項並標記為已結清嗎？\n${lines}\n合計 ${formatNTD(total)}`
    );
    if (!confirmed) return;
    setSettlingPeerKey(peer.peerKey);
    try {
      for (const item of items) {
        const pending = item.pendingItem;
        if (pending?.id && Math.abs(pending.amount - item.amount) < 0.01) {
          await confirmSettlement(pending.id);
        } else {
          if (pending?.id) await deleteSettlement(pending.id);
          await recordSettlement({
            groupId: item.groupId,
            fromUserId: item.fromUserId,
            fromUserName: item.fromUserName,
            toUserId: item.toUserId,
            toUserName: item.toUserName,
            amount: item.amount,
            status: "confirmed",
          });
        }
        logAct(
          "settlement_confirm",
          `確認收到 ${item.fromUserName} 的款項`,
          item.amount,
          item.groupId
        );
      }
      setActionMsg(
        `已確認收到「${peer.peerName}」合計 ${formatNTD(total)} 並標記為已結清！`
      );
      await loadGroupsAndStats(user.userId, user);
      if (activeGroup) {
        await openGroup(activeGroup, user, groupSubTab);
      }
    } catch (err) {
      setActionMsg(err.message || "確認結清失敗，請稍後再試");
    } finally {
      setSettlingPeerKey("");
    }
  }

  async function openGroup(group, currentUser = user, targetTab = "overview") {
    if (!activeGroup || activeGroup.id !== group.id) {
      window.history.pushState({ view: "group", groupId: group.id }, "");
    }
    setActiveGroup(group);
    setDeadlineInput(group.settlementDeadline || "");
    setGroupSubTab(targetTab);
    setShowAddExpense(false);
    setEditingExpenseId(null);
    setExpenseFormError("");
    setGuestError("");
    setExpandedExpenseIds([]);
    setExpenses([]);
    setMembers([]);
    setPaymentMap({});
    setPaymentImageMap({});
    setSplitDetails([]);
    setSettlements([]);
    setActivities([]);
    setPartialAmounts({});

    try {
      const [mList, eList, spList, stList, actList] = await Promise.all([
        getGroupMembers(group.id),
        getGroupExpenses(group.id),
        getGroupSplitDetails(group.id),
        getGroupSettlements(group.id),
        getGroupActivities(group.id),
      ]);
      setMembers(mList);
      setExpenses(eList);
      setSplitDetails(spList);
      setSettlements(stList);
      setActivities(actList);
      setPaidByUserId(
        mList.find((m) => m.userId === currentUser?.userId)?.userId ||
          mList[0]?.userId ||
          ""
      );
      setSelectedParticipantIds(mList.map((m) => m.userId || m.id));
      setCustomAmounts({});
      await loadMemberPaymentLinks(mList, currentUser);
    } catch (err) {
      setActionMsg(err.message || "載入群組資料失敗");
    }
  }

  // BUG-10: 過去的截止日期提醒確認
  async function handleSaveDeadline(nextDeadline, successLabel) {
    if (!activeGroup || savingDeadline) return;

    if (nextDeadline && nextDeadline < getTodayDateStr()) {
      const proceed = window.confirm(
        `你選擇的截止日期（${nextDeadline}）早於今天，儲存後會立即標示為逾期。確定要儲存嗎？`
      );
      if (!proceed) return;
    }

    setSavingDeadline(true);
    try {
      await updateGroupDeadline({
        groupId: activeGroup.id,
        settlementDeadline: nextDeadline,
      });
      setDeadlineInput(nextDeadline);
      setActiveGroup((prev) => ({
        ...prev,
        settlementDeadline: nextDeadline,
      }));
      setGroups((prev) =>
        prev.map((g) =>
          g.id === activeGroup.id
            ? { ...g, settlementDeadline: nextDeadline }
            : g
        )
      );
      setActionMsg(
        successLabel ||
          (nextDeadline
            ? `已設定結清期限為 ${nextDeadline}`
            : "已清除結清期限")
      );
    } catch (err) {
      setActionMsg(err.message || "更新結清期限失敗");
    } finally {
      setSavingDeadline(false);
    }
  }

  async function handleDeleteExpense(exp) {
    if (!activeGroup || !user || !exp?.id) return;
    const confirmedSettlements = settlements.filter(
      (st) => st.status === "confirmed"
    );
    const hasSettlements = confirmedSettlements.length > 0;
    const confirmed = window.confirm(
      hasSettlements
        ? `確定要刪除「${exp.title}（${formatNTD(exp.amount)}）」嗎？此群組已有已確認的結算紀錄，刪除帳目會一併清除已確認結算（待確認回報保留）並重新計算餘額，無法復原。`
        : `確定要刪除「${exp.title}（${formatNTD(exp.amount)}）」嗎？刪除後分攤與結算會自動重新計算。`
    );
    if (!confirmed) return;

    const deletedTitle = exp.title;
    const deletedAmount = exp.amount;
    try {
      await deleteExpense(exp.id);
      if (hasSettlements) {
        await Promise.all(
          confirmedSettlements.map((st) => deleteSettlement(st.id))
        );
      }
      // 等活動紀錄寫入完成再重載，避免紀錄分頁看不到刪除紀錄
      await logAct("expense_delete", `刪除帳目「${deletedTitle}」`, deletedAmount);
      if (editingExpenseId === exp.id) {
        resetExpenseForm();
        setShowAddExpense(false);
      }
      setActionMsg(`已刪除帳目「${exp.title}」`);
      await openGroup(activeGroup, user, "expenses");
      await loadGroupsAndStats(user.userId);
    } catch (err) {
      setActionMsg(err.message || "刪除帳目失敗");
    }
  }

  async function handleLeaveGroup() {
    if (!activeGroup || !user || leavingGroup) return;

    const currentBalances = calcBalances(
      members,
      expenses,
      splitDetails,
      settlements
    );
    const currentNet = toSafeNumber(
      currentBalances.find((b) => b.userId === user.userId)?.net
    );
    if (Math.abs(currentNet) > 0.01) {
      const statusText =
        currentNet > 0
          ? `尚有 ${formatNTD(currentNet)} 待收回`
          : `尚有 ${formatNTD(Math.abs(currentNet))} 待支付`;
      setActionMsg(
        `此群組帳目尚未結清（你目前${statusText}），結清後才能退出群組。`
      );
      return;
    }

    const confirmed = window.confirm(
      `確定要退出「${activeGroup.name}」嗎？退出後需重新輸入邀請碼或透過邀請連結才能再次加入。`
    );
    if (!confirmed) return;

    setLeavingGroup(true);
    try {
      await leaveGroup({ groupId: activeGroup.id, userId: user.userId });
      const leftName = activeGroup.name;
      setActiveGroup(null);
      setMembers([]);
      setExpenses([]);
      setSplitDetails([]);
      setSettlements([]);
      await loadGroupsAndStats(user.userId);
      setActionMsg(`已退出「${leftName}」`);
    } catch (err) {
      setActionMsg(err.message || "退出群組失敗，請稍後再試");
    } finally {
      setLeavingGroup(false);
    }
  }

  async function handleArchiveGroup() {
    if (!activeGroup || !user || archivingGroup) return;
    const unsettled = calcBalances(
      members,
      expenses,
      splitDetails,
      settlements
    ).some((b) => Math.abs(toSafeNumber(b.net)) > 0.01);
    const confirmed = window.confirm(
      unsettled
        ? `「${activeGroup.name}」尚有未結清款項。封存後將不計入主畫面與跨群組統計，資料會完整保留，可隨時還原。確定要封存嗎？`
        : `確定要封存「${activeGroup.name}」嗎？封存後不計入主畫面與跨群組統計，資料會完整保留，可隨時還原。`
    );
    if (!confirmed) return;
    setArchivingGroup(true);
    try {
      const archivedName = activeGroup.name;
      await archiveGroup(activeGroup.id);
      logAct("group_archive", `封存群組「${archivedName}」`);
      setActiveGroup(null);
      setMembers([]);
      setExpenses([]);
      setSplitDetails([]);
      setSettlements([]);
      await loadGroupsAndStats(user.userId);
      setActionMsg(`已封存「${archivedName}」，可在主畫面下方還原`);
    } catch (err) {
      setActionMsg(err.message || "封存群組失敗，請稍後再試");
    } finally {
      setArchivingGroup(false);
    }
  }

  async function handleUnarchiveGroup(group) {
    if (!group || !user || archivingGroup) return;
    setArchivingGroup(true);
    try {
      await unarchiveGroup(group.id);
      logAct("group_unarchive", `還原群組「${group.name}」`, undefined, group.id);
      await loadGroupsAndStats(user.userId);
      setActionMsg(`已還原「${group.name}」`);
    } catch (err) {
      setActionMsg(err.message || "還原群組失敗，請稍後再試");
    } finally {
      setArchivingGroup(false);
    }
  }

  async function handleCopyText(text, successMsg) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement("textarea");
        temp.value = text;
        document.body.appendChild(temp);
        temp.select();
        document.execCommand("copy");
        document.body.removeChild(temp);
      }
      setActionMsg(successMsg);
    } catch {
      setActionMsg("複製失敗，請手動選取複製");
    }
  }

  useEffect(() => {
    refreshExchangeRates("TWD");
    (async () => {
      setLoading(true);
      try {
        const cached = JSON.parse(localStorage.getItem("split-home-cache") || "null");
        if (cached?.user && cached?.groups) {
          setUser(cached.user);
          setGroups(cached.groups);
          setGroupSnapshots(cached.snapshots || {});
        }
      } catch {}
      try {
        const urlInvite = new URLSearchParams(window.location.search).get(
          "invite"
        );
        if (urlInvite) {
          sessionStorage.setItem(
            "pendingInviteCode",
            urlInvite.trim().toUpperCase()
          );
          window.history.replaceState({}, "", window.location.pathname);
        }

        const u = await initLiffAndGetUser();

        // BUG-05: 清除 LIFF OAuth 回傳的敏感 query 參數
        const cleanUrl = new URL(window.location.href);
        [
          "code",
          "state",
          "liffClientId",
          "liffRedirectUri",
          "error",
          "error_description",
        ].forEach((param) => cleanUrl.searchParams.delete(param));
        if (cleanUrl.search !== window.location.search) {
          window.history.replaceState(
            {},
            "",
            `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`
          );
        }

        if (u) {
          const mergedUser = {
            ...u,
            paymentMethods: normalizePaymentMethods(u),
          };

          setUser(mergedUser);
          setPaymentLinkInput(mergedUser.paymentLink || "");
          setPaymentQrInput(mergedUser.paymentQrImage || "");
          setPaymentMethodsInput(normalizePaymentMethods(mergedUser));

          const pending = sessionStorage.getItem("pendingInviteCode");
          if (pending) {
            sessionStorage.removeItem("pendingInviteCode");
            try {
              const joined = await joinGroupByInviteCode({
                inviteCode: pending,
                user: mergedUser,
              });
              await loadGroupsAndStats(mergedUser.userId, mergedUser);
              await openGroup(joined, mergedUser, "overview");
              setActionMsg(`已加入「${joined.name}」`);
              return;
            } catch (err) {
              setActionMsg(err.message || "加入群組失敗");
            }
          }
          await loadGroupsAndStats(mergedUser.userId, mergedUser);
        }
      } catch (err) {
        setError(err.message || "登入發生錯誤");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // BUG-03: 跨群組清單只列實際有淨額的對象，且筆數統一對齊 groupItems
  const crossGroupSummary = useMemo(() => {
    if (!user) {
      return {
        peers: [],
        oweOthers: [],
        othersOweMe: [],
        totalOweOthers: 0,
        totalOthersOweMe: 0,
      };
    }

    const myId = user.userId || "";
    const myName = (user.displayName || "").trim();
    const peerMap = new Map();

    const isMe = (uid) => Boolean(myId && uid === myId);

    const ensurePeer = (otherId, otherName) => {
      const cleanName = otherName || otherId || "未知成員";
      const peerKey = otherId || cleanName;
      if (!peerMap.has(peerKey)) {
        peerMap.set(peerKey, {
          peerKey,
          peerId: otherId || "",
          peerName: cleanName,
          netCents: 0,
          groupItems: [],
          pendingItems: [],
          groupNames: new Set(),
        });
      }
      return peerMap.get(peerKey);
    };

    for (const g of groups) {
      const snap = groupSnapshots[g.id];
      const gTransfers = snap?.transfers || [];
      const gSettlements = snap?.settlements || [];

      for (const t of gTransfers) {
        const amtCents = toCents(t.amount);
        if (amtCents <= 1) continue;

        const fromIsMe = isMe(t.fromUserId, t.fromUserName);
        const toIsMe = isMe(t.toUserId, t.toUserName);
        if (!fromIsMe && !toIsMe) continue;

        const otherId = fromIsMe ? t.toUserId : t.fromUserId;
        const otherName = fromIsMe ? t.toUserName : t.fromUserName;
        const entry = ensurePeer(otherId, otherName);

        const matchedPending = gSettlements.find(
          (st) =>
            st.status === "pending_recipient" &&
            st.fromUserId === t.fromUserId &&
            st.toUserId === t.toUserId
        );

        entry.groupNames.add(g.name);
        entry.groupItems.push({
          groupId: g.id,
          groupName: g.name,
          fromUserId: t.fromUserId,
          fromUserName: t.fromUserName,
          toUserId: t.toUserId,
          toUserName: t.toUserName,
          amount: fromCents(amtCents),
          direction: fromIsMe ? "i_owe" : "owes_me",
          pendingItem: matchedPending || null,
        });

        if (fromIsMe) {
          entry.netCents -= amtCents;
        } else {
          entry.netCents += amtCents;
        }
      }
    }

    const peers = Array.from(peerMap.values()).map((p) => {
      const waitingMyConfirmCount = p.groupItems.filter(
        (item) => item.direction === "owes_me" && item.pendingItem
      ).length;
      const reportedByMeCount = p.groupItems.filter(
        (item) => item.direction === "i_owe" && item.pendingItem
      ).length;

      return {
        ...p,
        net: fromCents(p.netCents),
        groupCount: p.groupNames.size,
        groupListText: Array.from(p.groupNames).join("、"),
        hasPending: waitingMyConfirmCount > 0 || reportedByMeCount > 0,
        waitingMyConfirmCount,
        reportedByMeCount,
      };
    });

    const oweOthers = peers
      .filter((p) => p.net < -0.01)
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
    const othersOweMe = peers
      .filter((p) => p.net > 0.01)
      .sort((a, b) => b.net - a.net);

    const totalOweOthersCents = oweOthers.reduce(
      (s, p) => s + Math.max(0, -p.netCents),
      0
    );
    const totalOthersOweMeCents = othersOweMe.reduce(
      (s, p) => s + Math.max(0, p.netCents),
      0
    );

    return {
      peers,
      oweOthers,
      othersOweMe,
      totalOweOthers: fromCents(totalOweOthersCents),
      totalOthersOweMe: fromCents(totalOthersOweMeCents),
    };
  }, [groups, groupSnapshots, user]);

  const overallStats = useMemo(() => {
    let toReceiveCents = 0;
    let toPayCents = 0;
    let monthlyCount = 0;
    let unsettledGroups = 0;

    for (const g of groups) {
      const s = groupSnapshots[g.id];
      if (!s) continue;
      const netCents = toCents(s.myNet);
      if (netCents > 0) toReceiveCents += netCents;
      if (netCents < 0) toPayCents += Math.abs(netCents);
      if (Math.abs(netCents) > 1) unsettledGroups += 1;
      monthlyCount += toSafeNumber(s.monthlyCount);
    }

    return {
      toReceive: fromCents(toReceiveCents),
      toPay: fromCents(toPayCents),
      monthlyCount,
      unsettledGroups,
    };
  }, [groups, groupSnapshots]);

  const expenseCategoryStats = useMemo(() => {
    const stats = Object.fromEntries(
      EXPENSE_CATEGORIES.map((cat) => [cat, { count: 0, totalCents: 0 }])
    );
    for (const exp of expenses) {
      const cat = getExpenseFilterCategory(exp);
      stats[cat].count += 1;
      stats[cat].totalCents += toCents(exp.amount);
    }
    return stats;
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    const keyword = expenseSearch.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (
        expenseCategoryFilter !== "全部" &&
        getExpenseFilterCategory(exp) !== expenseCategoryFilter
      ) {
        return false;
      }
      if (!keyword) return true;
      return (
        String(exp.title || "").toLowerCase().includes(keyword) ||
        String(exp.paidByName || "").toLowerCase().includes(keyword)
      );
    });
  }, [expenses, expenseSearch, expenseCategoryFilter]);

  const balances = useMemo(
    () =>
      activeGroup
        ? calcBalances(members, expenses, splitDetails, settlements)
        : [],
    [activeGroup, members, expenses, splitDetails, settlements]
  );

  const myGroupBalance = useMemo(
    () => balances.find((b) => b.userId === user?.userId)?.net || 0,
    [balances, user]
  );

  const hasUnsettledBalance = useMemo(
    () => Math.abs(toSafeNumber(myGroupBalance)) > 0.01,
    [myGroupBalance]
  );

  const deadlineStatus = useMemo(
    () => getDeadlineStatus(activeGroup?.settlementDeadline),
    [activeGroup?.settlementDeadline]
  );

  const transfers = useMemo(() => {
    if (!activeGroup) return [];
    const list = calculateSuggestedTransfers(balances);
    if (deadlineStatus?.isOverdue) {
      return [...list].sort(
        (a, b) => toSafeNumber(b.amount) - toSafeNumber(a.amount)
      );
    }
    return list;
  }, [activeGroup, balances, deadlineStatus]);

  const totalUnsettledAmount = useMemo(
    () => fromCents(transfers.reduce((sum, t) => sum + toCents(t.amount), 0)),
    [transfers]
  );

  const maxAbsNet = useMemo(() => {
    const maxVal = balances.reduce(
      (max, b) => Math.max(max, Math.abs(toSafeNumber(b.net))),
      0
    );
    return maxVal > 0 ? maxVal : 1;
  }, [balances]);

  const effectiveRate = useMemo(() => {
    if (expenseCurrency === "TWD") return 1;
    const r = Number(exchangeRateInput);
    return Number.isFinite(r) && r > 0 ? r : 0;
  }, [expenseCurrency, exchangeRateInput]);

  // BUG-08: 帳目表單即時驗證
  const liveExpenseValidationError = useMemo(() => {
    if (!showAddExpense) return "";
    if (!expenseTitle.trim()) return "請輸入消費項目名稱";
    if (expenseCurrency !== "TWD" && effectiveRate <= 0) return "匯率必須大於 0";

    if (splitMode === "equal") {
      const amt = Number(expenseAmount);
      if (!Number.isFinite(amt) || amt <= 0) return "消費金額必須大於 0";
      if (
        ZERO_DECIMAL_CURRENCIES.has(expenseCurrency) &&
        !Number.isInteger(amt)
      ) {
        return `${expenseCurrency} 僅支援整數金額`;
      }
      if (expenseCurrency === "TWD" && !Number.isInteger(amt)) {
        return "TWD 僅支援整數金額";
      }
      if (amt * effectiveRate > MAX_EXPENSE_AMOUNT_TWD) {
        return `單筆金額不可超過 ${formatNTD(MAX_EXPENSE_AMOUNT_TWD)}`;
      }
      if (selectedParticipantIds.length === 0) {
        return "請至少勾選一位參與分攤的成員";
      }
    } else {
      const sumCents = members.reduce(
        (acc, m) => acc + toCents(customAmounts[m.userId]),
        0
      );
      const totalCents = toCents(expenseAmount);
      if (sumCents <= 0 && totalCents <= 0) {
        return "請輸入各成員分攤金額或總金額";
      }
      if (
        (expenseCurrency === "TWD" ||
          ZERO_DECIMAL_CURRENCIES.has(expenseCurrency)) &&
        members.some(
          (m) =>
            customAmounts[m.userId] &&
            !Number.isInteger(Number(customAmounts[m.userId]))
        )
      ) {
        return `${expenseCurrency} 僅支援整數金額`;
      }
      if (totalCents > 0 && Math.abs(sumCents - totalCents) > 1) {
        return `各別金額加總與總金額不一致`;
      }
    }
    return "";
  }, [
    showAddExpense,
    expenseTitle,
    expenseCurrency,
    effectiveRate,
    splitMode,
    expenseAmount,
    selectedParticipantIds,
    customAmounts,
    members,
  ]);

  function buildAllRemindersText() {
    if (!activeGroup || transfers.length === 0) return "";
    const headerParts = [`【分帳催款清單】${activeGroup.name}`];
    if (activeGroup.settlementDeadline) {
      headerParts.push(
        `截止日：${activeGroup.settlementDeadline}${
          deadlineStatus?.isOverdue
            ? `（已逾期 ${deadlineStatus.days} 天・${deadlineStatus.severityLabel}）`
            : deadlineStatus?.isTomorrow
            ? "（明天到期）"
            : ""
        }`
      );
    }
    headerParts.push(
      `未結清：${transfers.length} 筆，共 ${formatNTD(totalUnsettledAmount)}`
    );

    const lines = transfers.map((t, idx) => {
      const link = paymentMap[t.toUserId] || "";
      const hasQr = Boolean(paymentImageMap[t.toUserId]);
      const payInfo = link
        ? `（收款：${link}${hasQr ? " + QR照" : ""}）`
        : hasQr
        ? "（已附收款 QR 照）"
        : "";
      return `${idx + 1}. ${t.fromUserName} → ${t.toUserName}：${formatNTD(
        t.amount
      )}${payInfo}`;
    });

    return `${headerParts.join("\n")}\n${lines.join("\n")}`;
  }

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
        onLineLogin={async () => {
          const u = await loginWithLiff();
          if (u) {
            setUser(u);
            await loadGroupsAndStats(u.userId, u);
          }
        }}
        onGoogleLogin={async () => {
          try {
            setError("");
            const u = await loginWithGoogle();
            if (u) {
              const merged = { ...u, paymentMethods: normalizePaymentMethods(u) };
              setUser(merged);
              setPaymentLinkInput(merged.paymentLink || "");
              setPaymentQrInput(merged.paymentQrImage || "");
              setPaymentMethodsInput(normalizePaymentMethods(merged));
              const pending = sessionStorage.getItem("pendingInviteCode");
              if (pending) {
                sessionStorage.removeItem("pendingInviteCode");
                try {
                  const joined = await joinGroupByInviteCode({ inviteCode: pending, user: merged });
                  await loadGroupsAndStats(merged.userId, merged);
                  await openGroup(joined, merged, "overview");
                  setActionMsg(`已加入「${joined.name}」`);
                  return;
                } catch (err) {
                  setActionMsg(err.message || "加入群組失敗");
                }
              }
              await loadGroupsAndStats(merged.userId, merged);
            }
          } catch (err) {
            const code = err?.code || "";
            if (code === "auth/operation-not-allowed") {
              setError("Google 登入尚未在 Firebase 啟用，請管理員到 Firebase Console 啟用 Google 登入方式。");
            } else if (code === "auth/unauthorized-domain") {
              setError("此網域尚未加入 Firebase 授權網域，請管理員到 Firebase Console 新增本網站網域。");
            } else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
              setError("已取消 Google 登入。");
            } else {
              setError(err.message || "Google 登入失敗");
            }
          }
        }}
        onJoinWithInviteCode={async (code) => {
          sessionStorage.setItem("pendingInviteCode", code);
          await loginWithLiff();
        }}
        loading={loading}
        error={error}
      />
    );
  }

  const userInitial = (user.displayName || "我").slice(0, 1);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "1rem",
              flexWrap: "wrap",
            }}
          >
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

            {activeGroup && (
              <>
                <select
                  className="select-dark"
                  style={{
                    width: "auto",
                    minWidth: "150px",
                    padding: "0.35rem 0.65rem",
                  }}
                  value={activeGroup.id}
                  onChange={(e) => {
                    const target = groups.find((g) => g.id === e.target.value);
                    if (target) openGroup(target, user, groupSubTab);
                  }}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>

                <nav className="top-subnav">
                  {[
                    { id: "overview", label: "總覽" },
                    { id: "expenses", label: "帳目" },
                    { id: "settle", label: "結算" },
                    { id: "activity", label: "紀錄" },
                    { id: "invite", label: "邀請" },
                    { id: "settings", label: "設定" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`nav-link-btn ${
                        groupSubTab === tab.id ? "active" : ""
                      }`}
                      onClick={() => setGroupSubTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
              </>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setPaymentLinkInput(user.paymentLink || "");
                setPaymentQrInput(user.paymentQrImage || "");
                setPaymentMethodsInput(
                  normalizePaymentMethods(user).length
                    ? normalizePaymentMethods(user)
                    : [{ id: `pm_${Date.now()}`, label: "", account: "", qrImage: "" }]
                );
                setDisplayNameInput(user.displayName || "");
                setModalError("");
                setModalMode("payment");
              }}
            >
              個人設定
            </button>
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
            <span className="avatar-badge" title={user.displayName}>
              {userInitial}
            </span>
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
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>{actionMsg}</span>
            <button
              type="button"
              style={{
                background: "transparent",
                border: "none",
                color: "#9ca3af",
                cursor: "pointer",
              }}
              onClick={() => setActionMsg("")}
            >
              ✕
            </button>
          </div>
        )}

        {!activeGroup ? (
          <>
            {pendingInvites.length > 0 && (
              <div className="card-surface" style={{ marginBottom: "1rem", borderColor: "rgba(240,84,44,0.5)" }}>
                <div style={{ fontWeight: 700, marginBottom: "0.5rem" }}>
                  📩 你有 {pendingInvites.length} 個群組邀請
                </div>
                {pendingInvites.map((inv) => (
                  <div key={inv.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", padding: "0.4rem 0" }}>
                    <span style={{ fontSize: "0.9rem" }}>{inv.inviterName} 邀請你加入「{inv.groupName}」</span>
                    <span style={{ display: "flex", gap: "0.4rem" }}>
                      <button type="button" className="btn btn-primary" onClick={async () => {
                        try {
                          await respondInvite(inv, user, true);
                          setPendingInvites((prev) => prev.filter((x) => x.id !== inv.id));
                          setActionMsg(`已加入「${inv.groupName}」`);
                          await loadGroupsAndStats(user.userId, user);
                        } catch (err) { setActionMsg(err.message || "接受邀請失敗"); }
                      }}>接受</button>
                      <button type="button" className="btn btn-secondary" onClick={async () => {
                        try {
                          await respondInvite(inv, user, false);
                          setPendingInvites((prev) => prev.filter((x) => x.id !== inv.id));
                        } catch (err) { setActionMsg(err.message || "拒絕邀請失敗"); }
                      }}>拒絕</button>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ marginBottom: "1.25rem" }}>
              <h1 style={{ margin: 0, fontSize: "1.6rem" }}>
                嗨，{user.displayName}
              </h1>
              <p
                style={{
                  margin: "0.3rem 0 0",
                  color: "#9ca3af",
                  fontSize: "0.92rem",
                }}
              >
                你有 {groups.length} 個群組，其中 {overallStats.unsettledGroups}{" "}
                個尚未結清
              </p>
            </div>

            <div className="summary-grid">
              <div className="stat-card">
                <div className="stat-label">總共會收回</div>
                <div className="stat-value" style={{ color: "#22c58b" }}>
                  {formatNTD(overallStats.toReceive)}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">總共要付出</div>
                <div className="stat-value" style={{ color: "#f0542c" }}>
                  {formatNTD(overallStats.toPay)}
                </div>
              </div>
              <div className="stat-card">
                <div className="stat-label">本月記帳</div>
                <div className="stat-value">{overallStats.monthlyCount} 筆</div>
              </div>
            </div>

            <div className="card-surface" style={{ marginBottom: "1.25rem" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  marginBottom: "0.9rem",
                }}
              >
                <div>
                  <h3 style={{ margin: 0 }}>全部群組總結算（跨群組抵銷）</h3>
                  <div
                    style={{
                      fontSize: "0.83rem",
                      color: "#9ca3af",
                      marginTop: "0.2rem",
                    }}
                  >
                    自動彙整各群組往來：可先回報「我已轉帳（待確認）」，再由收款方點擊「確認收到款項」一併結清
                  </div>
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: "0.85rem",
                    fontSize: "0.86rem",
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ color: "#f0542c", fontWeight: 700 }}>
                    我欠別人：{formatNTD(crossGroupSummary.totalOweOthers)}
                  </span>
                  <span style={{ color: "#22c58b", fontWeight: 700 }}>
                    別人欠我：{formatNTD(crossGroupSummary.totalOthersOweMe)}
                  </span>
                </div>
              </div>

              {crossGroupSummary.oweOthers.length === 0 &&
              crossGroupSummary.othersOweMe.length === 0 ? (
                <p style={{ color: "#9ca3af", margin: 0, fontSize: "0.9rem" }}>
                  目前所有群組帳目皆已打平，沒有跨群組未結清往來。
                </p>
              ) : (
                <div className="two-col-grid">
                  <div>
                    <div
                      style={{
                        fontSize: "0.88rem",
                        fontWeight: 700,
                        color: "#f87171",
                        marginBottom: "0.55rem",
                      }}
                    >
                      我欠每人多少（{crossGroupSummary.oweOthers.length} 人）
                    </div>
                    {crossGroupSummary.oweOthers.length === 0 ? (
                      <div
                        style={{
                          fontSize: "0.84rem",
                          color: "#9ca3af",
                          padding: "0.5rem 0",
                        }}
                      >
                        目前沒有欠任何人款項
                      </div>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.6rem",
                        }}
                      >
                        {crossGroupSummary.oweOthers.map((p) => {
                          const iOweItems = p.groupItems.filter(
                            (item) => item.direction === "i_owe"
                          );
                          const allAlreadyReported =
                            iOweItems.length > 0 &&
                            iOweItems.every((item) => item.pendingItem);

                          return (
                            <div
                              key={p.peerKey}
                              style={{
                                padding: "0.7rem 0.8rem",
                                borderRadius: "10px",
                                backgroundColor: "#0f1115",
                                border: "1px solid #232730",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "0.6rem",
                                flexWrap: "wrap",
                              }}
                            >
                              <div>
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "0.4rem",
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <strong>欠 {p.peerName}</strong>
                                  <strong style={{ color: "#f0542c" }}>
                                    {formatNTD(Math.abs(p.net))}
                                  </strong>
                                  {p.reportedByMeCount > 0 && (
                                    <span
                                      style={{
                                        padding: "0.1rem 0.45rem",
                                        borderRadius: "999px",
                                        fontSize: "0.73rem",
                                        fontWeight: 700,
                                        backgroundColor:
                                          "rgba(59, 130, 246, 0.2)",
                                        color: "#93c5fd",
                                        border:
                                          "1px solid rgba(59, 130, 246, 0.45)",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      待 {p.peerName} 確認（{p.reportedByMeCount}
                                      ）
                                    </span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    fontSize: "0.78rem",
                                    color: "#9ca3af",
                                    marginTop: "0.18rem",
                                  }}
                                >
                                  涉及 {p.groupCount} 個群組：{p.groupListText}
                                </div>
                              </div>

                              <div
                                style={{
                                  display: "flex",
                                  gap: "0.35rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                {allAlreadyReported ? (
                                  <span
                                    style={{
                                      fontSize: "0.78rem",
                                      color: "#93c5fd",
                                      padding: "0.25rem 0.4rem",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    已回報轉帳，等待確認
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{
                                      padding: "0.28rem 0.6rem",
                                      fontSize: "0.78rem",
                                      borderColor: "rgba(59, 130, 246, 0.5)",
                                      color: "#93c5fd",
                                      whiteSpace: "nowrap",
                                      flexShrink: 0,
                                    }}
                                    disabled={settlingPeerKey === p.peerKey}
                                    onClick={() =>
                                      handleReportTransferAcrossGroups(p)
                                    }
                                  >
                                    {settlingPeerKey === p.peerKey
                                      ? "送出中..."
                                      : "我已轉帳（待確認）"}
                                  </button>
                                )}
                                {p.reportedByMeCount > 0 && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{
                                      padding: "0.28rem 0.6rem",
                                      fontSize: "0.78rem",
                                      color: "#f87171",
                                      borderColor: "rgba(248,113,113,0.4)",
                                      whiteSpace: "nowrap",
                                      flexShrink: 0,
                                    }}
                                    disabled={settlingPeerKey === p.peerKey}
                                    onClick={() =>
                                      handleCancelPendingAcrossGroups(p, "i_owe")
                                    }
                                  >
                                    取消回報
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: "0.88rem",
                        fontWeight: 700,
                        color: "#34d399",
                        marginBottom: "0.55rem",
                      }}
                    >
                      每人欠我多少（{crossGroupSummary.othersOweMe.length} 人）
                    </div>
                    {crossGroupSummary.othersOweMe.length === 0 ? (
                      <div
                        style={{
                          fontSize: "0.84rem",
                          color: "#9ca3af",
                          padding: "0.5rem 0",
                        }}
                      >
                        目前沒有人欠你款項
                      </div>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.6rem",
                        }}
                      >
                        {crossGroupSummary.othersOweMe.map((p) => (
                          <div
                            key={p.peerKey}
                            style={{
                              padding: "0.7rem 0.8rem",
                              borderRadius: "10px",
                              backgroundColor: "#0f1115",
                              border:
                                p.waitingMyConfirmCount > 0
                                  ? "1px solid rgba(59, 130, 246, 0.55)"
                                  : "1px solid #232730",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "0.6rem",
                              flexWrap: "wrap",
                            }}
                          >
                            <div>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.4rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                <strong>{p.peerName}</strong>
                                <span>欠我</span>
                                <strong style={{ color: "#22c58b" }}>
                                  {formatNTD(p.net)}
                                </strong>
                                {p.waitingMyConfirmCount > 0 && (
                                  <span
                                    style={{
                                      padding: "0.1rem 0.45rem",
                                      borderRadius: "999px",
                                      fontSize: "0.73rem",
                                      fontWeight: 700,
                                      backgroundColor:
                                        "rgba(59, 130, 246, 0.2)",
                                      color: "#93c5fd",
                                      border:
                                        "1px solid rgba(59, 130, 246, 0.45)",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    對方已回報轉帳（{p.waitingMyConfirmCount}）
                                  </span>
                                )}
                              </div>
                              <div
                                style={{
                                  fontSize: "0.78rem",
                                  color: "#9ca3af",
                                  marginTop: "0.18rem",
                                }}
                              >
                                涉及 {p.groupCount} 個群組：{p.groupListText}
                              </div>
                            </div>
                            <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                            {p.waitingMyConfirmCount > 0 && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{
                                  padding: "0.3rem 0.65rem",
                                  fontSize: "0.8rem",
                                  color: "#f87171",
                                  borderColor: "rgba(248,113,113,0.4)",
                                  whiteSpace: "nowrap",
                                  flexShrink: 0,
                                }}
                                disabled={settlingPeerKey === p.peerKey}
                                onClick={() =>
                                  handleCancelPendingAcrossGroups(p, "owes_me")
                                }
                              >
                                退回／未收到
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-success"
                              style={{
                                padding: "0.3rem 0.65rem",
                                fontSize: "0.8rem",
                                whiteSpace: "nowrap",
                                flexShrink: 0,
                              }}
                              disabled={
                                settlingPeerKey === p.peerKey ||
                                p.groupItems.length === 0
                              }
                              onClick={() => handleConfirmPeerAcrossGroups(p)}
                            >
                              {settlingPeerKey === p.peerKey
                                ? "結清中..."
                                : p.waitingMyConfirmCount > 0
                                ? `確認收到款項（${p.groupItems.filter((i) => i.direction === "owes_me").length}筆）`
                                : `一鍵結清（${p.groupItems.filter((i) => i.direction === "owes_me").length}筆）`}
                            </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="groups-grid">
              {groups.map((g, i) => {
                const snap = groupSnapshots[g.id] || {};
                const net = toSafeNumber(snap.myNet);
                const isSettled = Math.abs(net) < 0.01;
                const names = snap.memberNames || [];
                const gDeadline = !isSettled
                  ? getDeadlineStatus(g.settlementDeadline)
                  : null;

                return (
                  <div
                    key={g.id}
                    className="group-card"
                    onClick={() => openGroup(g, user, "overview")}
                  >
                    <div
                      className="group-cover"
                      style={{
                        background:
                          COVER_PALETTES[i % COVER_PALETTES.length],
                      }}
                    >
                      <span className="group-tag">#{g.inviteCode}</span>
                      {gDeadline && (
                        <span
                          className="group-tag"
                          style={{
                            backgroundColor: gDeadline.isOverdue
                              ? "rgba(220, 38, 38, 0.88)"
                              : "rgba(15, 23, 42, 0.78)",
                            color: gDeadline.isOverdue ? "#fecaca" : "#fde68a",
                          }}
                        >
                          {gDeadline.shortBadge}
                        </span>
                      )}
                    </div>
                    <div style={{ padding: "1rem 1.1rem" }}>
                      <div style={{ fontWeight: 700, fontSize: "1.08rem" }}>
                        {g.name}
                      </div>
                      <div
                        style={{
                          fontSize: "0.85rem",
                          color: "#9ca3af",
                          marginTop: "0.25rem",
                        }}
                      >
                        {g.description || `${snap.memberCount || 1} 位成員`}
                      </div>

                      <div className="group-card-footer">
                        <div className="avatar-stack">
                          {names.slice(0, 4).map((name, idx) => (
                            <span
                              key={idx}
                              className="mini-avatar"
                              style={{
                                backgroundColor:
                                  AVATAR_COLORS[idx % AVATAR_COLORS.length],
                              }}
                            >
                              {name.slice(0, 1)}
                            </span>
                          ))}
                          {isSettled && (
                            <span className="status-pill settled">已結清</span>
                          )}
                        </div>

                        <strong
                          style={{
                            color:
                              net > 0
                                ? "#22c58b"
                                : net < 0
                                ? "#f0542c"
                                : "#9ca3af",
                            fontSize: "0.98rem",
                          }}
                        >
                          {net > 0
                            ? `+${formatNTD(net)}`
                            : net < 0
                            ? `-${formatNTD(Math.abs(net))}`
                            : "NT$ 0"}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              style={{ marginTop: "1.25rem", display: "flex", gap: "0.65rem", flexWrap: "wrap" }}
            >
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1, minWidth: "150px", padding: "0.8rem 1rem", fontSize: "1rem" }}
                onClick={() => {
                  setModalError("");
                  setModalMode("create");
                }}
              >
                ＋ 建立新群組
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1, minWidth: "150px", padding: "0.8rem 1rem", fontSize: "1rem", borderColor: "rgba(240,84,44,0.55)", color: "#fdba74" }}
                onClick={() => {
                  setModalError("");
                  setModalMode("join");
                }}
              >
                🎟️ 邀請碼加入群組
              </button>
            </div>

            {archivedGroups.length > 0 && (
              <div style={{ marginTop: "1.75rem" }}>
                <h3 style={{ margin: "0 0 0.65rem", color: "#9ca3af" }}>
                  已封存群組（{archivedGroups.length}）
                </h3>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                  }}
                >
                  {archivedGroups.map((g) => (
                    <div
                      key={g.id}
                      className="card-surface"
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.75rem",
                        opacity: 0.75,
                      }}
                    >
                      <span style={{ fontWeight: 700 }}>{g.name}</span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ whiteSpace: "nowrap" }}
                        disabled={archivingGroup}
                        onClick={() => handleUnarchiveGroup(g)}
                      >
                        {archivingGroup ? "處理中..." : "還原"}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "1rem",
                flexWrap: "wrap",
                gap: "0.5rem",
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setActiveGroup(null);
                  loadGroupsAndStats(user.userId);
                }}
              >
                ← 我的群組
              </button>
              <span style={{ color: "#9ca3af", fontSize: "0.88rem" }}>
                邀請碼：{activeGroup.inviteCode}
              </span>
            </div>

            {groupSubTab === "overview" && (
              <>
                <div
                  className="card-surface"
                  style={{
                    marginBottom: "1rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.65rem",
                  }}
                >
                  <span style={{ fontSize: "0.9rem" }}>
                    邀請朋友一起分帳，邀請碼{" "}
                    <strong style={{ color: "#fdba74", letterSpacing: "0.08em" }}>
                      {activeGroup.inviteCode}
                    </strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setGroupSubTab("invite")}
                  >
                    邀請成員
                  </button>
                </div>
                {deadlineStatus && transfers.length > 0 && (
                  <div
                    className="card-surface"
                    style={{
                      marginBottom: "1rem",
                      borderColor:
                        deadlineStatus.severity === "critical"
                          ? "rgba(239, 68, 68, 0.7)"
                          : deadlineStatus.isOverdue
                          ? "rgba(248, 113, 113, 0.55)"
                          : "rgba(251, 191, 36, 0.45)",
                      backgroundColor:
                        deadlineStatus.severity === "critical"
                          ? "rgba(239, 68, 68, 0.14)"
                          : deadlineStatus.isOverdue
                          ? "rgba(248, 113, 113, 0.1)"
                          : "rgba(251, 191, 36, 0.08)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.65rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                      }}
                    >
                      <span
                        style={{
                          color: deadlineStatus.isOverdue
                            ? "#fca5a5"
                            : "#fde68a",
                          fontWeight: 700,
                          fontSize: "0.94rem",
                        }}
                      >
                        {deadlineStatus.isOverdue
                          ? `⚠️ [${deadlineStatus.severityLabel}] `
                          : deadlineStatus.isTomorrow
                          ? "⏰ [明日到期] "
                          : "⏳ [結清提醒] "}
                        {deadlineStatus.label}
                      </span>
                      <span style={{ fontSize: "0.82rem", color: "#d1d5db" }}>
                        尚有 {transfers.length} 筆轉帳未結清，合計{" "}
                        <strong style={{ color: "#fbbf24" }}>
                          {formatNTD(totalUnsettledAmount)}
                        </strong>
                      </span>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        gap: "0.45rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          padding: "0.3rem 0.65rem",
                          fontSize: "0.8rem",
                        }}
                        disabled={savingDeadline}
                        onClick={() => {
                          const nextDate = addDaysToDateStr(
                            activeGroup.settlementDeadline,
                            3
                          );
                          handleSaveDeadline(
                            nextDate,
                            `已將結清期限順延 3 天至 ${nextDate}`
                          );
                        }}
                      >
                        順延 3 天
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          padding: "0.3rem 0.65rem",
                          fontSize: "0.8rem",
                        }}
                        disabled={savingDeadline}
                        onClick={() => {
                          const nextDate = addDaysToDateStr(
                            activeGroup.settlementDeadline,
                            7
                          );
                          handleSaveDeadline(
                            nextDate,
                            `已將結清期限順延 7 天至 ${nextDate}`
                          );
                        }}
                      >
                        順延 7 天
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          padding: "0.3rem 0.65rem",
                          fontSize: "0.8rem",
                          color: "#fbbf24",
                          borderColor: "rgba(251, 191, 36, 0.45)",
                        }}
                        onClick={() =>
                          handleCopyText(
                            buildAllRemindersText(),
                            "已複製全體催款清單，可直接貼到 LINE 群組！"
                          )
                        }
                      >
                        複製催款清單
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{
                          padding: "0.3rem 0.65rem",
                          fontSize: "0.8rem",
                        }}
                        onClick={() => setGroupSubTab("settle")}
                      >
                        前往結算催款
                      </button>
                    </div>
                  </div>
                )}

                <div className="hero-balance-card">
                  <div>
                    <div style={{ fontSize: "0.9rem", opacity: 0.92 }}>
                      {activeGroup.name} ・ 共 {expenses.length} 筆帳目
                    </div>
                    <div style={{ marginTop: "0.5rem", fontSize: "0.95rem" }}>
                      {myGroupBalance >= 0
                        ? "你目前會收回"
                        : "你目前要付出"}
                    </div>
                    <div
                      style={{
                        fontSize: "2.1rem",
                        fontWeight: 800,
                        marginTop: "0.15rem",
                      }}
                    >
                      {formatNTD(Math.abs(myGroupBalance))}
                    </div>
                  </div>
                  <div
                    style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}
                  >
                    <button
                      type="button"
                      className="btn-hero-light"
                      onClick={() => {
                        setGroupSubTab("expenses");
                        resetExpenseForm();
                        setShowAddExpense(true);
                      }}
                    >
                      ＋ 新增帳目
                    </button>
                    <button
                      type="button"
                      className="btn-hero-outline"
                      onClick={() => setGroupSubTab("settle")}
                    >
                      查看結算
                    </button>
                  </div>
                </div>

                <div className="two-col-grid">
                  <div className="card-surface">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "0.85rem",
                      }}
                    >
                      <h3 style={{ margin: 0 }}>最近帳目</h3>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          padding: "0.3rem 0.65rem",
                          fontSize: "0.82rem",
                        }}
                        onClick={() => setGroupSubTab("expenses")}
                      >
                        全部 {expenses.length} 筆
                      </button>
                    </div>

                    {expenses.length === 0 ? (
                      <p style={{ color: "#9ca3af", margin: 0 }}>
                        還沒有帳目，點「＋ 新增帳目」記第一筆吧！
                      </p>
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.7rem",
                        }}
                      >
                        {expenses.slice(0, 4).map((exp) => (
                          <div
                            key={exp.id}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              paddingBottom: "0.55rem",
                              borderBottom: "1px solid #232730",
                            }}
                          >
                            <div>
                              <strong>{exp.title}</strong>
                              <div
                                style={{
                                  fontSize: "0.82rem",
                                  color: "#9ca3af",
                                }}
                              >
                                {exp.paidByName} 付款 ・{" "}
                                {exp.splitType === "exact"
                                  ? `${exp.participantIds?.length || 0} 人各別分攤`
                                  : `${exp.participantIds?.length || 0} 人平分`}
                              </div>
                            </div>
                            <strong>{formatNTD(exp.amount)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="card-surface">
                    <h3 style={{ marginTop: 0, marginBottom: "0.85rem" }}>
                      成員收支
                    </h3>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.8rem",
                      }}
                    >
                      {balances.map((b, idx) => {
                        const pct = Math.min(
                          100,
                          Math.round(
                            (Math.abs(toSafeNumber(b.net)) / maxAbsNet) * 100
                          )
                        );
                        const isPositive = b.net > 0;
                        const isNegative = b.net < 0;
                        return (
                          <div key={b.id || b.userId}>
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                marginBottom: "0.3rem",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.55rem",
                                }}
                              >
                                <span
                                  className="mini-avatar"
                                  style={{
                                    backgroundColor:
                                      AVATAR_COLORS[idx % AVATAR_COLORS.length],
                                  }}
                                >
                                  {(b.displayName || "?").slice(0, 1)}
                                </span>
                                <span style={{ fontSize: "0.92rem" }}>
                                  {b.displayName}
                                </span>
                              </div>
                              <strong
                                style={{
                                  color: isPositive
                                    ? "#22c58b"
                                    : isNegative
                                    ? "#f0542c"
                                    : "#9ca3af",
                                  fontSize: "0.9rem",
                                }}
                              >
                                {isPositive
                                  ? `+${formatNTD(b.net)}`
                                  : isNegative
                                  ? `-${formatNTD(Math.abs(b.net))}`
                                  : "NT$ 0"}
                              </strong>
                            </div>
                            <div className="progress-track">
                              <div
                                className="progress-fill"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: isPositive
                                    ? "#22c58b"
                                    : isNegative
                                    ? "#f0542c"
                                    : "#4b5563",
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            )}

            {groupSubTab === "expenses" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.9rem",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: "1.25rem" }}>
                    帳目明細（{expenses.length} 筆）
                  </h2>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={expenses.length === 0}
                    onClick={exportExpensesCsv}
                  >
                    匯出 CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      if (showAddExpense) {
                        setShowAddExpense(false);
                        resetExpenseForm();
                      } else {
                        resetExpenseForm();
                        setShowAddExpense(true);
                      }
                    }}
                  >
                    {showAddExpense ? "收起表單" : "＋ 新增帳目"}
                  </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                  }}
                >
                  <input
                    type="search"
                    className="input-dark"
                    placeholder="搜尋帳目名稱或付款人"
                    value={expenseSearch}
                    onChange={(e) => setExpenseSearch(e.target.value)}
                  />
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "0.45rem",
                    }}
                  >
                    {["全部", ...EXPENSE_CATEGORIES].map((cat) => {
                      const stat =
                        cat === "全部"
                          ? {
                              count: expenses.length,
                              totalCents: expenses.reduce(
                                (sum, exp) => sum + toCents(exp.amount),
                                0
                              ),
                            }
                          : expenseCategoryStats[cat];
                      return (
                        <button
                          key={cat}
                          type="button"
                          className={`chip-btn ${
                            expenseCategoryFilter === cat ? "active" : ""
                          }`}
                          onClick={() => setExpenseCategoryFilter(cat)}
                        >
                          {cat} {formatNTD(fromCents(stat.totalCents))}（
                          {stat.count} 筆）
                        </button>
                      );
                    })}
                  </div>
                </div>

                {showAddExpense && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setExpenseFormError("");

                      if (liveExpenseValidationError) {
                        setExpenseFormError(liveExpenseValidationError);
                        return;
                      }

                      const payer = members.find(
                        (m) => m.userId === paidByUserId
                      );
                      if (!payer) {
                        setExpenseFormError(
                          "原付款人已不在群組中，請重新選擇付款人後再儲存"
                        );
                        return;
                      }

                      let savedTitle = "";
                      let savedAmount = 0;
                      try {
                        if (splitMode === "equal") {
                          const rawForeignTotal = roundByCurrency(
                            Number(expenseAmount),
                            expenseCurrency
                          );
                          const convertedTwdTotal = Math.round(
                            rawForeignTotal * effectiveRate
                          );
                          const foreignSuffix =
                            expenseCurrency !== "TWD"
                              ? ` (${formatForeignAmount(
                                  expenseCurrency,
                                  rawForeignTotal
                                )})`
                              : "";
                          const formattedTitle = `[${expenseCategory}] ${expenseTitle.trim()}${foreignSuffix}`;
                          savedTitle = formattedTitle;
                          savedAmount = convertedTwdTotal;
                          const parts = members.filter((m) =>
                            selectedParticipantIds.includes(m.userId)
                          );

                          if (editingExpenseId) {
                            await updateExpense({
                              expenseId: editingExpenseId,
                              groupId: activeGroup.id,
                              title: formattedTitle,
                              amount: convertedTwdTotal,
                              payer,
                              splitType: "equal",
                              participants: parts,
                              receiptImage,
                              originalCurrency: expenseCurrency,
                              originalAmount: rawForeignTotal,
                            });
                          } else {
                            await addExpenseWithEqualSplit({
                              groupId: activeGroup.id,
                              title: formattedTitle,
                              amount: convertedTwdTotal,
                              payer,
                              participants: parts,
                              receiptImage: receiptImage || undefined,
                              originalCurrency: expenseCurrency,
                              originalAmount: rawForeignTotal,
                            });
                          }
                        } else {
                          const rawCustomList = members.map((m) => ({
                            userId: m.userId,
                            displayName: m.displayName,
                            rawAmount: roundByCurrency(
                              toSafeNumber(customAmounts[m.userId]),
                              expenseCurrency
                            ),
                          }));
                          const rawSum = fromCents(
                            rawCustomList.reduce(
                              (acc, item) => acc + toCents(item.rawAmount),
                              0
                            )
                          );
                          const rawFinalTotal = expenseAmount
                            ? roundByCurrency(
                                Number(expenseAmount),
                                expenseCurrency
                              )
                            : rawSum;

                          const customListTwd = rawCustomList.map((item) => ({
                            userId: item.userId,
                            displayName: item.displayName,
                            amount: Math.round(
                              item.rawAmount * effectiveRate
                            ),
                          }));
                          const finalTotalTwd = customListTwd.reduce(
                            (acc, item) => acc + item.amount,
                            0
                          );
                          const foreignSuffix =
                            expenseCurrency !== "TWD"
                              ? ` (${formatForeignAmount(
                                  expenseCurrency,
                                  rawFinalTotal
                                )})`
                              : "";
                          const formattedTitle = `[${expenseCategory}] ${expenseTitle.trim()}${foreignSuffix}`;
                          savedTitle = formattedTitle;
                          savedAmount = finalTotalTwd;

                          if (editingExpenseId) {
                            await updateExpense({
                              expenseId: editingExpenseId,
                              groupId: activeGroup.id,
                              title: formattedTitle,
                              amount: finalTotalTwd,
                              payer,
                              splitType: "exact",
                              customSplits: customListTwd,
                              receiptImage,
                              originalCurrency: expenseCurrency,
                              originalAmount: rawFinalTotal,
                            });
                          } else {
                            await addExpenseWithCustomSplit({
                              groupId: activeGroup.id,
                              title: formattedTitle,
                              amount: finalTotalTwd,
                              payer,
                              customSplits: customListTwd,
                              receiptImage: receiptImage || undefined,
                              originalCurrency: expenseCurrency,
                              originalAmount: rawFinalTotal,
                            });
                          }
                        }

                        const isEdit = Boolean(editingExpenseId);
                        logAct(
                          isEdit ? "expense_update" : "expense_create",
                          `${isEdit ? "編輯" : "新增"}帳目「${savedTitle}」`,
                          savedAmount
                        );
                        if (!isEdit) saveSplitMemory();
                        resetExpenseForm();
                        setShowAddExpense(false);
                        setActionMsg(isEdit ? "已更新帳目" : "已新增帳目");
                        await openGroup(activeGroup, user, "expenses");
                        await loadGroupsAndStats(user.userId);
                      } catch (err) {
                        setExpenseFormError(
                          err.message || "儲存帳目失敗，請稍後再試"
                        );
                      }
                    }}
                    className="card-surface"
                  >
                    <h3 style={{ marginTop: 0 }}>
                      {editingExpenseId ? "編輯帳目" : "新增一筆帳目"}
                    </h3>
                    {!editingExpenseId && (
                      <div style={{ marginBottom: "0.9rem", padding: "0.7rem 0.8rem", borderRadius: "10px", backgroundColor: "#0f1115", border: "1px dashed #374151" }}>
                        <div style={{ fontSize: "0.85rem", fontWeight: 700, marginBottom: "0.45rem" }}>
                          發票記帳（QR 最準、本地辨識不耗用量）
                        </div>
                        <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={scanningInvoice}
                            onClick={async () => {
                              setScanningInvoice(true);
                              setInvoiceLeftFound(false);
                              setInvoiceStatus("相機開啟中，請先對準電子發票左側 QR…");
                              const controller = new AbortController();
                              invoiceScanAbortRef.current = controller;
                              try {
                                await new Promise((r) => setTimeout(r, 100));
                                const result = await scanInvoiceWithCamera(
                                  invoiceVideoRef.current,
                                  {
                                    signal: controller.signal,
                                    onLeftFound: () => {
                                      setInvoiceLeftFound(true);
                                      setInvoiceStatus("已讀到左側 QR（金額），請再對準右側 QR 讀品項明細，或按「跳過明細」。");
                                    },
                                  }
                                );
                                applyInvoiceResult(result, "QR 掃描");
                              } catch (err) {
                                setInvoiceStatus("相機無法開啟（可能未授權），可改用上傳照片辨識。");
                              } finally {
                                setScanningInvoice(false);
                                setInvoiceLeftFound(false);
                                invoiceScanAbortRef.current = null;
                              }
                            }}
                          >
                            {scanningInvoice ? "掃描中…" : "掃發票 QR"}
                          </button>
                          {scanningInvoice && invoiceLeftFound && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => invoiceScanAbortRef.current?.abort()}
                            >
                              跳過明細
                            </button>
                          )}
                          <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                            上傳發票照片辨識
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: "none" }}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (!file) return;
                                try {
                                  setInvoiceStatus("辨識中：先讀 QR…");
                                  const qr = await decodeQrFromImageFile(file).catch(() => null);
                                  if (qr) {
                                    applyInvoiceResult(qr, "QR");
                                    const compressed = await compressImageToDataUrl(file).catch(() => "");
                                    if (compressed) setReceiptImage(compressed);
                                    return;
                                  }
                                  setInvoiceStatus("照片沒有 QR，改用本地 OCR 辨識（第一次需下載語言檔，照片不離開裝置）…");
                                  const ocr = await ocrReceipt(file, (pct) =>
                                    setInvoiceStatus(`本地 OCR 辨識中… ${pct}%`)
                                  );
                                  applyInvoiceResult(ocr, "OCR");
                                  const compressed = await compressImageToDataUrl(file).catch(() => "");
                                  if (compressed) setReceiptImage(compressed);
                                } catch (err) {
                                  setInvoiceStatus(err.message || "辨識失敗，請手動輸入。");
                                }
                              }}
                            />
                          </label>
                        </div>
                        {scanningInvoice && (
                          <video ref={invoiceVideoRef} playsInline muted style={{ width: "100%", maxWidth: "360px", borderRadius: "10px", marginTop: "0.6rem" }} />
                        )}
                        {invoiceStatus && (
                          <div style={{ fontSize: "0.8rem", color: "#93c5fd", marginTop: "0.5rem" }}>{invoiceStatus}</div>
                        )}
                      </div>
                    )}

                    {(expenseFormError || liveExpenseValidationError) && (
                      <div
                        style={{
                          marginBottom: "0.75rem",
                          padding: "0.55rem 0.75rem",
                          borderRadius: "8px",
                          backgroundColor: "rgba(239, 68, 68, 0.14)",
                          border: "1px solid rgba(239, 68, 68, 0.45)",
                          color: "#fca5a5",
                          fontSize: "0.86rem",
                        }}
                      >
                        {expenseFormError || liveExpenseValidationError}
                      </div>
                    )}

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
                        placeholder="項目名稱（例如：晚餐、車資）"
                        value={expenseTitle}
                        onChange={(e) => {
                          setExpenseTitle(e.target.value);
                          setExpenseFormError("");
                        }}
                        required
                      />
                      <input
                        type="number"
                        min={getCurrencyStep(expenseCurrency)}
                        max={MAX_EXPENSE_AMOUNT_TWD}
                        step={getCurrencyStep(expenseCurrency)}
                        className={`input-dark${ZERO_DECIMAL_CURRENCIES.has(expenseCurrency) || expenseCurrency === "TWD" ? " no-spinner" : ""}`}
                        placeholder={
                          splitMode === "exact"
                            ? `總金額 (${expenseCurrency}，可留空)`
                            : `總金額 (${expenseCurrency})`
                        }
                        value={expenseAmount}
                        onChange={(e) => {
                          setExpenseAmount(stripLeadingZeros(e.target.value));
                          setExpenseFormError("");
                        }}
                        required={splitMode === "equal"}
                      />
                    </div>

                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "0.5rem",
                        marginBottom: "0.8rem",
                        padding: "0.65rem 0.75rem",
                        borderRadius: "10px",
                        backgroundColor: "#0f1115",
                        border: "1px solid #232730",
                      }}
                    >
                      <span style={{ fontSize: "0.85rem", color: "#9ca3af" }}>
                        消費幣別：
                      </span>
                      <select
                        className="select-dark"
                        style={{ width: "auto", minWidth: "155px" }}
                        value={expenseCurrency}
                        onChange={(e) => handleCurrencyChange(e.target.value)}
                      >
                        {SUPPORTED_CURRENCIES.map((cur) => (
                          <option key={cur.code} value={cur.code}>
                            {cur.name}
                          </option>
                        ))}
                      </select>

                      {expenseCurrency !== "TWD" && (
                        <>
                          <span
                            style={{ fontSize: "0.84rem", color: "#9ca3af" }}
                          >
                            1 {expenseCurrency} =
                          </span>
                          <strong style={{ color: "#e5e7eb" }}>
                            {exchangeRateInput}
                          </strong>
                          <span
                            style={{ fontSize: "0.84rem", color: "#9ca3af" }}
                          >
                            TWD
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              padding: "0.28rem 0.6rem",
                              fontSize: "0.78rem",
                              whiteSpace: "nowrap",
                            }}
                            onClick={() =>
                              refreshExchangeRates(expenseCurrency, true)
                            }
                          >
                            更新匯率
                          </button>
                        </>
                      )}

                      {expenseCurrency !== "TWD" && (
                        <div
                          style={{
                            width: "100%",
                            fontSize: "0.83rem",
                            color: "#6ee7b7",
                            marginTop: "0.15rem",
                          }}
                        >
                          {toSafeNumber(expenseAmount) > 0
                            ? `折合台幣：${formatNTD(
                                Math.round(
                                  roundByCurrency(
                                    expenseAmount,
                                    expenseCurrency
                                  ) * effectiveRate
                                )
                              )}（四捨五入至整數台幣結算）`
                            : `請輸入 ${expenseCurrency} 金額（${
                                ZERO_DECIMAL_CURRENCIES.has(expenseCurrency)
                                  ? "僅限整數"
                                  : "最多小數兩位"
                              }），系統將自動換算成台幣記帳`}
                          {rateMeta.isLive && rateMeta.updatedAt
                            ? ` ・ 即時匯率更新於 ${rateMeta.updatedAt}`
                            : ""}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "0.45rem",
                        marginBottom: "0.8rem",
                      }}
                    >
                      {["餐飲", "交通", "住宿", "門票", "購物", "其他"].map(
                        (cat) => (
                          <button
                            key={cat}
                            type="button"
                            className={`chip-btn ${
                              expenseCategory === cat ? "active" : ""
                            }`}
                            onClick={() => setExpenseCategory(cat)}
                          >
                            {cat}
                          </button>
                        )
                      )}
                    </div>

                    <div style={{ marginBottom: "0.75rem" }}>
                      <label
                        style={{
                          fontSize: "0.85rem",
                          color: "#9ca3af",
                          marginRight: "0.5rem",
                        }}
                      >
                        誰付的錢：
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
                        alignItems: "center",
                        gap: "0.5rem",
                        marginBottom: "0.75rem",
                      }}
                    >
                      <span style={{ fontSize: "0.85rem", color: "#9ca3af" }}>
                        分攤方式：
                      </span>
                      <button
                        type="button"
                        className={`chip-btn ${
                          splitMode === "equal" ? "active" : ""
                        }`}
                        onClick={() => setSplitMode("equal")}
                      >
                        平均分攤
                      </button>
                      <button
                        type="button"
                        className={`chip-btn ${
                          splitMode === "exact" ? "active" : ""
                        }`}
                        onClick={() => setSplitMode("exact")}
                      >
                        各別金額（依單價）
                      </button>
                    </div>

                    {splitMode === "equal" ? (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "0.65rem",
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
                    ) : (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.55rem",
                          marginBottom: "0.9rem",
                          padding: "0.75rem",
                          borderRadius: "10px",
                          backgroundColor: "#0f1115",
                          border: "1px solid #232730",
                        }}
                      >
                        {members.map((m) => {
                          const rawMemberVal = roundByCurrency(
                            toSafeNumber(customAmounts[m.userId]),
                            expenseCurrency
                          );
                          return (
                            <div
                              key={m.userId}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "0.75rem",
                              }}
                            >
                              <span style={{ fontSize: "0.9rem" }}>
                                {m.displayName}
                                {expenseCurrency !== "TWD" &&
                                  rawMemberVal > 0 && (
                                    <span
                                      style={{
                                        marginLeft: "0.45rem",
                                        fontSize: "0.8rem",
                                        color: "#9ca3af",
                                      }}
                                    >
                                      (≈{" "}
                                      {formatNTD(
                                        Math.round(rawMemberVal * effectiveRate)
                                      )}
                                      )
                                    </span>
                                  )}
                              </span>
                              <input
                                type="number"
                                min="0"
                                step={getCurrencyStep(expenseCurrency)}
                                className={`input-dark${ZERO_DECIMAL_CURRENCIES.has(expenseCurrency) || expenseCurrency === "TWD" ? " no-spinner" : ""}`}
                                style={{ maxWidth: "150px", textAlign: "right" }}
                                placeholder={`0 (${expenseCurrency})`}
                                value={customAmounts[m.userId] ?? ""}
                                onChange={(e) =>
                                  setCustomAmounts((prev) => ({
                                    ...prev,
                                    [m.userId]: stripLeadingZeros(e.target.value),
                                  }))
                                }
                              />
                            </div>
                          );
                        })}

                        {(() => {
                          const enteredSumCents = members.reduce(
                            (acc, m) => acc + toCents(customAmounts[m.userId]),
                            0
                          );
                          const enteredSum = fromCents(enteredSumCents);
                          const targetTotal = toSafeNumber(expenseAmount);
                          const diff = fromCents(
                            toCents(targetTotal) - enteredSumCents
                          );
                          const enteredTwdSum = Math.round(
                            enteredSum * effectiveRate
                          );

                          return (
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                flexWrap: "wrap",
                                gap: "0.4rem",
                                paddingTop: "0.5rem",
                                borderTop: "1px dashed #232730",
                                fontSize: "0.84rem",
                                color: "#9ca3af",
                              }}
                            >
                              <span>
                                已輸入加總：
                                {formatForeignAmount(
                                  expenseCurrency,
                                  enteredSum
                                )}
                                {expenseCurrency !== "TWD"
                                  ? `（約 ${formatNTD(enteredTwdSum)}）`
                                  : ""}
                              </span>
                              {targetTotal > 0 ? (
                                <span
                                  style={{
                                    color:
                                      Math.abs(diff) <= 0.01
                                        ? "#22c58b"
                                        : "#fbbf24",
                                  }}
                                >
                                  {Math.abs(diff) <= 0.01
                                    ? "金額相符 ✓"
                                    : diff > 0
                                    ? `還差 ${formatForeignAmount(
                                        expenseCurrency,
                                        diff
                                      )}`
                                    : `超出 ${formatForeignAmount(
                                        expenseCurrency,
                                        Math.abs(diff)
                                      )}`}
                                </span>
                              ) : (
                                <span style={{ color: "#6ee7b7" }}>
                                  送出時將自動帶入總金額{" "}
                                  {formatNTD(enteredTwdSum)}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    <div style={{ marginBottom: "0.9rem" }}>
                      <label
                        style={{
                          fontSize: "0.85rem",
                          color: "#9ca3af",
                          display: "block",
                          marginBottom: "0.4rem",
                        }}
                      >
                        收據照片（選填）
                      </label>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.6rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <input
                          type="file"
                          accept="image/*"
                          className="input-dark"
                          style={{ maxWidth: "260px" }}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            try {
                              const compressed =
                                await compressImageToDataUrl(file);
                              setReceiptImage(compressed);
                            } catch (err) {
                              setExpenseFormError(
                                err.message || "收據照片讀取失敗"
                              );
                            }
                          }}
                        />
                        {receiptImage && (
                          <>
                            <img
                              src={receiptImage}
                              alt="收據照片預覽"
                              style={{
                                width: "52px",
                                height: "52px",
                                objectFit: "cover",
                                borderRadius: "8px",
                                border: "1px solid #374151",
                                cursor: "pointer",
                              }}
                              title="點擊放大查看收據"
                              onClick={() =>
                                setPreviewQrData({
                                  name: expenseTitle || "帳目",
                                  title: "收據照片",
                                  image: receiptImage,
                                  link: "",
                                })
                              }
                            />
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{
                                padding: "0.25rem 0.6rem",
                                fontSize: "0.78rem",
                                color: "#f87171",
                                borderColor: "rgba(248,113,113,0.4)",
                              }}
                              onClick={() => setReceiptImage("")}
                            >
                              移除照片
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={Boolean(liveExpenseValidationError)}
                        style={{
                          opacity: liveExpenseValidationError ? 0.55 : 1,
                        }}
                      >
                        {editingExpenseId ? "儲存變更" : "確認新增"}
                      </button>
                      {editingExpenseId && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            resetExpenseForm();
                            setShowAddExpense(false);
                          }}
                        >
                          取消編輯
                        </button>
                      )}
                    </div>
                  </form>
                )}

                {filteredExpenses.length === 0 && (
                  <div
                    className="card-surface"
                    style={{ color: "#9ca3af", textAlign: "center" }}
                  >
                    {expenses.length === 0
                      ? "尚無帳目，點「＋ 新增帳目」開始記帳"
                      : "沒有符合搜尋或分類的帳目"}
                  </div>
                )}

                {filteredExpenses.map((exp) => {
                  const createdText = formatExpenseDateTime(exp.createdAt);
                  const isExpanded =
                    Boolean(exp.id) && expandedExpenseIds.includes(exp.id);
                  const isExactSplit = exp.splitType === "exact";
                  const breakdowns = isExpanded ? getExpenseBreakdowns(exp) : [];

                  return (
                    <div key={exp.id} className="card-surface">
                      <div
                        className="expense-row"
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.75rem",
                        }}
                      >
                        <div
                          className="expense-info"
                          style={{ cursor: "pointer", flex: 1, minWidth: 0 }}
                          onClick={() => toggleExpenseExpand(exp.id)}
                        >
                          <strong>{exp.title}</strong>
                          <div style={{ fontSize: "0.85rem", color: "#9ca3af" }}>
                            {exp.paidByName} 付款 ・{" "}
                            {isExactSplit
                              ? `${exp.participantIds?.length || 0} 人各別分攤`
                              : `${exp.participantIds?.length || 0} 人平分`}
                            {createdText ? ` ・ ${createdText}` : ""}
                          </div>
                        </div>
                        <div
                          className="expense-actions"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.45rem",
                            flexWrap: "wrap",
                          }}
                        >
                          <strong>{formatNTD(exp.amount)}</strong>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              padding: "0.3rem 0.65rem",
                              fontSize: "0.82rem",
                              whiteSpace: "nowrap",
                            }}
                            onClick={() => toggleExpenseExpand(exp.id)}
                          >
                            {isExpanded ? "收起 ▴" : "明細 ▾"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              padding: "0.3rem 0.65rem",
                              fontSize: "0.82rem",
                              color: "#93c5fd",
                              borderColor: "rgba(59,130,246,0.4)",
                              whiteSpace: "nowrap",
                            }}
                            onClick={() => startEditExpense(exp)}
                          >
                            編輯
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{
                              padding: "0.3rem 0.65rem",
                              fontSize: "0.82rem",
                              color: "#f87171",
                              borderColor: "rgba(248,113,113,0.35)",
                              whiteSpace: "nowrap",
                            }}
                            onClick={() => handleDeleteExpense(exp)}
                          >
                            刪除
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div
                          style={{
                            marginTop: "0.75rem",
                            paddingTop: "0.75rem",
                            borderTop: "1px dashed #232730",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: "0.4rem",
                              fontSize: "0.82rem",
                              color: "#9ca3af",
                              marginBottom: "0.55rem",
                            }}
                          >
                            <span>
                              分攤方式：
                              <strong style={{ color: "#e5e7eb" }}>
                                {isExactSplit ? "個別分攤" : "平均分攤"}
                              </strong>{" "}
                              ・ 先墊付者：
                              <strong style={{ color: "#6ee7b7" }}>
                                {exp.paidByName}
                              </strong>
                            </span>
                            <span>共 {breakdowns.length} 人分攤</span>
                          </div>

                          {breakdowns.length === 0 ? (
                            <div
                              style={{
                                fontSize: "0.83rem",
                                color: "#9ca3af",
                              }}
                            >
                              查無參與分攤成員明細
                            </div>
                          ) : (
                            <div
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.4rem",
                              }}
                            >
                              {breakdowns.map((item) => (
                                <div
                                  key={item.key}
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    padding: "0.45rem 0.65rem",
                                    borderRadius: "8px",
                                    backgroundColor: "#0f1115",
                                    border: "1px solid #232730",
                                    fontSize: "0.86rem",
                                  }}
                                >
                                  <span>{item.name} 需付</span>
                                  <strong style={{ color: "#fbbf24" }}>
                                    {formatNTD(item.owedAmount)}
                                  </strong>
                                </div>
                              ))}
                            </div>
                          )}

                          {exp.receiptImage && (
                            <div style={{ marginTop: "0.75rem" }}>
                              <div
                                style={{
                                  fontSize: "0.82rem",
                                  color: "#9ca3af",
                                  marginBottom: "0.4rem",
                                }}
                              >
                                收據照片（點擊放大）
                              </div>
                              <img
                                src={exp.receiptImage}
                                alt={`${exp.title} 收據照片`}
                                style={{
                                  width: "96px",
                                  height: "96px",
                                  objectFit: "cover",
                                  borderRadius: "10px",
                                  border: "1px solid #374151",
                                  cursor: "pointer",
                                }}
                                onClick={() =>
                                  setPreviewQrData({
                                    name: exp.title,
                                    title: `${exp.title} 收據照片`,
                                    image: exp.receiptImage,
                                    link: "",
                                  })
                                }
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {groupSubTab === "settle" && (
              <div className="two-col-grid">
                <div className="card-surface">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                      flexWrap: "wrap",
                      marginBottom: "0.75rem",
                    }}
                  >
                    <h3 style={{ margin: 0 }}>
                      最佳化轉帳清單
                      {transfers.length > 0 && (
                        <span
                          style={{
                            marginLeft: "0.45rem",
                            fontSize: "0.82rem",
                            fontWeight: 500,
                            color: "#9ca3af",
                          }}
                        >
                          （共 {formatNTD(totalUnsettledAmount)}）
                        </span>
                      )}
                    </h3>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.45rem",
                        flexWrap: "wrap",
                      }}
                    >
                      {deadlineStatus && transfers.length > 0 && (
                        <span
                          style={{
                            fontSize: "0.8rem",
                            color: deadlineStatus.isOverdue
                              ? "#f87171"
                              : "#fbbf24",
                          }}
                        >
                          {deadlineStatus.label}
                        </span>
                      )}
                      {transfers.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{
                            padding: "0.24rem 0.55rem",
                            fontSize: "0.76rem",
                            color: "#fbbf24",
                            borderColor: "rgba(251, 191, 36, 0.45)",
                            whiteSpace: "nowrap",
                          }}
                          onClick={() =>
                            handleCopyText(
                              buildAllRemindersText(),
                              "已複製全體催款清單！"
                            )
                          }
                        >
                          複製全體催款
                        </button>
                      )}
                    </div>
                  </div>

                  {transfers.length === 0 ? (
                    <p style={{ color: "#9ca3af", margin: 0 }}>
                      目前帳目皆已打平！
                    </p>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.85rem",
                      }}
                    >
                      {transfers.map((t, idx) => {
                        const recipientMethods =
                          paymentMethodsMap[t.toUserId] || [];
                        const selectedMethod =
                          recipientMethods.find(
                            (m) =>
                              m.id ===
                              selectedPaymentMethods[
                                `${t.fromUserId}_${t.toUserId}`
                              ]
                          ) || recipientMethods[0];
                        const recipientLink =
                          selectedMethod?.account ||
                          paymentMap[t.toUserId] ||
                          "";
                        const recipientQr =
                          selectedMethod?.qrImage ||
                          paymentImageMap[t.toUserId] ||
                          "";
                        const isUrl = /^https?:\/\//i.test(recipientLink);
                        const isRecipient = Boolean(
                          user?.userId && user.userId === t.toUserId
                        );
                        const isPayer = Boolean(
                          user?.userId && user.userId === t.fromUserId
                        );
                        const recipientIsManual = String(
                          t.toUserId || ""
                        ).startsWith("guest_");
                        const canConfirmOnBehalf = Boolean(
                          recipientIsManual &&
                            user?.userId &&
                            activeGroup?.createdBy === user.userId
                        );
                        const pendingSettlement = settlements.find(
                          (st) =>
                            st.status === "pending_recipient" &&
                            st.fromUserId === t.fromUserId &&
                            st.toUserId === t.toUserId
                        );

                        return (
                          <div
                            key={idx}
                            style={{
                              padding: "0.75rem",
                              borderRadius: "10px",
                              backgroundColor: "#0f1115",
                              border:
                                deadlineStatus?.severity === "critical"
                                  ? "1px solid rgba(239,68,68,0.6)"
                                  : deadlineStatus?.isOverdue
                                  ? "1px solid rgba(248,113,113,0.45)"
                                  : "1px solid #232730",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.6rem",
                              }}
                            >
                              <span
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  flexWrap: "wrap",
                                  gap: "0.45rem",
                                }}
                              >
                                <span>
                                  <strong>{t.fromUserName}</strong> →{" "}
                                  <strong>{t.toUserName}</strong>{" "}
                                  <strong style={{ color: "#fbbf24" }}>
                                    {formatNTD(t.amount)}
                                  </strong>
                                </span>
                                {pendingSettlement && (
                                  <span
                                    style={{
                                      marginLeft: "0.45rem",
                                      padding: "0.12rem 0.45rem",
                                      borderRadius: "999px",
                                      fontSize: "0.75rem",
                                      fontWeight: 700,
                                      backgroundColor:
                                        "rgba(59, 130, 246, 0.2)",
                                      color: "#93c5fd",
                                      border:
                                        "1px solid rgba(59, 130, 246, 0.45)",
                                      whiteSpace: "nowrap",
                                      display: "inline-block",
                                    }}
                                  >
                                    待 {t.toUserName} 確認收款
                                  </span>
                                )}
                                {deadlineStatus?.isOverdue && (
                                  <span
                                    style={{
                                      marginLeft: "0.45rem",
                                      padding: "0.12rem 0.45rem",
                                      borderRadius: "999px",
                                      fontSize: "0.75rem",
                                      fontWeight: 700,
                                      backgroundColor:
                                        deadlineStatus.severity === "critical"
                                          ? "rgba(239, 68, 68, 0.26)"
                                          : "rgba(248, 113, 113, 0.2)",
                                      color: "#fca5a5",
                                      border:
                                        "1px solid rgba(248, 113, 113, 0.45)",
                                      whiteSpace: "nowrap",
                                      display: "inline-block",
                                    }}
                                  >
                                    {deadlineStatus.shortBadge}・
                                    {deadlineStatus.severityLabel}
                                  </span>
                                )}
                                {deadlineStatus?.isTomorrow && (
                                  <span
                                    style={{
                                      marginLeft: "0.45rem",
                                      padding: "0.12rem 0.45rem",
                                      borderRadius: "999px",
                                      fontSize: "0.75rem",
                                      fontWeight: 700,
                                      backgroundColor:
                                        "rgba(251, 191, 36, 0.2)",
                                      color: "#fbbf24",
                                      border:
                                        "1px solid rgba(251, 191, 36, 0.45)",
                                      whiteSpace: "nowrap",
                                      display: "inline-block",
                                    }}
                                  >
                                    明日到期
                                  </span>
                                )}
                              </span>

                              {isRecipient || canConfirmOnBehalf ? (
                                <div
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: "0.5rem",
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "0.45rem",
                                    }}
                                  >
                                    <span
                                      style={{
                                        fontSize: "0.8rem",
                                        color: "#9ca3af",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      實收 NT$
                                    </span>
                                    <input
                                    type="number"
                                    min="1"
                                    max={t.amount}
                                    step="1"
                                    className="input-dark no-spinner"
                                    style={{
                                      width: "100px",
                                      textAlign: "right",
                                      padding: "0.35rem 0.55rem",
                                    }}
                                    aria-label="實際收到金額"
                                    title="實際收到金額（可部分收款）"
                                    value={
                                      partialAmounts[
                                        `${t.fromUserId}_${t.toUserId}`
                                      ] ??
                                      String(
                                        pendingSettlement
                                          ? Math.min(
                                              pendingSettlement.amount,
                                              t.amount
                                            )
                                          : t.amount
                                      )
                                    }
                                    onChange={(e) =>
                                      setPartialAmounts((prev) => ({
                                        ...prev,
                                        [`${t.fromUserId}_${t.toUserId}`]:
                                          stripLeadingZeros(e.target.value),
                                      }))
                                    }
                                    />
                                  </div>
                                  <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                                  {pendingSettlement && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      style={{
                                        whiteSpace: "nowrap",
                                        flexShrink: 0,
                                        color: "#f87171",
                                        borderColor: "rgba(248,113,113,0.4)",
                                      }}
                                      onClick={async () => {
                                        const ok = window.confirm(
                                          `確定要退回「${t.fromUserName}」的轉帳回報嗎？退回後將回到待結清狀態，對方可重新回報。`
                                        );
                                        if (!ok) return;
                                        try {
                                          const dups = settlements.filter(
                                            (st) =>
                                              st.status === "pending_recipient" &&
                                              st.fromUserId === t.fromUserId &&
                                              st.toUserId === t.toUserId
                                          );
                                          await Promise.all(
                                            dups.map((st) => deleteSettlement(st.id))
                                          );
                                          logAct(
                                            "settlement_reject",
                                            `退回 ${t.fromUserName} 的轉帳回報（未收到）`,
                                            pendingSettlement.amount
                                          );
                                          setActionMsg("已退回轉帳回報，回到待結清狀態");
                                          await openGroup(activeGroup, user, "settle");
                                          await loadGroupsAndStats(user.userId);
                                        } catch (err) {
                                          setActionMsg(err.message || "退回失敗");
                                        }
                                      }}
                                    >
                                      退回／未收到
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-success"
                                    style={{
                                      whiteSpace: "nowrap",
                                      flexShrink: 0,
                                    }}
                                    onClick={async () => {
                                      const raw =
                                        partialAmounts[
                                          `${t.fromUserId}_${t.toUserId}`
                                        ];
                                      const payAmount =
                                        raw === undefined || raw === ""
                                          ? pendingSettlement
                                            ? Math.min(
                                                pendingSettlement.amount,
                                                t.amount
                                              )
                                            : t.amount
                                          : Number(raw);
                                      if (
                                        !Number.isFinite(payAmount) ||
                                        payAmount <= 0
                                      ) {
                                        setActionMsg(
                                          "實際收到金額必須大於 0"
                                        );
                                        return;
                                      }
                                      if (payAmount > t.amount + 0.001) {
                                        setActionMsg(
                                          `實際收到金額不可超過應收 ${formatNTD(
                                            t.amount
                                          )}`
                                        );
                                        return;
                                      }
                                      const isPartial =
                                        payAmount < t.amount - 0.001;
                                      const confirmed = window.confirm(
                                        isPartial
                                          ? `確定已收到「${t.fromUserName}」的部分款項 ${formatNTD(
                                              payAmount
                                            )} 嗎？剩餘 ${formatNTD(
                                              t.amount - payAmount
                                            )} 將繼續掛待結清。`
                                          : `確定已收到「${t.fromUserName}」的 ${formatNTD(
                                              t.amount
                                            )} 並標記為已結清嗎？`
                                      );
                                      if (!confirmed) return;

                                      try {
                                        const dupPendings = settlements.filter(
                                          (st) =>
                                            st.status === "pending_recipient" &&
                                            st.fromUserId === t.fromUserId &&
                                            st.toUserId === t.toUserId &&
                                            st.id !== pendingSettlement?.id
                                        );
                                        await Promise.all(
                                          dupPendings.map((st) =>
                                            deleteSettlement(st.id)
                                          )
                                        );
                                        if (
                                          pendingSettlement?.id &&
                                          !isPartial &&
                                          Math.abs(
                                            pendingSettlement.amount - payAmount
                                          ) < 0.01
                                        ) {
                                          await confirmSettlement(
                                            pendingSettlement.id
                                          );
                                        } else {
                                          if (pendingSettlement?.id) {
                                            await deleteSettlement(
                                              pendingSettlement.id
                                            );
                                          }
                                          await recordSettlement({
                                            groupId: activeGroup.id,
                                            ...t,
                                            amount: payAmount,
                                            status: "confirmed",
                                          });
                                        }
                                        logAct(
                                          "settlement_confirm",
                                          isPartial
                                            ? `確認收到 ${t.fromUserName} 的部分款項，剩餘 ${formatNTD(
                                                t.amount - payAmount
                                              )} 待結清`
                                            : `確認收到 ${t.fromUserName} 的款項`,
                                          payAmount
                                        );
                                        setActionMsg(
                                          isPartial
                                            ? `已確認收到部分款項 ${formatNTD(
                                                payAmount
                                              )}，剩餘 ${formatNTD(
                                                t.amount - payAmount
                                              )} 繼續待結清`
                                            : pendingSettlement
                                            ? `已確認收到 ${t.fromUserName} 的還款，標記為已結清`
                                            : "已確認收款並標記為已結清"
                                        );
                                        await openGroup(
                                          activeGroup,
                                          user,
                                          "settle"
                                        );
                                        await loadGroupsAndStats(user.userId);
                                      } catch (err) {
                                        setActionMsg(
                                          err.message || "確認結清失敗"
                                        );
                                      }
                                    }}
                                  >
                                    {canConfirmOnBehalf && !isRecipient
                                      ? `代 ${t.toUserName} 確認結清`
                                      : pendingSettlement
                                      ? "確認收到款項（結清）"
                                      : "確認已收款"}
                                  </button>
                                  </div>
                                </div>
                              ) : isPayer ? (
                                pendingSettlement ? (
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "0.45rem",
                                      flexWrap: "wrap",
                                    }}
                                  >
                                    <span
                                      style={{
                                        fontSize: "0.82rem",
                                        color: "#93c5fd",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      等待 {t.toUserName} 確認
                                    </span>
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      style={{
                                        padding: "0.2rem 0.55rem",
                                        fontSize: "0.76rem",
                                        color: "#f87171",
                                        borderColor: "rgba(248,113,113,0.4)",
                                        whiteSpace: "nowrap",
                                      }}
                                      onClick={async () => {
                                        try {
                                          await deleteSettlement(
                                            pendingSettlement.id
                                          );
                                          logAct(
                                            "settlement_cancel_report",
                                            `取消「我已轉帳」回報（給 ${t.toUserName}）`,
                                            pendingSettlement.amount
                                          );
                                          setActionMsg(
                                            "已取消「我已轉帳」回報"
                                          );
                                          await openGroup(
                                            activeGroup,
                                            user,
                                            "settle"
                                          );
                                          await loadGroupsAndStats(user.userId);
                                        } catch (err) {
                                          setActionMsg(
                                            err.message || "取消回報失敗"
                                          );
                                        }
                                      }}
                                    >
                                      取消回報
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{
                                      borderColor: "rgba(59, 130, 246, 0.5)",
                                      color: "#93c5fd",
                                      whiteSpace: "nowrap",
                                      flexShrink: 0,
                                    }}
                                    onClick={async () => {
                                      try {
                                        const dup = settlements.some(
                                            (st) =>
                                              st.status === "pending_recipient" &&
                                              st.fromUserId === t.fromUserId &&
                                              st.toUserId === t.toUserId
                                          );
                                          if (dup) {
                                            setActionMsg("已回報過，等待對方確認");
                                            return;
                                          }
                                          await recordSettlement({
                                          groupId: activeGroup.id,
                                          ...t,
                                          status: "pending_recipient",
                                        });
                                        logAct(
                                          "settlement_report",
                                          `回報已轉帳給 ${t.toUserName}，待對方確認`,
                                          t.amount
                                        );
                                        setActionMsg(
                                          `已送出「我已轉帳」，需由 ${t.toUserName} 確認後才會變更為已結清`
                                        );
                                        await openGroup(
                                          activeGroup,
                                          user,
                                          "settle"
                                        );
                                      } catch (err) {
                                        setActionMsg(
                                          err.message || "送出轉帳通知失敗"
                                        );
                                      }
                                    }}
                                  >
                                    我已轉帳（待確認）
                                  </button>
                                )
                              ) : (
                                <span
                                  style={{
                                    fontSize: "0.82rem",
                                    color: "#9ca3af",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  僅收款人可確認結清
                                </span>
                              )}
                            </div>

                            <div
                              style={{
                                marginTop: "0.55rem",
                                paddingTop: "0.55rem",
                                borderTop: "1px dashed #232730",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: "0.65rem",
                                flexWrap: "wrap",
                                fontSize: "0.84rem",
                                color: "#9ca3af",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.6rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                {recipientMethods.length > 1 && (
                                  <span style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                                    {recipientMethods.map((m) => (
                                      <button
                                        key={m.id}
                                        type="button"
                                        className="btn btn-secondary"
                                        style={{
                                          padding: "0.15rem 0.55rem",
                                          fontSize: "0.75rem",
                                          borderRadius: "999px",
                                          whiteSpace: "nowrap",
                                          ...(selectedMethod?.id === m.id
                                            ? { borderColor: "rgba(34,197,139,0.7)", color: "#6ee7b7" }
                                            : {}),
                                        }}
                                        onClick={() =>
                                          setSelectedPaymentMethods((prev) => ({
                                            ...prev,
                                            [`${t.fromUserId}_${t.toUserId}`]: m.id,
                                          }))
                                        }
                                      >
                                        {m.label || "收款方式"}
                                      </button>
                                    ))}
                                  </span>
                                )}
                                <span style={{ wordBreak: "break-all" }}>
                                  {t.toUserName} 收款資訊{selectedMethod?.label ? `（${selectedMethod.label}）` : ""}：
                                  {recipientLink ? (
                                    <strong style={{ color: "#e5e7eb" }}>
                                      {recipientLink}
                                    </strong>
                                  ) : recipientQr ? (
                                    <strong style={{ color: "#6ee7b7" }}>
                                      已附上收款 QR / 照片
                                    </strong>
                                  ) : (
                                    <span>尚未設定收款資訊</span>
                                  )}
                                </span>
                              </div>

                              <div
                                style={{
                                  display: "flex",
                                  gap: "0.4rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                {recipientQr && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{
                                      padding: "0.25rem 0.6rem",
                                      fontSize: "0.78rem",
                                      borderColor: "rgba(34, 197, 139, 0.5)",
                                      color: "#6ee7b7",
                                      whiteSpace: "nowrap",
                                    }}
                                    onClick={() =>
                                      setPreviewQrData({
                                        name: t.toUserName,
                                        image: recipientQr,
                                        link: recipientLink,
                                      })
                                    }
                                  >
                                    查看收款照片
                                  </button>
                                )}
                                {(user?.provider === "google" || memberEmailMap[t.fromUserId]) && (
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    style={{
                                      padding: "0.25rem 0.6rem",
                                      fontSize: "0.78rem",
                                      whiteSpace: "nowrap",
                                      backgroundColor: "#ea4335",
                                      borderColor: "#ea4335",
                                    }}
                                    onClick={() => {
                                      const to = memberEmailMap[t.fromUserId] || "";
                                      const dueNote = activeGroup.settlementDeadline
                                        ? `（結清期限：${activeGroup.settlementDeadline}${deadlineStatus?.isOverdue ? `，已逾期 ${deadlineStatus.days} 天` : deadlineStatus?.isTomorrow ? "，明天到期" : ""}）`
                                        : "";
                                      const payNote = recipientLink ? `\n收款資訊：${recipientLink}` : "";
                                      const subject = `【分帳提醒】${activeGroup.name} 結清提醒`;
                                      const body = `${t.fromUserName} 你好，\n\n【分帳提醒】${activeGroup.name}${dueNote}\n你需轉帳給 ${t.toUserName}：${formatNTD(t.amount)}${payNote}\n\n謝謝！`;
                                      const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
                                      window.open(url, "_blank", "noopener");
                                      setActionMsg(to ? `已開啟 Gmail 催繳信給 ${t.fromUserName}，確認後按傳送即可` : "已開啟 Gmail 催繳信，對方尚未留下信箱，請手動填收件人後傳送");
                                    }}
                                  >
                                    Gmail 傳送催繳
                                  </button>
                                )}
                                {user?.provider !== "google" && (
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  style={{
                                    padding: "0.25rem 0.6rem",
                                    fontSize: "0.78rem",
                                    whiteSpace: "nowrap",
                                  }}
                                  onClick={async () => {
                                    try {
                                      const daysLeft = deadlineStatus
                                        ? deadlineStatus.isOverdue
                                          ? -deadlineStatus.days
                                          : deadlineStatus.days
                                        : 99;
                                      const result =
                                        await sendPaymentReminderViaLine({
                                          groupName: activeGroup.name,
                                          fromUserName: t.fromUserName,
                                          toUserName: t.toUserName,
                                          amountText: formatNTD(t.amount),
                                          deadline:
                                            activeGroup.settlementDeadline ||
                                            "未設定",
                                          daysLeft,
                                          paymentLink: recipientLink,
                                        });
                                      if (result.cancelled) {
                                        setActionMsg("已取消傳送催繳通知");
                                      } else if (result.sharedViaLine) {
                                        setActionMsg(
                                          `已透過 LINE 送出給 ${t.fromUserName} 的催繳通知！`
                                        );
                                      } else if (result.openedLineShare) {
                                        setActionMsg(
                                          "已開啟 LINE 分享，選對象送出即可（文字也已複製備用）"
                                        );
                                      } else {
                                        setActionMsg(
                                          "目前非 LINE 內建瀏覽器，已為你複製催繳通知文字，貼到 LINE 即可！"
                                        );
                                      }
                                    } catch (err) {
                                      setActionMsg(
                                        err.message || "發送催繳通知失敗"
                                      );
                                    }
                                  }}
                                >
                                  LINE 傳送催繳
                                </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{
                                    padding: "0.25rem 0.55rem",
                                    fontSize: "0.78rem",
                                    borderColor: "rgba(251, 191, 36, 0.45)",
                                    color: "#fbbf24",
                                    whiteSpace: "nowrap",
                                  }}
                                  onClick={() => {
                                    const dueNote =
                                      activeGroup.settlementDeadline
                                        ? `（結清期限：${activeGroup.settlementDeadline}${
                                            deadlineStatus?.isOverdue
                                              ? `，已逾期 ${deadlineStatus.days} 天`
                                              : deadlineStatus?.isTomorrow
                                              ? "，明天到期"
                                              : ""
                                          }）`
                                        : "";
                                    const payNote = recipientLink
                                      ? `\n收款資訊：${recipientLink}`
                                      : "";
                                    const remindText = `【分帳提醒】${activeGroup.name}${dueNote}\n${t.fromUserName} 需轉帳給 ${t.toUserName}：${formatNTD(t.amount)}${payNote}`;
                                    handleCopyText(
                                      remindText,
                                      "已複製完整催款提醒，可直接貼到 LINE 群組！"
                                    );
                                  }}
                                >
                                  複製催款訊息
                                </button>
                                {recipientLink && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      style={{
                                        padding: "0.25rem 0.55rem",
                                        fontSize: "0.78rem",
                                        whiteSpace: "nowrap",
                                      }}
                                      onClick={() =>
                                        handleCopyText(
                                          recipientLink,
                                          `已複製 ${t.toUserName} 的收款資訊！`
                                        )
                                      }
                                    >
                                      複製收款資訊
                                    </button>
                                    {isUrl && (
                                      <a
                                        href={recipientLink}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="btn btn-secondary"
                                        style={{
                                          padding: "0.25rem 0.55rem",
                                          fontSize: "0.78rem",
                                          textDecoration: "none",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        開啟連結
                                      </a>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="card-surface">
                  <h3 style={{ marginTop: 0 }}>每人淨額</h3>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.6rem",
                    }}
                  >
                    {balances.map((b) => (
                      <div
                        key={b.id || b.userId}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          padding: "0.55rem 0",
                          borderBottom: "1px solid #232730",
                        }}
                      >
                        <span>{b.displayName}</span>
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
                            ? `+${formatNTD(b.net)}`
                            : b.net < 0
                            ? `-${formatNTD(Math.abs(b.net))}`
                            : "NT$ 0"}
                        </strong>
                      </div>
                    ))}
                  </div>

                  {settlements.some((st) => st.status === "confirmed") && (
                    <div
                      style={{
                        marginTop: "1.25rem",
                        paddingTop: "1rem",
                        borderTop: "1px solid #232730",
                      }}
                    >
                      <h3 style={{ marginTop: 0, marginBottom: "0.65rem" }}>
                        已結清紀錄
                      </h3>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.55rem",
                        }}
                      >
                        {settlements
                          .filter((st) => st.status === "confirmed")
                          .map((st) => {
                            const canUndo =
                              user?.userId &&
                              (user.userId === st.toUserId ||
                                user.userId === st.fromUserId);
                            return (
                              <div
                                key={st.id}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  gap: "0.5rem",
                                  padding: "0.55rem 0.7rem",
                                  borderRadius: "8px",
                                  backgroundColor: "#0f1115",
                                  border: "1px solid #232730",
                                  fontSize: "0.86rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                <span>
                                  <strong>{st.fromUserName}</strong> →{" "}
                                  <strong>{st.toUserName}</strong>{" "}
                                  <strong style={{ color: "#22c58b" }}>
                                    {formatNTD(st.amount)}
                                  </strong>
                                </span>
                                {canUndo && (
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{
                                      padding: "0.2rem 0.55rem",
                                      fontSize: "0.76rem",
                                      color: "#f87171",
                                      borderColor: "rgba(248,113,113,0.4)",
                                      whiteSpace: "nowrap",
                                    }}
                                    onClick={async () => {
                                      const ok = window.confirm(
                                        `確定要復原「${st.fromUserName} → ${st.toUserName}（${formatNTD(
                                          st.amount
                                        )}）」的結清紀錄嗎？復原後將重新計算雙方餘額。`
                                      );
                                      if (!ok) return;
                                      try {
                                        await deleteSettlement(st.id);
                                        logAct(
                                          "settlement_undo",
                                          `復原結清紀錄（${st.fromUserName} → ${st.toUserName}）`,
                                          st.amount
                                        );
                                        setActionMsg("已復原該筆結清紀錄");
                                        await openGroup(
                                          activeGroup,
                                          user,
                                          "settle"
                                        );
                                        await loadGroupsAndStats(user.userId);
                                      } catch (err) {
                                        setActionMsg(
                                          err.message || "復原結清失敗"
                                        );
                                      }
                                    }}
                                  >
                                    復原結清
                                  </button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {groupSubTab === "activity" && (
              <div className="card-surface">
                <h3 style={{ marginTop: 0 }}>活動紀錄</h3>
                {activities.length === 0 ? (
                  <p style={{ color: "#9ca3af", margin: 0 }}>
                    尚無活動紀錄。新增帳目、確認收款等操作會記錄在這裡。
                  </p>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.55rem",
                    }}
                  >
                    {activities.slice(0, activityLimit).map((act) => (
                      <div
                        key={act.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.6rem",
                          flexWrap: "wrap",
                          padding: "0.55rem 0.7rem",
                          borderRadius: "8px",
                          backgroundColor: "#0f1115",
                          border: "1px solid #232730",
                          fontSize: "0.88rem",
                        }}
                      >
                        <span>
                          <strong>{act.actorName || "成員"}</strong>{" "}
                          {act.message}
                          {act.amount !== undefined &&
                            act.amount !== null && (
                              <strong
                                style={{
                                  color: "#fbbf24",
                                  marginLeft: "0.4rem",
                                }}
                              >
                                {formatNTD(act.amount)}
                              </strong>
                            )}
                        </span>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            color: "#9ca3af",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {formatExpenseDateTime(act.createdAt)}
                        </span>
                      </div>
                    ))}
                    {activities.length > activityLimit && (
                      <button type="button" className="btn btn-secondary"
                        onClick={() => setActivityLimit((n) => n + 50)}>
                        載入更多紀錄（已顯示 {activityLimit} / {activities.length}）
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {groupSubTab === "invite" && (
              <div className="two-col-grid">
                <div className="card-surface">
                  <h3 style={{ marginTop: 0 }}>邀請朋友加入</h3>
                  <p style={{ color: "#9ca3af", fontSize: "0.88rem" }}>
                    邀請碼：<strong>{activeGroup.inviteCode}</strong>
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: "100%", marginTop: "0.5rem" }}
                    onClick={async () => {
                      try {
                        const result = await shareGroupInvite({
                          groupName: activeGroup.name,
                          inviteCode: activeGroup.inviteCode,
                        });
                        if (result.cancelled) {
                          setActionMsg("已取消分享");
                        } else if (result.sharedViaLine) {
                          setActionMsg("已透過 LINE 送出群組邀請！");
                        } else if (result.openedLineShare) {
                          setActionMsg("已開啟 LINE 分享，選好友或群組送出即可（文字也已複製備用）");
                        } else {
                          setActionMsg(
                            `已複製邀請連結與邀請碼（${activeGroup.inviteCode}）！`
                          );
                        }
                      } catch (err) {
                        setActionMsg(err.message || "分享邀請失敗");
                      }
                    }}
                  >
                    LINE 分享邀請（選好友／群組）
                  </button>

                  <GroupInviteQrCode
                    group={activeGroup}
                    onInviteSuccess={(result) => {
                      if (result?.sharedViaLine) {
                        setActionMsg("已透過 LINE 分享群組邀請卡片！");
                      }
                    }}
                  />
                  <div style={{ marginTop: "1rem", borderTop: "1px solid #232730", paddingTop: "0.9rem" }}>
                    <div style={{ fontWeight: 700, marginBottom: "0.4rem" }}>用 Email 邀請</div>
                    <p style={{ color: "#9ca3af", fontSize: "0.82rem", marginTop: 0 }}>
                      對方需已用該 email 登入過；邀請送到站內，對方接受才加入，7 天內有效。
                    </p>
                    <form onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const r = await createInvite({ groupId: activeGroup.id, email: inviteEmailInput.trim(), inviterName: user.displayName });
                        setInviteEmailInput("");
                        setActionMsg(`已邀請 ${r.inviteeName || "對方"}，等待對方在站內接受`);
                      } catch (err) { setActionMsg(err.message || "邀請失敗"); }
                    }} style={{ display: "flex", gap: "0.5rem" }}>
                      <input type="email" className="input-dark" placeholder="對方 email" value={inviteEmailInput} onChange={(e) => setInviteEmailInput(e.target.value)} required />
                      <button type="submit" className="btn btn-secondary" style={{ whiteSpace: "nowrap" }}>邀請</button>
                    </form>
                    <div style={{ fontWeight: 700, margin: "1rem 0 0.4rem" }}>用個人邀請碼邀請</div>
                    <p style={{ color: "#9ca3af", fontSize: "0.82rem", marginTop: 0 }}>
                      LINE 登入者沒有 email 也能用，請對方提供他的個人邀請碼。
                    </p>
                    <form onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const r = await createInvite({ groupId: activeGroup.id, personalCode: invitePersonalCodeInput.trim(), inviterName: user.displayName });
                        setInvitePersonalCodeInput("");
                        setActionMsg(`已邀請 ${r.inviteeName || "對方"}，等待對方在站內接受`);
                      } catch (err) { setActionMsg(err.message || "邀請失敗"); }
                    }} style={{ display: "flex", gap: "0.5rem" }}>
                      <input type="text" className="input-dark" placeholder="對方個人邀請碼" style={{ textTransform: "uppercase" }} value={invitePersonalCodeInput} onChange={(e) => setInvitePersonalCodeInput(e.target.value)} required />
                      <button type="submit" className="btn btn-secondary" style={{ whiteSpace: "nowrap" }}>邀請</button>
                    </form>
                    {myPersonalCode && (
                      <p style={{ color: "#9ca3af", fontSize: "0.85rem", marginBottom: 0 }}>
                        我的個人邀請碼：<strong style={{ color: "#fdba74", letterSpacing: "0.08em" }}>{myPersonalCode}</strong>
                        <button type="button" className="btn btn-secondary" style={{ marginLeft: "0.5rem", padding: "0.15rem 0.55rem", fontSize: "0.76rem" }}
                          onClick={async () => { await navigator.clipboard.writeText(myPersonalCode).catch(() => {}); setActionMsg("已複製個人邀請碼"); }}>
                          複製
                        </button>
                      </p>
                    )}
                  </div>
                </div>

                <div className="card-surface">
                  <h3 style={{ marginTop: 0 }}>成員（{members.length}）</h3>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setGuestError("");
                      const trimmed = guestNameInput.trim();
                      if (!trimmed) {
                        setGuestError("請輸入同行友人姓名");
                        return;
                      }
                      const dup = members.some(
                        (m) =>
                          (m.displayName || "").trim().toLowerCase() ===
                          trimmed.toLowerCase()
                      );
                      if (dup) {
                        setGuestError(
                          `群組中已有名為「${trimmed}」的成員，請加註區別`
                        );
                        return;
                      }
                      try {
                        await addGuestMemberToGroup({
                          groupId: activeGroup.id,
                          guestName: trimmed,
                        });
                        setGuestNameInput("");
                        setActionMsg(`已新增手動成員「${trimmed}」`);
                        await openGroup(activeGroup, user, "invite");
                        await loadGroupsAndStats(user.userId);
                      } catch (err) {
                        setGuestError(err.message || "新增友人失敗");
                      }
                    }}
                    style={{
                      display: "flex",
                      gap: "0.5rem",
                      marginBottom: guestError ? "0.35rem" : "0.85rem",
                    }}
                  >
                    <input
                      type="text"
                      className="input-dark"
                      placeholder="新增同行友人姓名"
                      value={guestNameInput}
                      onChange={(e) => {
                        setGuestNameInput(e.target.value);
                        setGuestError("");
                      }}
                    />
                    <button
                      type="submit"
                      className="btn btn-secondary"
                      disabled={!guestNameInput.trim()}
                      style={{
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                        opacity: !guestNameInput.trim() ? 0.55 : 1,
                      }}
                    >
                      ＋ 加入
                    </button>
                  </form>
                  {guestError && (
                    <div
                      style={{
                        color: "#fca5a5",
                        fontSize: "0.82rem",
                        marginBottom: "0.75rem",
                      }}
                    >
                      {guestError}
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                    }}
                  >
                    {members.map((m) => {
                      const isGuestMember =
                        m.isGuest || String(m.userId || "").startsWith("guest_");
                      return (
                        <div
                          key={m.id || m.userId}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "0.45rem 0",
                            borderBottom: "1px solid #232730",
                          }}
                        >
                          <span>{m.displayName}</span>
                          <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            <span
                              style={{
                                color: isGuestMember ? "#fbbf24" : "#22c58b",
                                fontSize: "0.82rem",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {isGuestMember ? "手動成員" : "已加入"}
                            </span>
                            {isGuestMember &&
                              activeGroup?.createdBy === user?.userId && (
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  style={{
                                    padding: "0.15rem 0.55rem",
                                    fontSize: "0.76rem",
                                    color: "#f87171",
                                    borderColor: "rgba(248,113,113,0.4)",
                                    whiteSpace: "nowrap",
                                  }}
                                  onClick={async () => {
                                    const bal = balances.find(
                                      (b) => b.userId === m.userId
                                    );
                                    if (bal && Math.abs(bal.net) > 0.01) {
                                      setActionMsg(
                                        `「${m.displayName}」尚有未結清餘額 ${formatNTD(Math.abs(bal.net))}，結清後才能移除`
                                      );
                                      return;
                                    }
                                    const ok = window.confirm(
                                      `確定要移除手動成員「${m.displayName}」嗎？歷史帳目會保留顯示。`
                                    );
                                    if (!ok) return;
                                    try {
                                      await removeGuestMember({
                                        groupId: activeGroup.id,
                                        guestUserId: m.userId,
                                      });
                                      logAct(
                                        "member_remove_guest",
                                        `移除手動成員「${m.displayName}」`
                                      );
                                      setActionMsg(`已移除手動成員「${m.displayName}」`);
                                      await openGroup(activeGroup, user, "invite");
                                    } catch (err) {
                                      setActionMsg(err.message || "移除失敗");
                                    }
                                  }}
                                >
                                  移除
                                </button>
                              )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {groupSubTab === "settings" && (
              <div className="card-surface">
                <h3 style={{ marginTop: 0 }}>群組資訊</h3>
                <p style={{ color: "#9ca3af", marginBottom: "0.4rem" }}>
                  群組名稱：{activeGroup.name}
                </p>
                <p style={{ color: "#9ca3af", marginBottom: "0.4rem" }}>
                  邀請碼：{activeGroup.inviteCode}
                </p>
                <p style={{ color: "#9ca3af", marginBottom: "1.25rem" }}>
                  備註說明：{activeGroup.description || "無"}
                </p>

                <div
                  style={{
                    paddingTop: "1rem",
                    marginBottom: "1.25rem",
                    borderTop: "1px solid #232730",
                  }}
                >
                  <div style={{ fontWeight: 700, marginBottom: "0.35rem" }}>
                    結清截止日期（防賴帳提醒）
                  </div>
                  <div
                    style={{
                      fontSize: "0.84rem",
                      color: "#9ca3af",
                      marginBottom: "0.65rem",
                    }}
                  >
                    設定後，結清日前一天（或逾期未還款）會在總覽與結算頁顯示提醒標記。
                    {deadlineStatus
                      ? ` 目前狀態：${deadlineStatus.label}`
                      : ""}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: "0.5rem",
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <input
                      type="date"
                      className="input-dark"
                      style={{ maxWidth: "200px" }}
                      value={deadlineInput}
                      onChange={(e) => setDeadlineInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={savingDeadline}
                      onClick={() =>
                        handleSaveDeadline(
                          deadlineInput,
                          deadlineInput
                            ? `已設定結清期限為 ${deadlineInput}`
                            : "已清除結清期限"
                        )
                      }
                    >
                      {savingDeadline ? "儲存中..." : "儲存期限"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={savingDeadline}
                      onClick={() => {
                        const nextDate = addDaysToDateStr(
                          deadlineInput || activeGroup.settlementDeadline,
                          3
                        );
                        handleSaveDeadline(
                          nextDate,
                          `已將結清期限順延 3 天至 ${nextDate}`
                        );
                      }}
                    >
                      ＋3 天
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={savingDeadline}
                      onClick={() => {
                        const nextDate = addDaysToDateStr(
                          deadlineInput || activeGroup.settlementDeadline,
                          7
                        );
                        handleSaveDeadline(
                          nextDate,
                          `已將結清期限順延 7 天至 ${nextDate}`
                        );
                      }}
                    >
                      ＋7 天
                    </button>
                    {deadlineInput && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={savingDeadline}
                        onClick={() =>
                          handleSaveDeadline("", "已清除結清期限")
                        }
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    paddingTop: "1rem",
                    marginBottom: "1.25rem",
                    borderTop: "1px solid #232730",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.75rem",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>封存群組</div>
                    <div style={{ fontSize: "0.84rem", color: "#9ca3af" }}>
                      封存後不計入主畫面與跨群組統計，資料完整保留，可在主畫面下方還原
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={archivingGroup}
                    style={{ whiteSpace: "nowrap" }}
                    onClick={handleArchiveGroup}
                  >
                    {archivingGroup ? "封存中..." : "封存群組"}
                  </button>
                </div>

                <div
                  style={{
                    paddingTop: "1rem",
                    borderTop: "1px solid #232730",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.75rem",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, color: "#f87171" }}>
                      退出群組
                    </div>
                    <div style={{ fontSize: "0.84rem", color: "#9ca3af" }}>
                      {hasUnsettledBalance
                        ? `尚有未結清款項（${
                            myGroupBalance > 0
                              ? `待收回 ${formatNTD(myGroupBalance)}`
                              : `待支付 ${formatNTD(Math.abs(myGroupBalance))}`
                          }），結清後才能退出`
                        : "退出後將不再出現在你的群組列表中"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={leavingGroup || hasUnsettledBalance}
                    style={{
                      borderColor: "rgba(248,113,113,0.45)",
                      color: "#f87171",
                      opacity: hasUnsettledBalance ? 0.5 : 1,
                      cursor: hasUnsettledBalance ? "not-allowed" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                    onClick={handleLeaveGroup}
                  >
                    {leavingGroup
                      ? "退出中..."
                      : hasUnsettledBalance
                      ? "帳目未結清無法退出"
                      : "退出群組"}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {modalMode && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setModalMode(null);
            setModalError("");
          }}
        >
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            {modalMode === "create" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setModalError("");
                  if (!groupName.trim()) {
                    setModalError("請輸入群組名稱");
                    return;
                  }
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
                    await openGroup(created, user, "overview");
                  } catch (err) {
                    setModalError(err.message || "建立群組失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>建立新群組</h3>
                {modalError && (
                  <div
                    style={{
                      marginBottom: "0.65rem",
                      color: "#fca5a5",
                      fontSize: "0.84rem",
                    }}
                  >
                    {modalError}
                  </div>
                )}
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "0.65rem" }}
                  placeholder="群組名稱（例如：沖繩四天三夜）"
                  value={groupName}
                  onChange={(e) => {
                    setGroupName(e.target.value);
                    setModalError("");
                  }}
                  required
                  autoFocus
                />
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "1rem" }}
                  placeholder="日期或備註（例如：12/18 - 12/21・4人）"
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
                    onClick={() => {
                      setModalMode(null);
                      setModalError("");
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!groupName.trim()}
                    style={{ opacity: !groupName.trim() ? 0.55 : 1 }}
                  >
                    建立
                  </button>
                </div>
              </form>
            )}

            {modalMode === "join" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setModalError("");
                  if (!inviteCodeInput.trim()) {
                    setModalError("請輸入 6 碼邀請碼");
                    return;
                  }
                  try {
                    const joined = await joinGroupByInviteCode({
                      inviteCode: inviteCodeInput.trim(),
                      user,
                    });
                    setInviteCodeInput("");
                    setModalMode(null);
                    setActionMsg(`已加入「${joined.name}」`);
                    await loadGroupsAndStats(user.userId);
                    await openGroup(joined, user, "overview");
                  } catch (err) {
                    setModalError(err.message || "加入群組失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>加入現有群組</h3>
                {modalError && (
                  <div
                    style={{
                      marginBottom: "0.65rem",
                      color: "#fca5a5",
                      fontSize: "0.84rem",
                    }}
                  >
                    {modalError}
                  </div>
                )}
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "1rem", textTransform: "uppercase" }}
                  placeholder="輸入 6 碼邀請碼"
                  value={inviteCodeInput}
                  onChange={(e) => {
                    setInviteCodeInput(e.target.value);
                    setModalError("");
                  }}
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
                    onClick={() => {
                      setModalMode(null);
                      setModalError("");
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!inviteCodeInput.trim()}
                    style={{ opacity: !inviteCodeInput.trim() ? 0.55 : 1 }}
                  >
                    加入
                  </button>
                </div>
              </form>
            )}

            {modalMode === "payment" && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const methods = paymentMethodsInput
                    .slice(0, 5)
                    .map((m) => ({
                      ...m,
                      label: m.label.trim(),
                      account: m.account.trim(),
                    }))
                    .filter((m) => m.label || m.account || m.qrImage);
                  const totalSize = methods.reduce(
                    (sum, m) => sum + (m.qrImage?.length || 0),
                    0
                  );
                  if (totalSize > 850000) {
                    setActionMsg("收款照片總大小過大，請減少照片數量或換小一點的圖");
                    return;
                  }
                  const first = methods[0] || { account: "", qrImage: "" };
                  try {
                    const newDisplayName = displayNameInput.trim();
                    if (newDisplayName && newDisplayName !== user.displayName) {
                      await updateDisplayName({
                        userId: user.userId,
                        displayName: newDisplayName,
                      });
                    }
                    await updateUserPaymentLink(
                      user.userId,
                      first.account,
                      first.qrImage,
                      methods
                    );
                    const updatedUser = {
                      ...user,
                      displayName: newDisplayName || user.displayName,
                      paymentLink: first.account,
                      paymentQrImage: first.qrImage,
                      paymentMethods: methods,
                    };
                    setUser(updatedUser);
                    setPaymentMap((prev) => ({
                      ...prev,
                      [user.userId]: first.account,
                    }));
                    setPaymentImageMap((prev) => ({
                      ...prev,
                      [user.userId]: first.qrImage,
                    }));
                    setPaymentMethodsMap((prev) => ({
                      ...prev,
                      [user.userId]: methods,
                    }));
                    setModalMode(null);
                    setActionMsg("已更新個人設定！");
                  } catch (err) {
                    setActionMsg(err.message || "更新收款資訊失敗");
                  }
                }}
              >
                <h3 style={{ marginTop: 0 }}>個人設定</h3>
                <label style={{ display: "block", fontSize: "0.85rem", fontWeight: 700, marginBottom: "0.35rem" }}>
                  顯示名稱
                </label>
                <input
                  type="text"
                  className="input-dark"
                  style={{ marginBottom: "0.35rem", width: "100%" }}
                  placeholder="群組裡顯示的名字"
                  maxLength={30}
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                />
                <p style={{ fontSize: "0.8rem", color: "#9ca3af", marginTop: 0 }}>
                  儲存後會同步到你所有群組的成員名稱，之後登入不會被 LINE／Google 名稱蓋掉。
                </p>
                <p style={{ fontSize: "0.82rem", color: "#9ca3af" }}>
                  收款方式可存多個轉帳方式（最多 5 筆），結算頁會讓對方切換查看。
                </p>
                <select
                  className="input-dark"
                  style={{ marginBottom: "0.75rem", width: "100%" }}
                  value={Math.min(activePaymentMethodIdx, Math.max(paymentMethodsInput.length - 1, 0))}
                  onChange={(e) => setActivePaymentMethodIdx(Number(e.target.value))}
                >
                  {paymentMethodsInput.map((m, idx) => (
                    <option key={m.id} value={idx}>
                      {m.label || `方式 ${idx + 1}`}
                    </option>
                  ))}
                </select>
                {paymentMethodsInput.map((m, idx) =>
                  idx !== Math.min(activePaymentMethodIdx, Math.max(paymentMethodsInput.length - 1, 0)) ? null : (
                  <div
                    key={m.id}
                    style={{
                      padding: "0.75rem",
                      borderRadius: "10px",
                      backgroundColor: "#0f1115",
                      border: "1px solid #232730",
                      marginBottom: "0.75rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                      <strong style={{ fontSize: "0.88rem" }}>方式 {idx + 1}</strong>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "0.15rem 0.55rem", fontSize: "0.76rem", color: "#f87171", borderColor: "rgba(248,113,113,0.4)" }}
                        onClick={() =>
                          setPaymentMethodsInput((prev) => prev.filter((x) => x.id !== m.id))
                        }
                      >
                        刪除
                      </button>
                    </div>
                    <input
                      type="text"
                      className="input-dark"
                      style={{ marginBottom: "0.5rem" }}
                      placeholder="名稱／類型（例如：中國信託、LINE Pay、街口支付）"
                      value={m.label}
                      onChange={(e) =>
                        setPaymentMethodsInput((prev) =>
                          prev.map((x) => (x.id === m.id ? { ...x, label: e.target.value } : x))
                        )
                      }
                    />
                    <select
                      className="input-dark"
                      style={{ marginBottom: "0.5rem" }}
                      value={(m.account.match(/^(\d{3})-/) || [])[1] || ""}
                      onChange={(e) => {
                        const code = e.target.value;
                        setPaymentMethodsInput((prev) =>
                          prev.map((x) => {
                            if (x.id !== m.id) return x;
                            const rest = x.account.replace(/^\d{3}-/, "");
                            return { ...x, account: code ? `${code}-${rest}` : rest };
                          })
                        );
                      }}
                    >
                      <option value="">選擇銀行（自動帶入代碼）</option>
                      {BANK_CODES.map(([code, name]) => (
                        <option key={code} value={code}>{code} {name}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      className="input-dark"
                      style={{ marginBottom: "0.5rem" }}
                      placeholder="帳號或連結（例如：822-123456789012）"
                      value={m.account}
                      onChange={(e) =>
                        setPaymentMethodsInput((prev) =>
                          prev.map((x) => (x.id === m.id ? { ...x, account: e.target.value } : x))
                        )
                      }
                    />
                    {m.qrImage ? (
                      <div style={{ textAlign: "center" }}>
                        <img
                          src={m.qrImage}
                          alt="收款 QR 預覽"
                          style={{ maxWidth: "160px", maxHeight: "160px", borderRadius: "10px", backgroundColor: "#fff", padding: "4px", marginBottom: "0.5rem" }}
                        />
                        <div style={{ display: "flex", justifyContent: "center", gap: "0.5rem" }}>
                          <label className="btn btn-secondary" style={{ cursor: "pointer", fontSize: "0.82rem", padding: "0.3rem 0.65rem" }}>
                            更換照片
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: "none" }}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                setProcessingQr(true);
                                try {
                                  const compressed = await compressImageToDataUrl(file, 600, 0.7);
                                  setPaymentMethodsInput((prev) =>
                                    prev.map((x) => (x.id === m.id ? { ...x, qrImage: compressed } : x))
                                  );
                                } catch (err) {
                                  setActionMsg(err.message || "圖片處理失敗");
                                } finally {
                                  setProcessingQr(false);
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ fontSize: "0.82rem", padding: "0.3rem 0.65rem", color: "#f87171", borderColor: "rgba(248,113,113,0.4)" }}
                            onClick={() =>
                              setPaymentMethodsInput((prev) =>
                                prev.map((x) => (x.id === m.id ? { ...x, qrImage: "" } : x))
                              )
                            }
                          >
                            移除照片
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", cursor: "pointer", color: "#9ca3af", fontSize: "0.84rem" }}>
                        <span>📷</span>
                        <span>{processingQr ? "正在壓縮處理照片..." : "加入 QR Code 照片（選填）"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            setProcessingQr(true);
                            try {
                              const compressed = await compressImageToDataUrl(file, 600, 0.7);
                              setPaymentMethodsInput((prev) =>
                                prev.map((x) => (x.id === m.id ? { ...x, qrImage: compressed } : x))
                              );
                            } catch (err) {
                              setActionMsg(err.message || "圖片處理失敗");
                            } finally {
                              setProcessingQr(false);
                            }
                          }}
                        />
                      </label>
                    )}
                  </div>
                  )
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: "100%", marginBottom: "1rem", borderStyle: "dashed" }}
                  disabled={paymentMethodsInput.length >= 5}
                  onClick={() => {
                    setActivePaymentMethodIdx(paymentMethodsInput.length);
                    setPaymentMethodsInput((prev) => [
                      ...prev,
                      { id: `pm_${Date.now()}`, label: "", account: "", qrImage: "" },
                    ]);
                  }}
                >
                  ＋ 新增其他轉帳方式（{paymentMethodsInput.length}/5）
                </button>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setModalMode(null)}>
                    取消
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={processingQr}>
                    儲存
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {previewQrData && (
        <div
          className="modal-backdrop"
          onClick={() => setPreviewQrData(null)}
        >
          <div
            className="modal-box"
            style={{ textAlign: "center", maxWidth: "360px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>{previewQrData.title || `${previewQrData.name} 的收款照片`}</h3>
            <img
              src={previewQrData.image}
              alt={`${previewQrData.name} 收款照片`}
              style={{
                width: "100%",
                maxWidth: "280px",
                borderRadius: "12px",
                backgroundColor: "#fff",
                padding: "6px",
                marginBottom: "0.75rem",
              }}
            />
            {previewQrData.link && (
              <p
                style={{
                  fontSize: "0.86rem",
                  color: "#e5e7eb",
                  wordBreak: "break-all",
                  marginBottom: "0.85rem",
                }}
              >
                {previewQrData.link}
              </p>
            )}
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                gap: "0.5rem",
              }}
            >
              {previewQrData.link && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    handleCopyText(
                      previewQrData.link,
                      `已複製 ${previewQrData.name} 的收款資訊！`
                    )
                  }
                >
                  複製帳號/連結
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPreviewQrData(null)}
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
