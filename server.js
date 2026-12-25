const express = require("express"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { BakongKHQR, khqrData, IndividualInfo } = require("bakong-khqr");
const QRCode = require("qrcode");
const E = process.env;
const CFG = {
  port: +E.PORT || 3000, token: E.BAKONG_TOKEN || "", acct: E.BAKONG_ACCOUNT || "",
  base: (E.BAKONG_BASE || "https://api-bakong.nbc.gov.kh").replace(/\/$/, ""),
  name: (E.MERCHANT_NAME || "SCHOOL").slice(0, 25), city: E.MERCHANT_CITY || "Phnom Penh",
  cur: (E.CURRENCY || "USD").toUpperCase() === "KHR" ? "KHR" : "USD", pass: E.ADMIN_PASSWORD || "",
  acctInfo: E.BAKONG_ACCOUNT_INFO || "", bank: E.ACQUIRING_BANK || "",
  poll: +E.POLL_SECONDS || 30, cap: +E.DAILY_CHECK_LIMIT || 90, life: +E.QR_MINUTES || 10
};
if (!CFG.pass) { console.error("Set ADMIN_PASSWORD in .env"); process.exit(1); }
if (!CFG.token || !CFG.acct) console.warn("Warning: BAKONG_TOKEN or BAKONG_ACCOUNT is empty. Payments cannot work yet.");

// ---- storage (one JSON file) ----
const F = path.join(__dirname, "data", "data.json");
fs.mkdirSync(path.dirname(F), { recursive: true });
let D = { students: [], payments: [], pending: [], usage: { date: "", count: 0 } };
try { D = Object.assign(D, JSON.parse(fs.readFileSync(F, "utf8"))); } catch (e) {}
const save = () => { fs.writeFileSync(F + ".tmp", JSON.stringify(D)); fs.renameSync(F + ".tmp", F); };
let tokenError = false;

// ---- helpers ----
const uid = () => crypto.randomBytes(6).toString("hex");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Phnom_Penh" }).format(new Date());
const mi = s => { const [a, b] = s.split("-").map(Number); return a * 12 + b - 1; };
const ms = i => Math.floor(i / 12) + "-" + String(i % 12 + 1).padStart(2, "0");
const covered = sid => { const o = {}; D.payments.filter(p => p.sid === sid).forEach(p => { for (let i = 0; i < p.months; i++) o[mi(p.from) + i] = p.date; }); return o; };
const lastIdx = sid => { const k = Object.keys(covered(sid)).map(Number); return k.length ? Math.max(...k) : null; };
const nextIdx = sid => { const l = lastIdx(sid); return l === null ? mi(today().slice(0, 7)) : l + 1; };
const nextDue = s => { const l = lastIdx(s.id); return l === null ? null : ms(l + 1) + "-" + String(s.due || 1).padStart(2, "0"); };
const round = n => CFG.cur === "KHR" ? Math.round(n) : Math.round(n * 100) / 100;
const pub = s => ({ id: s.id, name: s.name, cls: s.cls, fee: s.fee, cur: CFG.cur, next: ms(nextIdx(s.id)), due: nextDue(s) });

// ---- Bakong ----
async function check(md5) {
  const t = today();
  if (D.usage.date !== t) D.usage = { date: t, count: 0 };
  if (D.usage.count >= CFG.cap) {
    console.log("NOT CHECKED: daily limit reached");
    return "limit";
  }
  D.usage.count++; save();
  try {
    const r = await fetch(CFG.base + "/v1/check_transaction_by_md5", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + CFG.token },
      body: JSON.stringify({ md5 }),
      signal: AbortSignal.timeout(10000)
    });
    const text = await r.text();
    console.log("Bakong check:", md5, r.status, text.slice(0, 300));
    let j = {};
    try { j = JSON.parse(text); } catch (e) {}
    tokenError = r.status === 401 || j.errorCode === 6;
    if (tokenError) return "auth";
    if (j.responseCode === 0 && j.data) return "paid";
    if (j.errorCode === 1) return "pending";   // not found yet
    if (j.errorCode === 3) return "failed";
    return "error";
  } catch (e) {
    console.log("Bakong check failed:", e.message, e.cause?.code || "");
    return "error";
  }
}
function makeQR(amount, id) {
  const exp = Date.now() + CFG.life * 60000;
  const info = new IndividualInfo(CFG.acct, CFG.name, CFG.city, {
    currency: CFG.cur === "KHR" ? khqrData.currency.khr : khqrData.currency.usd,
    amount, expirationTimestamp: exp, billNumber: id,
    ...(CFG.acctInfo ? { accountInformation: CFG.acctInfo } : {}), ...(CFG.bank ? { acquiringBank: CFG.bank } : {})
  });
  const r = new BakongKHQR().generateIndividual(info);
  if (!r || !r.data || (r.status && r.status.code !== 0)) throw new Error((r && r.status && r.status.message) || "QR error");
  return { qr: r.data.qr, md5: r.data.md5, exp };
}
function settle(p) {
  if (p.status === "paid") return;
  p.status = "paid";
  D.payments.push({ id: uid(), sid: p.sid, date: today(), from: p.from, months: p.months, amount: p.amount, method: "KHQR", ref: p.id });
  save();
}
async function refresh(p, force) {
  if (p.status !== "pending") return;
  const wait = force ? 8000 : CFG.poll * 1000 - 500;
  if (Date.now() - (p.lastCheck || 0) < wait) return;
  p.lastCheck = Date.now();
  const result = await check(p.md5);
  if (result === "paid") return settle(p);
  const expired = Date.now() > p.expiresAt;
  const answered = result === "pending" || result === "failed";
  // expire only after a real answer, or give up after 24 hours
  if (expired && (answered || Date.now() - p.expiresAt > 864e5)) {
    p.status = "expired"; save();
  }
}
setInterval(async () => { for (const p of D.pending.filter(x => x.status === "pending")) await refresh(p); }, CFG.poll * 1000);

