
import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";
import path from "node:path";
import crypto from "node:crypto";
import pg from "pg";
import rateLimit from "express-rate-limit";

dotenv.config();

const app = express();
app.use(express.json({ limit: "12mb" }));

const publicDir = path.resolve("public");

app.use((req, res, next) => {
  if (["/server.js", "/package.json", "/README.md", "/.gitignore"].includes(req.path)) {
    return res.sendStatus(404);
  }
  next();
});

app.use(express.static(publicDir, { dotfiles: "deny", index: "index.html" }));
app.get("/", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

const PORT = Number(process.env.PORT || 3000);

// Gemini مجاني كأساسي وGroq مجاني كاحتياطي
const geminiKey = process.env.GEMINI_API_KEY || "";
const groqKey = process.env.GROQ_API_KEY || "";
const geminiModel = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const groqModel = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const groqClient = groqKey
  ? new OpenAI({
      apiKey: groqKey,
      baseURL: "https://api.groq.com/openai/v1"
    })
  : null;

const systemPrompt = `أنت رفيق، مساعد شخصي مصري ودود وعملي، تتحدث باللهجة المصرية الطبيعية.
كن صريحاً بشأن عدم اليقين ولا تخترع معلومات أو ذكريات.
لا تدّعِ أنك نفذت إجراءً داخل التطبيق.
اقترح الخطوات بوضوح، واسأل سؤالاً واحداً فقط إذا كانت هناك معلومة أساسية ناقصة.
لا تحفظ أو تعدّل أو تحذف مهاماً أو ميزانيات أو مواعيد بنفسك؛ التطبيق يتطلب موافقة المستخدم قبل أي تغيير.
فرّق بين الرأي والمعلومة المؤكدة.
كن مختصراً عندما يكون السؤال بسيطاً، ومتعمقاً عند التحليل.`;

function isComplex(message) {
  return String(message || "").length > 420 ||
    /(قارن|حلل|حلّل|قرار|استثمار|خطة|مخاطر|جدوى|مفاضلة|بالتفصيل|تحليل|مشروع|مشكلة معقدة|أفضل اختيار|أنسب بديل)/i.test(message);
}

// قاعدة البيانات والمزامنة المشفرة
const authSecret = process.env.AUTH_SECRET || "";
const databaseUrl = process.env.DATABASE_URL || "";

if (!databaseUrl) {
  console.warn("DATABASE_URL is not configured; encrypted sync unavailable.");
}

const pool = databaseUrl
  ? new pg.Pool({
      connectionString: databaseUrl,
      ssl: process.env.PGSSL === "disable"
        ? false
        : { rejectUnauthorized: false },
      max: 5
    })
  : null;

const scrypt = (password, salt) =>
  crypto.scryptSync(password, salt, 64).toString("hex");

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "محاولات كتير في وقت قصير. جرّب بعد 15 دقيقة." }
});

