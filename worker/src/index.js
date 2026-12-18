const ALLOWED_ORIGIN = "https://horizonemc.github.io";
const CHAT_MODEL_DEFAULT = "@cf/meta/llama-3.1-8b-instruct";
const IMAGE_MODEL_DEFAULT = "@cf/black-forest-labs/flux-1-schnell";
const SESSION_DAYS = 7;

function json(data, status = 200, origin = ALLOWED_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
      "vary": "Origin",
      "cache-control": "no-store"
    }
  });
}
function fail(message, status = 400, origin) { return json({ error: message }, status, origin); }
function todayIndia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 120000, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
}
async function createSession(db, userId) {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await db.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)").bind(tokenHash, userId, expires).run();
  return token;
}
async function auth(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const tokenHash = await sha256(token);
  return await env.DB.prepare(
    "SELECT u.id,u.email,u.display_name,u.role,u.is_blocked FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? LIMIT 1"
  ).bind(tokenHash, new Date().toISOString()).first();
}
function getOrigin(request) {
  const origin = request.headers.get("Origin") || "";
  return origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
}
async function body(request) {
  try { return await request.json(); } catch { return null; }
}
function imageDimensions(ratio) {
  if (ratio === "16:9 Landscape") return { width: 1024, height: 576 };
  if (ratio === "9:16 Portrait") return { width: 576, height: 1024 };
  if (ratio === "4:3 Classic") return { width: 1024, height: 768 };
  return { width: 1024, height: 1024 };
}
function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export default {
  async fetch(request, env) {
    const origin = getOrigin(request);
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-max-age": "86400",
      "vary": "Origin"
    }});

    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        const result = await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ ok: result?.ok === 1, service: "GODGEN AI API", database: "connected" }, 200, origin);
      }

      if (url.pathname === "/api/auth/register" && request.method === "POST") {
        const data = await body(request);
        const email = String(data?.email || "").trim().toLowerCase();
        const password = String(data?.password || "");
        const displayName = String(data?.displayName || "").trim().slice(0, 60);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Enter a valid email address.", 400, origin);
        if (password.length < 10 || password.length > 128) return fail("Password must be 10–128 characters.", 400, origin);
        const existing = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
        if (existing) return fail("An account with this email already exists.", 409, origin);
        const id = crypto.randomUUID();
        const salt = randomToken().slice(0, 32);
        const hash = await passwordHash(password, salt);
        // New registrations are always ordinary users. Promote the owner manually
        // from the private D1 console after confirming the account email.
        await env.DB.prepare("INSERT INTO users (id,email,display_name,password_hash,password_salt,role) VALUES (?,?,?,?,?,'user')")
          .bind(id, email, displayName, hash, salt).run();
        const token = await createSession(env.DB, id);
        return json({ token, user: { id, email, displayName, role: "user" } }, 201, origin);
      }

      if (url.pathname === "/api/auth/login" && request.method === "POST") {
        const data = await body(request);
        const email = String(data?.email || "").trim().toLowerCase();
        const password = String(data?.password || "");
        const user = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
        if (!user || user.is_blocked) return fail("Email or password is incorrect, or the account is unavailable.", 401, origin);
        const candidate = await passwordHash(password, user.password_salt);
        if (candidate !== user.password_hash) return fail("Email or password is incorrect.", 401, origin);
        const token = await createSession(env.DB, user.id);
        return json({ token, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } }, 200, origin);
      }

      if (url.pathname === "/api/auth/logout" && request.method === "POST") {
        const header = request.headers.get("authorization") || "";
        const token = header.startsWith("Bearer ") ? header.slice(7) : "";
        if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
        return json({ ok: true }, 200, origin);
      }

      const user = await auth(request, env);
      if (!user) return fail("Please sign in first.", 401, origin);
      if (user.is_blocked) return fail("This account is blocked.", 403, origin);

      if (url.pathname === "/api/auth/me" && request.method === "GET") {
        return json({ user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } }, 200, origin);
      }

      if (url.pathname === "/api/chat" && request.method === "POST") {
        const data = await body(request);
        const message = String(data?.message || "").trim();
        if (!message || message.length > 4000) return fail("Message must be between 1 and 4000 characters.", 400, origin);
        await env.DB.prepare("INSERT INTO chat_messages (id,user_id,role,content) VALUES (?,?,?,?)")
          .bind(crypto.randomUUID(), user.id, "user", message).run();
        const history = await env.DB.prepare("SELECT role,content FROM chat_messages WHERE user_id=? ORDER BY created_at DESC LIMIT 12")
          .bind(user.id).all();
        const messages = (history.results || []).reverse().map(row => ({ role: row.role, content: row.content }));
        let result;
        try {
          result = await env.AI.run(env.CHAT_MODEL || CHAT_MODEL_DEFAULT, { messages });
        } catch {
          return fail("AI chat is temporarily unavailable. Check the Workers AI binding and account usage.", 503, origin);
        }
        const answer = String(result?.response || result?.choices?.[0]?.message?.content || result?.output || "").trim();
        if (!answer) return fail("The AI model returned an empty response. Try again.", 502, origin);
        await env.DB.prepare("INSERT INTO chat_messages (id,user_id,role,content) VALUES (?,?,?,?)")
          .bind(crypto.randomUUID(), user.id, "assistant", answer).run();
        return json({ answer }, 200, origin);
      }

      if (url.pathname === "/api/image" && request.method === "POST") {
        const data = await body(request);
        const prompt = String(data?.prompt || "").trim();
        const style = String(data?.style || "Photorealistic").slice(0, 40);
        const ratio = String(data?.aspectRatio || "1:1 Square");
        if (!prompt || prompt.length > 1200) return fail("Prompt must be between 1 and 1200 characters.", 400, origin);
        const dayKey = todayIndia();
        const generationId = crypto.randomUUID();
        try {
          await env.DB.prepare("INSERT INTO generations (id,user_id,prompt,style,aspect_ratio,day_key,status) VALUES (?,?,?,?,?,?,?)")
            .bind(generationId, user.id, prompt, style, ratio, dayKey, "pending").run();
        } catch (error) {
          if (String(error).toLowerCase().includes("daily image limit")) return fail("Daily limit reached: 10 images per user in India time.", 429, origin);
          throw error;
        }
        try {
          const dims = imageDimensions(ratio);
          const result = await env.AI.run(env.IMAGE_MODEL || IMAGE_MODEL_DEFAULT, {
            prompt: style + " style. " + prompt,
            width: dims.width,
            height: dims.height
          });
          const imageBytes = result?.image;
          if (!imageBytes) throw new Error("No image returned");
          const base64 = bytesToBase64(new Uint8Array(imageBytes));
          await env.DB.prepare("UPDATE generations SET status='completed' WHERE id=?").bind(generationId).run();
          return json({ image: "data:image/png;base64," + base64, remaining: await remainingImages(env.DB, user.id, dayKey) }, 200, origin);
        } catch {
          await env.DB.prepare("UPDATE generations SET status='failed' WHERE id=?").bind(generationId).run();
          return fail("Image generation failed. Check Workers AI availability and try again.", 502, origin);
        }
      }

      if (url.pathname === "/api/usage" && request.method === "GET") {
        const remaining = await remainingImages(env.DB, user.id, todayIndia());
        return json({ imageLimit: 10, remaining }, 200, origin);
      }

      if (url.pathname === "/api/admin/users" && request.method === "GET") {
        if (!["owner", "staff"].includes(user.role)) return fail("Admin access required.", 403, origin);
        const rows = await env.DB.prepare("SELECT id,email,display_name,role,is_blocked,created_at FROM users ORDER BY created_at DESC LIMIT 100").all();
        return json({ users: rows.results || [] }, 200, origin);
      }

      if (url.pathname.startsWith("/api/admin/users/") && request.method === "PATCH") {
        if (user.role !== "owner") return fail("Only the owner can change account access.", 403, origin);
        const targetId = url.pathname.split("/").pop();
        const data = await body(request);
        if (targetId === user.id) return fail("You cannot block your own owner account.", 400, origin);
        const blocked = data?.blocked === true ? 1 : data?.blocked === false ? 0 : null;
        if (blocked === null) return fail("Send blocked: true or false.", 400, origin);
        await env.DB.prepare("UPDATE users SET is_blocked=? WHERE id=? AND role!='owner'").bind(blocked, targetId).run();
        return json({ ok: true }, 200, origin);
      }

      return fail("Route not found.", 404, origin);
    } catch (error) {
      console.error("GODGEN AI request failed:", error?.stack || error?.message || String(error));
      return fail("Server error. The request failed. Please retry; if it continues, contact the owner with the error time.", 500, origin);
    }
  }
};

async function remainingImages(db, userId, dayKey) {
  const row = await db.prepare("SELECT COUNT(*) AS used FROM generations WHERE user_id=? AND day_key=? AND status IN ('pending','completed')")
    .bind(userId, dayKey).first();
  return Math.max(0, 10 - Number(row?.used || 0));
}
