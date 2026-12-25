// 發票記帳：電子發票 QR 解析（零用量）＋本地 OCR（Tesseract.js，照片不離開裝置）

// 台灣電子發票左側 QR：發票號碼10 + 日期7(民國YYYMMDD) + 隨機碼4 +
// 銷售額16進位8 + 總計16進位8 + 買方統編8 + 賣方統編8 + 加密24，之後 :**:品名:數量:單價...
export function parseInvoiceItems(text) {
  if (!text) return [];
  let rest = String(text);
  const idx = rest.indexOf(":**");
  if (idx >= 0) rest = rest.slice(idx + 3).replace(/^:/, "");
  else if (rest.startsWith("**")) rest = rest.slice(2).replace(/^:/, "");
  else return [];
  let fields = rest.split(":");
  // 左側 QR 實際格式：:**********:3:3:1:品名:數量:單價…（星號與數字表頭要跳過）
  while (
    fields.length &&
    (/^\*+$/.test(fields[0].trim()) || /^\d+$/.test(fields[0].trim()))
  ) {
    fields = fields.slice(1);
  }
  const items = [];
  for (let i = 0; i + 2 < fields.length + 1 && i < fields.length; i += 3) {
    const name = (fields[i] || "").trim();
    if (!name) break;
    // 加密明細（base64 長串）不是品名，跳過
    if (/^[A-Za-z0-9+/=]{24,}$/.test(name)) break;
    items.push({
      name,
      qty: Number(fields[i + 1]) || 1,
      price: Number(fields[i + 2]) || 0,
    });
  }
  return items;
}

export function parseTaiwanInvoiceQr(text) {
  if (!text) return null;
  const m = String(text).match(
    /^([A-Z]{2}\d{8})(\d{3})(\d{2})(\d{2})\d{4}[0-9A-Fa-f]{8}([0-9A-Fa-f]{8})/
  );
  if (!m) return null;
  const total = parseInt(m[5], 16);
  const rocYear = Number(m[2]);
  const date = `${rocYear + 1911}-${m[3]}-${m[4]}`;
  return { invoiceNo: m[1], date, total, items: parseInvoiceItems(text) };
}

// 合併左右 QR：左邊給號碼/日期/總額，右邊（** 開頭）給品項明細
export function mergeInvoiceQrTexts(texts) {
  let left = null;
  let items = [];
  for (const t of texts || []) {
    const parsed = parseTaiwanInvoiceQr(t);
    if (parsed && !left) left = parsed;
    for (const it of parseInvoiceItems(t)) {
      const key = `${it.name}:${it.qty}:${it.price}`;
      if (!items.some((x) => `${x.name}:${x.qty}:${x.price}` === key)) {
        items.push(it);
      }
    }
  }
  if (!left) return null;
  return { ...left, items: items.length ? items : left.items };
}

export async function decodeQrFromImageFile(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const maxSide = 2000;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const rawValues = [];
  if ("BarcodeDetector" in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      const codes = await detector.detect(canvas);
      for (const c of codes) rawValues.push(c.rawValue);
    } catch {}
  }
  if (rawValues.length < 2) {
    // jsQR 一次只解一個：解到後把該區塗白再解下一個，最多 4 個
    const { default: jsQR } = await import("jsqr");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height);
      if (!code) break;
      if (!rawValues.includes(code.data)) rawValues.push(code.data);
      const loc = code.location;
      const xs = [loc.topLeftCorner.x, loc.topRightCorner.x, loc.bottomLeftCorner.x, loc.bottomRightCorner.x];
      const ys = [loc.topLeftCorner.y, loc.topRightCorner.y, loc.bottomLeftCorner.y, loc.bottomRightCorner.y];
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.min(...xs) - 4, Math.min(...ys) - 4, Math.max(...xs) - Math.min(...xs) + 8, Math.max(...ys) - Math.min(...ys) + 8);
    }
  }
  return mergeInvoiceQrTexts(rawValues);
}