// ---- web ----
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/find", (req, res) => {
  const q = String(req.query.name || "").trim().toLowerCase();
  if (q.length < 3) return res.json([]);
  res.json(D.students.filter(s => s.name.toLowerCase().includes(q)).slice(0, 5).map(pub));
});

const hits = {};
app.post("/api/pay", async (req, res) => {
  try {
    const ip = req.ip, now = Date.now();
    hits[ip] = (hits[ip] || []).filter(t => now - t < 3600e3);
    if (hits[ip].length >= 10 || D.pending.filter(p => p.status === "pending").length >= 50) return res.status(429).json({ error: "busy" });
    const s = D.students.find(x => x.id === req.body.sid);
    if (!s) return res.status(404).json({ error: "student" });
    const n = Math.min(12, Math.max(1, parseInt(req.body.months) || 1));
    const amount = round(+req.body.amount);   // any amount: school fee + extra class changes every month
    if (!(amount > 0) || amount > 100000) return res.status(400).json({ error: "amount" });
    const from = /^\d{4}-\d{2}$/.test(req.body.from || "") ? req.body.from : ms(nextIdx(s.id));
    const c = covered(s.id);
    for (let i = 0; i < n; i++) if (c[mi(from) + i]) return res.status(409).json({ error: "dup", month: ms(mi(from) + i) });
    if (!(amount > 0)) return res.status(400).json({ error: "amount" });
    hits[ip].push(now);
    const id = uid(), q = makeQR(amount, id);
        console.log("QR md5:", q.md5);
    D.pending.push({ id, sid: s.id, from, months: n, amount, md5: q.md5, expiresAt: q.exp, status: "pending", created: now });
    D.pending = D.pending.filter(x => x.status === "pending" || now - x.created < 7 * 864e5);
    save();
    res.json({ id, amount, cur: CFG.cur, expiresAt: q.exp, from, months: n, img: await QRCode.toDataURL(q.qr, { margin: 1, width: 320 }) });
  } catch (e) { console.error(e); res.status(500).json({ error: "server" }); }
});

