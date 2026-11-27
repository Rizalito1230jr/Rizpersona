import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db, nextId, save, UPLOADS } from "./db.js";

try { // read .env (works on any Node version)
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch {}

const PORT = Number(process.env.PORT) || 3000;
const DEV = process.argv.includes("--dev");
const REACTIONS = ["love", "hate", "happy", "care", "wow", "sad", "like", "dislike"];
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const MAGIC = { "image/png": [0x89, 0x50], "image/jpeg": [0xff, 0xd8], "image/webp": [0x52, 0x49] };

// ---------- helpers ----------
const fail = (status, msg) => { throw Object.assign(new Error(msg), { status }); };
const send = (res, data, status = 200) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
};
const readBody = req => new Promise((ok, no) => {
  let s = "", big = false;
  req.on("data", c => { if (!big && (s += c).length > 6e6) { big = true; no(Object.assign(new Error("Request too large"), { status: 413 })); } });
  req.on("end", () => { if (big) return; try { ok(s ? JSON.parse(s) : {}); } catch { no(Object.assign(new Error("Bad JSON"), { status: 400 })); } });
});
const cookie = (req, key) => (req.headers.cookie || "").split(";").map(c => c.trim().split("=")).find(([k]) => k === key)?.[1];
const find = (list, id) => list.find(x => x.id === +id) || fail(404, "Not found");
const text = (s, max) => { const t = String(s ?? "").trim(); if (!t || t.length > max) fail(400, `Text must be 1-${max} characters`); return t; };
const caption = s => String(s ?? "").trim().slice(0, 500);

// ---------- images ----------
function saveImage(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  if (!m) fail(400, "Image must be PNG, JPEG or WebP");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 3e6) fail(413, "Image too large (max 3 MB)");
  if (buf[0] !== MAGIC[m[1]][0] || buf[1] !== MAGIC[m[1]][1]) fail(400, "File content does not match its type");
  const name = crypto.randomBytes(12).toString("hex") + "." + EXT[m[1]];
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return "/uploads/" + name;
}
const dropImage = url => url?.startsWith("/uploads/") && fs.rmSync(path.join(UPLOADS, path.basename(url)), { force: true });