export async function scanInvoiceWithCamera(
  videoEl,
  { timeoutMs = 45000, onLeftFound, signal } = {}
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment" },
  });
  videoEl.srcObject = stream;
  await videoEl.play();
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let detector = null;
  if ("BarcodeDetector" in window) {
    try {
      detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    } catch {}
  }
  const { default: jsQR } = detector ? { default: null } : await import("jsqr");
  const start = Date.now();
  const collected = [];
  let leftNotified = false;
  try {
    while (Date.now() - start < timeoutMs) {
      if (signal?.aborted) break;
      if (videoEl.videoWidth > 0) {
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        ctx.drawImage(videoEl, 0, 0);
        let rawValues = [];
        if (detector) {
          const codes = await detector.detect(canvas).catch(() => []);
          rawValues = codes.map((c) => c.rawValue);
        } else {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(img.data, img.width, img.height);
          if (code) rawValues = [code.data];
        }
        for (const raw of rawValues) {
          if (raw && !collected.includes(raw)) collected.push(raw);
        }
        const merged = mergeInvoiceQrTexts(collected);
        if (merged) {
          const itemsSum = merged.items.reduce(
            (sum, it) => sum + it.qty * it.price,
            0
          );
          // 明細金額已湊滿總額才結束；左邊通常只有第一項，要再掃右邊
          if (merged.items.length > 0 && itemsSum >= merged.total) return merged;
          if (!leftNotified) {
            leftNotified = true;
            onLeftFound?.(merged);
          }
          // 已有左邊、等右邊明細；使用者按跳過（signal abort）或逾時就回左邊
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return mergeInvoiceQrTexts(collected);
  } finally {
    stop();
    videoEl.srcObject = null;
  }
}

// 本地 OCR：第一次會下載語言檔（數 MB），之後瀏覽器快取；照片不離開裝置
export async function ocrReceipt(file, onProgress) {
  const Tesseract = (await import("tesseract.js")).default;
  const { data } = await Tesseract.recognize(file, "chi_tra+eng", {
    logger: (m) => {
      if (m.status === "recognizing text" && onProgress) {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });
  const text = data.text || "";
  return { text, ...extractReceiptFields(text) };
}

export function extractReceiptFields(text) {
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  // 總額：優先抓「總計/合計/應付/TOTAL」同行數字，否則取全文最大合理金額
  let total = null;
  const totalRe =
    /(?:總計|合計|應付|實付|TOTAL|AMOUNT)[^\d]{0,6}([\d,]+(?:\.\d+)?)/i;
  const tm = text.match(totalRe);
  if (tm) total = Math.round(Number(tm[1].replace(/,/g, "")));
  if (!total) {
    const nums = [...text.matchAll(/([\d,]{2,}(?:\.\d+)?)/g)]
      .map((m) => Number(m[1].replace(/,/g, "")))
      .filter((n) => n >= 10 && n <= 1000000);
    if (nums.length) total = Math.round(Math.max(...nums));
  }
  // 日期：西元或民國
  let date = "";
  const dm = text.match(/(20\d{2})[/-](\d{1,2})[/-](\d{1,2})/);
  if (dm) {
    date = `${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`;
  } else {
    const rm = text.match(/(1\d{2})[/-](\d{1,2})[/-](\d{1,2})/);
    if (rm) {
      date = `${Number(rm[1]) + 1911}-${rm[2].padStart(2, "0")}-${rm[3].padStart(2, "0")}`;
    }
  }
  // 發票號碼
  const im = text.match(/[A-Z]{2}-?\d{8}/);
  // 店名：第一行非純數字文字
  const title =
    lines.find((l) => /[\u4e00-\u9fffA-Za-z]{2,}/.test(l) && l.length <= 30) ||
    "";
  return { total, date, invoiceNo: im ? im[0].replace("-", "") : "", title };
}
