// LINE ID token -> Firebase custom token bridge
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlStr(s) {
  return btoa(unescape(encodeURIComponent(s)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function signCustomToken(sa, uid) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: sa.client_email,
    sub: sa.client_email,
    aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
    iat: now,
    exp: now + 3600,
    uid,
  };
  const data = `${b64urlStr(JSON.stringify(header))}.${b64urlStr(JSON.stringify(payload))}`;
  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "").replace(/\s/g, "");
  const keyBuf = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", keyBuf,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false, ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data)
  );
  return `${data}.${b64url(sig)}`;
}


async function signJwt(sa, payload) {
  const header = { alg: "RS256", typ: "JWT" };
  const data = `${b64urlStr(JSON.stringify(header))}.${b64urlStr(JSON.stringify(payload))}`;
  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "").replace(/\s/g, "");
  const keyBuf = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", keyBuf,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data));
  return `${data}.${b64url(sig)}`;
}
async function firestoreToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt(sa, {
    iss: sa.client_email, sub: sa.client_email,
    aud: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/datastore",
    iat: now, exp: now + 3600,
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error("firestore auth failed");
  return data.access_token;
}
function fsValue(v) {
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "number") return { integerValue: String(Math.round(v)) };
  if (typeof v === "boolean") return { booleanValue: v };
  return { stringValue: String(v ?? "") };
}
function fsFields(obj) { const out = {}; for (const [k, v] of Object.entries(obj)) out[k] = fsValue(v); return out; }
function readFields(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) {
    out[k] = v.stringValue ?? (v.integerValue ? Number(v.integerValue) : v.booleanValue ?? "");
  }
  out._id = (doc?.name || "").split("/").pop();
  return out;
}
async function fsQuery(base, token, collectionId, field, value) {
  const res = await fetch(`${base}:runQuery`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId }],
      where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: fsValue(value) } },
      limit: 50,
    } }),
  });
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("query failed");
  return rows.filter((r) => r.document).map((r) => readFields(r.document));
}
async function handleInviteCreate(req, env) {
  const { firebaseIdToken, groupId, email, personalCode, inviterName } = await req.json();
  if (!firebaseIdToken || !groupId || (!email && !personalCode)) {
    return Response.json({ error: "缺少邀請資訊" }, { status: 400, headers: CORS });
  }
  const lookup = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: firebaseIdToken }) }
  );
  const caller = (await lookup.json()).users?.[0];
  if (!caller?.localId) return Response.json({ error: "登入已失效，請重新登入" }, { status: 401, headers: CORS });
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await firestoreToken(sa);
  const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
  const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const memberRes = await fetch(`${base}/groupMembers/${groupId}_${caller.localId}`, { headers: authHeaders });
  if (!memberRes.ok) return Response.json({ error: "只有群組成員可以邀請" }, { status: 403, headers: CORS });
  const groupRes = await fetch(`${base}/groups/${groupId}`, { headers: authHeaders });
  if (!groupRes.ok) return Response.json({ error: "找不到群組" }, { status: 404, headers: CORS });
  const group = readFields(await groupRes.json());
  let invitee = null;
  if (email) {
    invitee = (await fsQuery(base, token, "users", "email", String(email).trim().toLowerCase()))[0] || null;
    if (!invitee) return Response.json({ error: "找不到這個 email 的使用者，請確認對方已用此 email 登入過" }, { status: 404, headers: CORS });
  } else {
    invitee = (await fsQuery(base, token, "users", "personalInviteCode", String(personalCode).trim().toUpperCase()))[0] || null;
    if (!invitee) return Response.json({ error: "找不到這個個人邀請碼" }, { status: 404, headers: CORS });
  }
  const inviteeUserId = invitee.userId || invitee._id;
  if (inviteeUserId === caller.localId) return Response.json({ error: "不能邀請自己" }, { status: 400, headers: CORS });
  const alreadyRes = await fetch(`${base}/groupMembers/${groupId}_${inviteeUserId}`, { headers: authHeaders });
  if (alreadyRes.ok) return Response.json({ error: "對方已是群組成員" }, { status: 400, headers: CORS });
  const now = Date.now();
  const mine = await fsQuery(base, token, "invites", "inviterId", caller.localId);
  if (mine.filter((i) => now - Number(i.createdAtMs || 0) < 3600_000).length >= 10) {
    return Response.json({ error: "邀請太頻繁，請稍後再試" }, { status: 429, headers: CORS });
  }
  if (mine.some((i) => i.groupId === groupId && i.inviteeUserId === inviteeUserId && i.status === "pending" && Number(i.expiresAtMs || 0) > now)) {
    return Response.json({ error: "已邀請過對方，等待對方接受" }, { status: 400, headers: CORS });
  }
  const invite = {
    groupId, groupName: group.name || "",
    inviterId: caller.localId, inviterName: inviterName || "成員",
    inviteeUserId, inviteeEmail: (invitee.email || "").toLowerCase(),
    inviteeName: invitee.displayName || "",
    status: "pending", createdAtMs: now, expiresAtMs: now + 7 * 24 * 3600_000,
  };
  const createRes = await fetch(`${base}/invites`, { method: "POST", headers: authHeaders, body: JSON.stringify({ fields: fsFields(invite) }) });
  if (!createRes.ok) throw new Error("create invite failed");
  return Response.json({ ok: true, inviteeName: invite.inviteeName }, { headers: CORS });
}
export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/invite/create") {
      try { return await handleInviteCreate(req, env); }
      catch (e) { return Response.json({ error: String(e.message || e) }, { status: 500, headers: CORS }); }
    }
    if (req.method !== "POST" || url.pathname !== "/auth/line") {
      return new Response("not found", { status: 404, headers: CORS });
    }
    try {
      const { idToken } = await req.json();
      if (!idToken) throw new Error("missing idToken");
      const verify = await fetch("https://api.line.me/oauth2/v2.1/verify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          id_token: idToken,
          client_id: env.LINE_CHANNEL_ID,
        }),
      });
      const info = await verify.json();
      if (!verify.ok || !info.sub) throw new Error("line verify failed");
      const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const token = await signCustomToken(sa, info.sub);
      return Response.json({ token }, { headers: CORS });
    } catch (e) {
      return Response.json({ error: String(e.message || e) },
        { status: 401, headers: CORS });
    }
  },
};