app.get("/api/pay/:id", async (req, res) => {
  const p = D.pending.find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({});
  if (req.query.now) await refresh(p, true);
  const s = D.students.find(x => x.id === p.sid) || {};
  const o = { status: p.status, months: p.months, amount: p.amount, cur: CFG.cur, from: p.from, name: s.name, limit: D.usage.date === today() && D.usage.count >= CFG.cap };
  if (p.status === "paid") { const r = D.payments.find(x => x.ref === p.id); o.date = r && r.date; o.next = nextDue(s); }
  res.json(o);
});

// ---- admin (password) ----
const adm = (req, res, next) => {
  const h = req.headers.authorization || "";
  if (h.startsWith("Basic ")) {
    const pw = Buffer.from(h.slice(6), "base64").toString().split(":").slice(1).join(":");
    const a = Buffer.from(pw), b = Buffer.from(CFG.pass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set("WWW-Authenticate", 'Basic realm="School fees"').status(401).send("Login required");
};
app.use(["/admin", "/api/admin"], adm);
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "views", "admin.html")));
app.get("/api/admin/data", (req, res) => res.json({
  students: D.students, payments: D.payments, cur: CFG.cur, tokenError, cap: CFG.cap,
  used: D.usage.date === today() ? D.usage.count : 0, pending: D.pending.filter(p => p.status === "pending").length
}));
app.post("/api/admin/students", (req, res) => {
  const b = req.body, name = String(b.name || "").trim();
  if (!name) return res.status(400).json({});
  D.students.push({ id: uid(), name, cls: String(b.cls || "").trim(), fee: +b.fee || 0, due: Math.min(28, Math.max(1, +b.due || 1)) });
  save(); res.json({ ok: 1 });
});
app.delete("/api/admin/students/:id", (req, res) => {
  D.students = D.students.filter(s => s.id !== req.params.id);
  D.payments = D.payments.filter(p => p.sid !== req.params.id);
  D.pending = D.pending.filter(p => p.sid !== req.params.id); save(); res.json({ ok: 1 });
});
app.post("/api/admin/payments", (req, res) => {
  const b = req.body;
  if (!D.students.find(s => s.id === b.sid) || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || !/^\d{4}-\d{2}$/.test(b.from || "")) return res.status(400).json({});
  const n = Math.min(12, Math.max(1, parseInt(b.months) || 1)), c = covered(b.sid);
  for (let i = 0; i < n; i++) if (c[mi(b.from) + i]) return res.status(409).json({ error: "dup", month: ms(mi(b.from) + i) });
  D.payments.push({ id: uid(), sid: b.sid, date: b.date, from: b.from, months: n, amount: +b.amount || 0, method: "cash" });
  save(); res.json({ ok: 1 });
});
app.delete("/api/admin/payments/:id", (req, res) => { D.payments = D.payments.filter(p => p.id !== req.params.id); save(); res.json({ ok: 1 }); });
app.get("/api/admin/csv", (req, res) => {
  const q = x => '"' + String(x == null ? "" : x).replace(/"/g, '""') + '"';
  const rows = ["Date paid,Student,Class,First month,Months,Amount,Method"];
  [...D.payments].sort((a, b) => a.date.localeCompare(b.date)).forEach(p => {
    const s = D.students.find(x => x.id === p.sid) || {};
    rows.push([p.date, q(s.name), q(s.cls), p.from, p.months, p.amount, p.method].join(","));
  });
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=school-fees.csv" }).send("\ufeff" + rows.join("\n"));
});

app.listen(CFG.port, () => console.log("School fee server on port " + CFG.port + " (" + CFG.cur + ")"));
