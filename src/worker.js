// LangNLGE — Tulip & Pretzel: The Golden Route
// Cloudflare Worker API. Static files are served from /public by the ASSETS binding.
// Admin roles live in the D1 `users` table (role = 'admin'), never in front-end code.

const SESSION_DAYS = 30;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const PBKDF2_ITER = 100000;
const MAX_PROGRESS_BYTES = 64 * 1024;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array(h.match(/.{2}/g).map((x) => parseInt(x, 16)));
const now = () => Date.now();

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a);
}

async function hashPin(pin, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations: PBKDF2_ITER },
    key,
    256
  );
  return hex(bits);
}

async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
const err = (message, status = 400) => json({ error: message }, status);

const cleanEmail = (e) => String(e || "").trim().toLowerCase();
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254;
const validPin = (p) => /^\d{6}$/.test(String(p || ""));
const clip = (s, n) => String(s || "").trim().slice(0, n);

function getCookie(req, name) {
  const c = req.headers.get("cookie") || "";
  const m = c.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}

function sessionCookie(token, maxAge) {
  return `lg_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

async function readJson(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

async function currentUser(req, env) {
  const token = getCookie(req, "lg_session");
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const th = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.status, u.track, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
  ).bind(th).first();
  if (!row || row.expires_at < now() || row.status !== "approved") return null;
  return row;
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, track: u.track };
}

// ---------- Handlers ----------

async function requestAccess(req, env) {
  const b = await readJson(req);
  const email = cleanEmail(b.email);
  const name = clip(b.name, 80);
  const reason = clip(b.reason, 400);
  const track = ["nl", "de", "both"].includes(b.track) ? b.track : "both";
  if (!name) return err("Please tell us your name.");
  if (!validEmail(email)) return err("Please enter a valid email address.");
  if (!validPin(b.pin)) return err("Your travel PIN must be exactly 6 digits.");

  const existing = await env.DB.prepare("SELECT status FROM users WHERE email = ?").bind(email).first();
  if (existing) {
    if (existing.status === "rejected") {
      // allow a fresh request after a rejection
      const salt = randomHex(16);
      const h = await hashPin(String(b.pin), salt);
      await env.DB.prepare(
        "UPDATE users SET name=?, reason=?, track=?, status='pending', pin_salt=?, pin_hash=?, created_at=?, decided_at=NULL, decided_by=NULL WHERE email=? AND role='learner'"
      ).bind(name, reason, track, salt, h, now(), email).run();
      return json({ ok: true, status: "pending" });
    }
    // Same answer whether pending or approved, so the form can't be used to probe accounts.
    return json({ ok: true, status: "pending", note: "A request for this email already exists. Try signing in." });
  }
  const salt = randomHex(16);
  const h = await hashPin(String(b.pin), salt);
  await env.DB.prepare(
    "INSERT INTO users (email,name,reason,track,role,status,pin_salt,pin_hash,created_at) VALUES (?,?,?,?, 'learner','pending',?,?,?)"
  ).bind(email, name, reason, track, salt, h, now()).run();
  return json({ ok: true, status: "pending" });
}

async function login(req, env) {
  const b = await readJson(req);
  const email = cleanEmail(b.email);
  const pin = String(b.pin || "");
  const generic = "That email and PIN don't match an approved travel pass.";
  if (!validEmail(email) || !validPin(pin)) return err(generic, 401);

  const u = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!u) {
    await hashPin(pin, randomHex(16)); // even out timing
    return err(generic, 401);
  }
  if (u.locked_until > now()) {
    const mins = Math.ceil((u.locked_until - now()) / 60000);
    return err(`Too many attempts. Lotte has closed the gate — try again in ${mins} min.`, 429);
  }
  const h = await hashPin(pin, u.pin_salt);
  if (!safeEqual(h, u.pin_hash)) {
    const fails = u.failed_attempts + 1;
    const lock = fails >= MAX_FAILED ? now() + LOCK_MINUTES * 60000 : 0;
    await env.DB.prepare("UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?")
      .bind(lock ? 0 : fails, lock, u.id).run();
    return err(generic, 401);
  }
  if (u.status === "pending") return json({ ok: false, status: "pending" }, 403);
  if (u.status !== "approved") return json({ ok: false, status: "rejected" }, 403);

  const token = randomHex(32);
  const exp = now() + SESSION_DAYS * 86400000;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)")
      .bind(await sha256(token), u.id, exp, now()),
    env.DB.prepare("UPDATE users SET failed_attempts=0, locked_until=0, last_login=? WHERE id=?").bind(now(), u.id),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()),
  ]);
  return json({ ok: true, user: publicUser(u) }, 200, { "set-cookie": sessionCookie(token, SESSION_DAYS * 86400) });
}

async function logout(req, env) {
  const token = getCookie(req, "lg_session");
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
  }
  return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
}

async function me(user, env) {
  const p = await env.DB.prepare("SELECT data FROM progress WHERE user_id=?").bind(user.id).first();
  return json({ user: publicUser(user), progress: p ? JSON.parse(p.data) : null });
}

async function saveProgress(req, user, env) {
  const text = await req.text();
  if (text.length > MAX_PROGRESS_BYTES) return err("Progress data too large.", 413);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return err("Invalid progress data.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return err("Invalid progress data.");
  await env.DB.prepare(
    "INSERT INTO progress (user_id,data,updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at"
  ).bind(user.id, JSON.stringify(data), now()).run();
  return json({ ok: true });
}

async function changePin(req, user, env) {
  const b = await readJson(req);
  if (!validPin(b.current) || !validPin(b.next)) return err("PINs must be 6 digits.");
  const u = await env.DB.prepare("SELECT pin_salt,pin_hash FROM users WHERE id=?").bind(user.id).first();
  if (!safeEqual(await hashPin(String(b.current), u.pin_salt), u.pin_hash)) return err("Current PIN is incorrect.", 401);
  const salt = randomHex(16);
  await env.DB.prepare("UPDATE users SET pin_salt=?, pin_hash=? WHERE id=?")
    .bind(salt, await hashPin(String(b.next), salt), user.id).run();
  return json({ ok: true });
}

function summarise(data) {
  const out = {};
  for (const lang of ["nl", "de"]) {
    const d = (data && data[lang]) || {};
    const stamps = Array.isArray(d.perfect) ? d.perfect.length : 0;
    const studied = d.known ? Object.keys(d.known).length : 0;
    out[lang] = { stamps, cards: Math.min(30, Math.floor(stamps / 5) * 3), studied, attempts: d.attempts || 0 };
  }
  out.streak = (data && data.streak && data.streak.count) || 0;
  out.lastActive = (data && data.streak && data.streak.last) || null;
  return out;
}

async function adminUsers(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id,u.email,u.name,u.reason,u.track,u.role,u.status,u.created_at,u.decided_at,u.decided_by,u.last_login,p.data
       FROM users u LEFT JOIN progress p ON p.user_id=u.id ORDER BY u.created_at DESC`
  ).all();
  return json({
    users: results.map((r) => {
      let data = null;
      try { data = r.data ? JSON.parse(r.data) : null; } catch {}
      const { data: _d, ...rest } = r;
      return { ...rest, summary: summarise(data) };
    }),
  });
}