// ---------- auth ----------
const userOf = req => db.users.find(u => u.id === db.sessions[cookie(req, "sid")]);
const need = req => userOf(req) || fail(401, "Please sign in");
const admin = req => { const me = need(req); if (me.role !== "admin") fail(403, "Admins only"); return me; };
const own = (me, ownerId) => me.id === ownerId || me.role === "admin";
const pub = u => u ? { id: u.id, displayName: u.displayName, avatarUrl: u.avatarUrl, role: u.role } : { id: 0, displayName: "Deleted user", avatarUrl: "", role: "user" };
const mine = u => ({ ...pub(u), email: u.email });
function login(res, user) {
  const sid = crypto.randomBytes(24).toString("hex");
  db.sessions[sid] = user.id;
  save();
  res.setHeader("Set-Cookie", `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
  return mine(user);
}
// ---------- passwords + the one and only admin (set in .env) ----------
const hash = (pw, salt = crypto.randomBytes(16).toString("hex")) => `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
const verify = (pw, stored = ":") => {
  const [salt, h] = stored.split(":");
  const a = Buffer.from(h || "", "hex"), b = crypto.scryptSync(pw, salt || "", 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const username = (s, except) => {
  const n = String(s ?? "").trim();
  if (!/^[A-Za-z0-9_.]{3,20}$/.test(n)) fail(400, "Username: 3-20 letters, numbers, _ or .");
  if (db.users.some(u => u.id !== except && u.displayName.toLowerCase() === n.toLowerCase())) fail(400, "That username is taken");
  return n;
};

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
if (ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  db.users.forEach(u => { if (u.role === "admin" && u.email !== ADMIN_EMAIL) u.role = "user"; }); // only one admin
  let a = db.users.find(u => u.email === ADMIN_EMAIL);
  if (!a) db.users.push(a = { id: nextId(), email: ADMIN_EMAIL, displayName: process.env.ADMIN_NAME || "Admin", avatarUrl: "", createdAt: Date.now() });
  a.role = "admin";
  a.passHash = hash(process.env.ADMIN_PASSWORD);
  save();
} else console.warn("No ADMIN_EMAIL / ADMIN_PASSWORD in .env, so there is no admin account.");

// ---------- DTO: what the browser is allowed to see ----------
const view = (p, me) => {
  const rs = db.reactions.filter(r => r.postId === p.id);
  return {
    id: p.id, imageUrl: p.imageUrl, caption: p.caption, createdAt: p.createdAt, updatedAt: p.updatedAt,
    author: pub(db.users.find(u => u.id === p.userId)),
    counts: Object.fromEntries(REACTIONS.map(t => [t, rs.filter(r => r.type === t).length])),
    mine: rs.find(r => r.userId === me.id)?.type || null,
    comments: db.comments.filter(c => c.postId === p.id).map(c => ({
      id: c.id, parentId: c.parentId, content: c.content, createdAt: c.createdAt,
      author: pub(db.users.find(u => u.id === c.userId)),
    })),
  };
};
const removePost = p => {
  dropImage(p.imageUrl);
  db.posts = db.posts.filter(x => x !== p);
  db.reactions = db.reactions.filter(r => r.postId !== p.id);
  db.comments = db.comments.filter(c => c.postId !== p.id);
};

// ---------- routes ----------
const routes = [];
const route = (method, pattern, fn) => routes.push([method, new RegExp("^" + pattern.replace(":id", "(\\d+)") + "$"), fn]);

route("GET", "/api/me", req => { const u = userOf(req); return u ? mine(u) : null; });

route("POST", "/api/auth/signup", (req, res, b) => {
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) fail(400, "Enter a valid email");
  if (db.users.some(u => u.email === email)) fail(400, "That email already has an account");
  const pw = String(b.password || "");
  if (pw.length < 8 || pw.length > 100) fail(400, "Password must be 8-100 characters");
  const user = { id: nextId(), email, displayName: username(b.username), passHash: hash(pw), avatarUrl: "", role: "user", createdAt: Date.now() };
  db.users.push(user); // every sign-up is a normal user; the admin only comes from .env
  return login(res, user);
});
const tries = {}; // simple brute-force guard: 5 wrong passwords = 5 minute pause
route("POST", "/api/auth/login", (req, res, b) => {
  const email = String(b.email || "").trim().toLowerCase();
  const t = tries[email] ||= { n: 0, until: 0 };
  if (Date.now() < t.until) fail(429, "Too many attempts. Try again in a few minutes.");
  const u = db.users.find(x => x.email === email);
  if (!u?.passHash || !verify(String(b.password || ""), u.passHash)) {
    if (++t.n >= 5) { t.n = 0; t.until = Date.now() + 5 * 60e3; }
    fail(401, "Wrong email or password");
  }
  t.n = 0;
  return login(res, u);
});
route("POST", "/api/auth/logout", (req, res) => {
  delete db.sessions[cookie(req, "sid")];
  save();
  res.setHeader("Set-Cookie", "sid=; HttpOnly; Path=/; Max-Age=0");
  return { ok: true };
});
route("PUT", "/api/me", (req, res, b) => {
  const me = need(req);
  if (b.displayName) me.displayName = username(b.displayName, me.id);
  if (b.avatar) { dropImage(me.avatarUrl); me.avatarUrl = saveImage(b.avatar); }
  save();
  return mine(me);
});

route("GET", "/api/posts", req => { const me = need(req); return db.posts.slice().reverse().map(p => view(p, me)); });
route("POST", "/api/posts", (req, res, b) => {
  const me = need(req), now = Date.now();
  const p = { id: nextId(), userId: me.id, imageUrl: saveImage(b.image), caption: caption(b.caption), createdAt: now, updatedAt: now };
  db.posts.push(p);
  save();
  return view(p, me);
});
route("PUT", "/api/posts/:id", (req, res, b, id) => {
  const me = need(req), p = find(db.posts, id);
  if (!own(me, p.userId)) fail(403, "Not allowed");
  p.caption = caption(b.caption);
  if (b.image) { dropImage(p.imageUrl); p.imageUrl = saveImage(b.image); }
  p.updatedAt = Date.now();
  save();
  return view(p, me);
});
route("DELETE", "/api/posts/:id", (req, res, b, id) => {
  const me = need(req), p = find(db.posts, id);
  if (!own(me, p.userId)) fail(403, "Not allowed");
  removePost(p);
  save();
  return { ok: true };
});

// One reaction per user per post; clicking the same one again removes it.
route("PUT", "/api/posts/:id/reaction", (req, res, b, id) => {
  const me = need(req), p = find(db.posts, id);
  if (!REACTIONS.includes(b.type)) fail(400, "Unknown reaction");
  const old = db.reactions.find(r => r.postId === p.id && r.userId === me.id);
  db.reactions = db.reactions.filter(r => r !== old);
  if (!old || old.type !== b.type) db.reactions.push({ postId: p.id, userId: me.id, type: b.type });
  save();
  return view(p, me);
});

route("POST", "/api/posts/:id/comments", (req, res, b, id) => {
  const me = need(req), p = find(db.posts, id);
  const parent = b.parentId ? find(db.comments, b.parentId) : null;
  if (parent && parent.postId !== p.id) fail(400, "Bad parent comment");
  db.comments.push({ id: nextId(), postId: p.id, userId: me.id, parentId: parent ? parent.parentId || parent.id : null, content: text(b.content, 500), createdAt: Date.now() });
  save();
  return view(p, me);
});
route("PUT", "/api/comments/:id", (req, res, b, id) => {
  const me = need(req), c = find(db.comments, id);
  if (!own(me, c.userId)) fail(403, "Not allowed");
  c.content = text(b.content, 500);
  save();
  return view(find(db.posts, c.postId), me);
});
route("DELETE", "/api/comments/:id", (req, res, b, id) => {
  const me = need(req), c = find(db.comments, id);
  if (!own(me, c.userId)) fail(403, "Not allowed");
  db.comments = db.comments.filter(x => x.id !== c.id && x.parentId !== c.id);
  save();
  return view(find(db.posts, c.postId), me);
});

route("GET", "/api/admin/users", req => { admin(req); return db.users.map(mine); });
route("DELETE", "/api/admin/users/:id", (req, res, b, id) => {
  const me = admin(req), u = find(db.users, id);
  if (u.id === me.id) fail(400, "You can't delete yourself");
  db.posts.filter(p => p.userId === u.id).forEach(removePost);
  db.comments = db.comments.filter(c => c.userId !== u.id);
  db.reactions = db.reactions.filter(r => r.userId !== u.id);
  for (const [k, v] of Object.entries(db.sessions)) if (v === u.id) delete db.sessions[k];
  dropImage(u.avatarUrl);
  db.users = db.users.filter(x => x !== u);
  save();
  return { ok: true };
});

// ---------- static files ----------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const DIST = path.resolve("dist");
function serveFile(res, file) {
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

let vite;
if (DEV) vite = await (await import("vite")).createServer({ server: { middlewareMode: true }, appType: "spa" });

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    if (pathname.startsWith("/api/")) {
      for (const [method, re, fn] of routes) {
        const hit = method === req.method && re.exec(pathname);
        if (!hit) continue;
        const body = req.method === "GET" || req.method === "DELETE" ? {} : await readBody(req);
        return send(res, await fn(req, res, body, hit[1]));
      }
      fail(404, "Unknown API route");
    }
    if (/^\/uploads\/[a-f0-9]{24}\.(png|jpg|webp)$/.test(pathname)) {
      const file = path.join(UPLOADS, path.basename(pathname));
      return fs.existsSync(file) ? serveFile(res, file) : fail(404, "Not found");
    }
    if (vite) return vite.middlewares(req, res, () => { res.statusCode = 404; res.end(); });
    let file = path.join(DIST, decodeURIComponent(pathname));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    if (!fs.existsSync(file)) fail(500, "Run `npm run build` first");
    serveFile(res, file);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, { error: e.status ? e.message : "Server error" }, e.status || 500);
  }
}).listen(PORT, () => console.log(`Riz Persona running → http://localhost:${PORT}`))
  .on("error", e => { console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is busy. Set another PORT in .env` : e); process.exit(1); });