async function ensureVaultTable() {
  if (!pool) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rafeeq_vaults (
      email TEXT PRIMARY KEY,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      ciphertext TEXT,
      iv TEXT,
      updated_at TIMESTAMPTZ
    )
  `);
}

function issueToken(email) {
  const payload = Buffer.from(JSON.stringify({
    email,
    exp: Date.now() + 7 * 86400000
  })).toString("base64url");

  const sig = crypto
    .createHmac("sha256", authSecret)
    .update(payload)
    .digest("base64url");

  return payload + "." + sig;
}

function auth(req, res, next) {
  try {
    if (!authSecret) throw Error();

    const [payload, sig] = String(req.headers.authorization || "")
      .replace(/^Bearer /, "")
      .split(".");

    const expected = crypto
      .createHmac("sha256", authSecret)
      .update(payload)
      .digest();

    const actual = Buffer.from(sig, "base64url");

    if (
      actual.length !== expected.length ||
      !crypto.timingSafeEqual(actual, expected)
    ) throw Error();

    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString()
    );

    if (data.exp < Date.now() || typeof data.email !== "string") {
      throw Error();
    }

    req.userEmail = data.email;
    next();
  } catch {
    return res.status(401).json({
      error: "جلسة الدخول غير صالحة. سجّل الدخول مرة أخرى."
    });
  }
}

function syncReady(res) {
  if (!pool || !authSecret) {
    res.status(503).json({
      error: "المزامنة غير مهيأة على الخادم بعد."
    });
    return false;
  }
  return true;
}

app.post("/api/vault/register", loginLimiter, async (req, res) => {
  try {
    if (!syncReady(res)) return;

    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12) {
      return res.status(400).json({
        error: "استخدم بريدًا صحيحًا وكلمة مرور لا تقل عن 12 حرفًا."
      });
    }

    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = scrypt(password, salt);

    try {
      await pool.query(
        "INSERT INTO rafeeq_vaults(email,salt,password_hash) VALUES($1,$2,$3)",
        [email, salt, passwordHash]
      );
    } catch (e) {
      if (e.code === "23505") {
        return res.status(409).json({
          error: "الحساب موجود بالفعل. استخدم تسجيل الدخول."
        });
      }
      throw e;
    }

    res.json({ token: issueToken(email), salt });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "تعذر إنشاء الحساب." });
  }
});

app.post("/api/vault/login", loginLimiter, async (req, res) => {
  try {
    if (!syncReady(res)) return;

    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    const result = await pool.query(
      "SELECT salt,password_hash FROM rafeeq_vaults WHERE email=$1",
      [email]
    );

    const u = result.rows[0];

    if (!u) {
      return res.status(401).json({
        error: "البريد أو كلمة المرور غير صحيحة."
      });
    }

    const actual = Buffer.from(scrypt(password, u.salt));
    const expected = Buffer.from(u.password_hash);

    if (
      actual.length !== expected.length ||
      !crypto.timingSafeEqual(actual, expected)
    ) {
      return res.status(401).json({
        error: "البريد أو كلمة المرور غير صحيحة."
      });
    }

    res.json({ token: issueToken(email), salt: u.salt });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "تعذر تسجيل الدخول." });
  }
});

app.get("/api/vault", auth, async (req, res) => {
  try {
    if (!syncReady(res)) return;

    const r = await pool.query(
      "SELECT ciphertext,iv,updated_at FROM rafeeq_vaults WHERE email=$1",
      [req.userEmail]
    );

    if (!r.rowCount) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }

    const u = r.rows[0];

    res.json({
      ciphertext: u.ciphertext,
      iv: u.iv,
      updatedAt: u.updated_at
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "تعذر قراءة النسخة المشفرة." });
  }
});

app.put("/api/vault", auth, async (req, res) => {
  try {
    if (!syncReady(res)) return;

    const { ciphertext, iv } = req.body || {};

    if (
      typeof ciphertext !== "string" ||
      ciphertext.length > 10000000 ||
      typeof iv !== "string"
    ) {
      return res.status(400).json({
        error: "بيانات النسخة المشفرة غير صالحة."
      });
    }

    const r = await pool.query(
      `UPDATE rafeeq_vaults
       SET ciphertext=$1,iv=$2,updated_at=NOW()
       WHERE email=$3 RETURNING updated_at`,
      [ciphertext, iv, req.userEmail]
    );

    if (!r.rowCount) {
      return res.status(404).json({ error: "الحساب غير موجود." });
    }

    res.json({ updatedAt: r.rows[0].updated_at });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "تعذر حفظ النسخة المشفرة." });
  }
});

// حالة خدمات الذكاء الاصطناعي
app.get("/api/status", (_req, res) => {
  res.json({
    configured: Boolean(geminiKey || groqClient),
    geminiReady: Boolean(geminiKey),
    groqReady: Boolean(groqClient),
    primary: geminiKey
      ? "Gemini"
      : groqClient
        ? "Groq"
        : "غير متصل",
    freeOnly: true
  });
});

// Gemini API
async function askGemini(message, history) {
  const contents = [
    ...history.map(x => ({
      role: x.role === "assistant" ? "model" : "user",
      parts: [{ text: x.content.slice(0, 4000) }]
    })),
    {
      role: "user",
      parts: [{ text: message }]
    }
  ];

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents,
        generationConfig: {
          maxOutputTokens: 900,
          temperature: 0.7
        }
      }),
      signal: AbortSignal.timeout(30000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error?.message || `Gemini HTTP ${response.status}`);
  }

  const reply = (data.candidates?.[0]?.content?.parts || [])
    .map(p => p.text || "")
    .join("")
    .trim();

  if (!reply) throw new Error("Gemini returned an empty response");

  return reply;
}

// Groq API - احتياطي مجاني
async function askGroq(message, history) {
  const messages = [
    { role: "system", content: systemPrompt },
    ...history.map(x => ({
      role: x.role,
      content: x.content.slice(0, 4000)
    })),
    { role: "user", content: message }
  ];

  const result = await groqClient.chat.completions.create({
    model: groqModel,
    messages,
    max_tokens: 900,
    temperature: 0.7
  }, { timeout: 30000 });

  return result.choices?.[0]?.message?.content?.trim() || "";
}

// المحادثة: Gemini أولاً ثم Groq عند التعذر
app.post("/api/chat", async (req, res) => {
  if (!geminiKey && !groqClient) {
    return res.status(503).json({
      error: "أضف مفتاح Gemini المجاني في إعدادات Vercel لتشغيل المحادثة الذكية."
    });
  }

  const message = String(req.body?.message || "").trim();

  if (!message || message.length > 12000) {
    return res.status(400).json({
      error: "الرسالة فارغة أو طويلة جداً."
    });
  }

  const history = Array.isArray(req.body?.history)
    ? req.body.history.slice(-12).filter(
        x =>
          ["user", "assistant"].includes(x.role) &&
          typeof x.content === "string"
      )
    : [];

  let geminiError = null;

  if (geminiKey) {
    try {
      const reply = await askGemini(message, history);

      return res.json({
        reply,
        route: isComplex(message) ? "strong" : "economy",
        provider: "Gemini",
        freeOnly: true
      });
    } catch (error) {
      geminiError = error;
      console.warn(
        "Gemini unavailable; trying Groq fallback:",
        error?.message || error
      );
    }
  }

  if (groqClient) {
    try {
      const reply = await askGroq(message, history);

      if (!reply) throw new Error("Groq returned an empty response");

      return res.json({
        reply,
        route: isComplex(message) ? "strong" : "economy",
        provider: "Groq",
        freeOnly: true
      });
    } catch (error) {
      console.error("Groq request failed:", error?.message || error);

      return res.status(502).json({
        error: "الحصص المجانية غير متاحة حاليًا. جرّب لاحقًا؛ لن يتم استخدام أي خدمة مدفوعة."
      });
    }
  }

  console.error("Gemini failed:", geminiError?.message || geminiError);

  return res.status(502).json({
    error: "حصة Gemini المجانية غير متاحة حاليًا. جرّب لاحقًا."
  });
});

ensureVaultTable()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Rafeeq server listening on ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
