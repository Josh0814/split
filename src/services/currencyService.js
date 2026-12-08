export const SUPPORTED_CURRENCIES = [
  { code: "TWD", name: "新台幣 (TWD)", symbol: "NT$", defaultRate: 1 },
  { code: "JPY", name: "日圓 (JPY)", symbol: "¥", defaultRate: 0.215 },
  { code: "USD", name: "美金 (USD)", symbol: "$", defaultRate: 32.5 },
  { code: "KRW", name: "韓元 (KRW)", symbol: "₩", defaultRate: 0.0235 },
  { code: "EUR", name: "歐元 (EUR)", symbol: "€", defaultRate: 35.2 },
  { code: "THB", name: "泰銖 (THB)", symbol: "฿", defaultRate: 0.95 },
  { code: "HKD", name: "港幣 (HKD)", symbol: "HK$", defaultRate: 4.18 },
  { code: "CNY", name: "人民幣 (CNY)", symbol: "¥", defaultRate: 4.48 },
];

const CACHE_KEY = "split_helper_twd_rates_v1";
const CACHE_TTL_MS = 60 * 60 * 1000; // 快取 1 小時

/**
 * 取得各外幣兌換成 1 單位外幣 = 多少 TWD 的匯率表
 * 例如 rates.JPY = 0.2145 代表 1 日圓 = 0.2145 台幣
 */
export async function fetchRatesToTwd() {
  const fallbackRates = Object.fromEntries(
    SUPPORTED_CURRENCIES.map((c) => [c.code, c.defaultRate])
  );

  try {
    const cachedRaw = sessionStorage.getItem(CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached?.timestamp && Date.now() - cached.timestamp < CACHE_TTL_MS && cached.rates) {
        return { rates: { ...fallbackRates, ...cached.rates }, isLive: true, updatedAt: cached.updatedAt || "" };
      }
    }
  } catch {
    // 忽略快取讀取錯誤
  }

  try {
    const res = await fetch("https://open.er-api.com/v6/latest/TWD");
    if (!res.ok) throw new Error("匯率服務暫時無法連線");
    const data = await res.json();

    if (data?.result === "success" && data?.rates) {
      const toTwdMap = { TWD: 1 };
      for (const cur of SUPPORTED_CURRENCIES) {
        if (cur.code === "TWD") continue;
        const twdToForeign = Number(data.rates[cur.code]);
        if (Number.isFinite(twdToForeign) && twdToForeign > 0) {
          // 1 TWD = X 外幣 => 1 外幣 = (1 / X) TWD
          toTwdMap[cur.code] = Number((1 / twdToForeign).toFixed(6));
        } else {
          toTwdMap[cur.code] = cur.defaultRate;
        }
      }

      const updatedAt = new Date().toLocaleTimeString("zh-TW", {
        hour: "2-digit",
        minute: "2-digit",
      });

      try {
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({ timestamp: Date.now(), rates: toTwdMap, updatedAt })
        );
      } catch {
        // 忽略寫入快取錯誤
      }

      return { rates: toTwdMap, isLive: true, updatedAt };
    }
  } catch {
    // 連線失敗時退回預設匯率
  }

  return { rates: fallbackRates, isLive: false, updatedAt: "" };
}

export function formatForeignAmount(code, amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${code} 0`;
  const isZeroDecimal = code === "JPY" || code === "KRW" || code === "TWD";
  return `${code} ${n.toLocaleString("zh-TW", {
    maximumFractionDigits: isZeroDecimal ? 0 : 2,
  })}`;
}