async function adminAction(req, admin, env) {
  const b = await readJson(req);
  const id = Number(b.id);
  const action = String(b.action || "");
  const target = await env.DB.prepare("SELECT id,role,status,email FROM users WHERE id=?").bind(id).first();
  if (!target) return err("User not found.", 404);
  if (target.role === "admin") return err("Admin accounts can't be changed here.", 403);

  if (action === "approve" || action === "reject") {
    const status = action === "approve" ? "approved" : "rejected";
    await env.DB.prepare("UPDATE users SET status=?, decided_at=?, decided_by=? WHERE id=?")
      .bind(status, now(), admin.email, id).run();
    if (status === "rejected") await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id).run();
    return json({ ok: true, status });
  }
  if (action === "resetpin") {
    const pin = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    const salt = randomHex(16);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET pin_salt=?, pin_hash=?, failed_attempts=0, locked_until=0 WHERE id=?")
        .bind(salt, await hashPin(pin, salt), id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id),
    ]);
    return json({ ok: true, tempPin: pin });
  }
  if (action === "delete") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id),
      env.DB.prepare("DELETE FROM progress WHERE user_id=?").bind(id),
      env.DB.prepare("DELETE FROM users WHERE id=?").bind(id),
    ]);
    return json({ ok: true });
  }
  return err("Unknown action.");
}

// ---------- Router ----------

async function handleApi(req, env, url) {
  const path = url.pathname;
  const method = req.method;

  // CSRF defence: state-changing requests must come from this origin.
  if (method !== "GET") {
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) return err("Bad origin.", 403);
  }

  if (path === "/api/request" && method === "POST") return requestAccess(req, env);
  if (path === "/api/login" && method === "POST") return login(req, env);
  if (path === "/api/logout" && method === "POST") return logout(req, env);

  const user = await currentUser(req, env);
  if (!user) return err("Please sign in.", 401);

  if (path === "/api/me" && method === "GET") return me(user, env);
  if (path === "/api/progress" && method === "PUT") return saveProgress(req, user, env);
  if (path === "/api/pin" && method === "POST") return changePin(req, user, env);

  if (path.startsWith("/api/admin/")) {
    if (user.role !== "admin") return err("Admins only.", 403);
    if (path === "/api/admin/users" && method === "GET") return adminUsers(env);
    if (path === "/api/admin/action" && method === "POST") return adminAction(req, user, env);
  }
  return err("Not found.", 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(req, env, url);
      } catch (e) {
        console.error(e);
        return err("Something went wrong at the station. Please try again.", 500);
      }
    }
    return env.ASSETS.fetch(req);
  },
};
