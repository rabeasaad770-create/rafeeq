import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";
import fs from "node:fs/promises";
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
const apiKey = process.env.OPENAI_API_KEY;
const economyModel = process.env.ECONOMY_MODEL || "";
const strongModel = process.env.STRONG_MODEL || "";
const monthlyLimitUsd = Number(process.env.MONTHLY_BUDGET_USD || 3);
const usageFile = process.env.USAGE_FILE || "./data/usage.json";
const client = apiKey ? new OpenAI({ apiKey }) : null;

const systemPrompt = `أنت رفيق، مساعد شخصي مصري ودود وعملي، تتحدث باللهجة المصرية الطبيعية.
كن صريحاً بشأن عدم اليقين ولا تخترع معلومات أو ذكريات. لا تدّعِ أنك نفذت إجراءً داخل التطبيق.
اقترح الخطوات بوضوح، واسأل سؤالاً واحداً فقط إذا كانت هناك معلومة أساسية ناقصة.
لا تحفظ أو تعدّل أو تحذف مهاماً أو ميزانيات أو مواعيد بنفسك؛ التطبيق يتطلب موافقة المستخدم قبل أي تغيير.
فرّق بين الرأي والمعلومة المؤكدة، واذكر متى تحتاج بيانات حديثة أو مصدراً.
كن مختصراً عندما يكون السؤال بسيطاً، ومتعمقاً عند التحليل.`;

function isComplex(message) {
  const s = String(message || "");
  return s.length > 420 ||
    /(قارن|حلل|حلّل|قرار|استثمار|خطة|مخاطر|جدوى|مفاضلة|بالتفصيل|تحليل|مشروع|مشكلة معقدة|أفضل اختيار|أنسب بديل)/i.test(s);
}
async function readUsage() {
  try { return JSON.parse(await fs.readFile(usageFile, "utf8")); }
  catch { return { month: new Date().toISOString().slice(0,7), spentUsd: 0, requests: 0 }; }
}
async function saveUsage(value) {
  await fs.mkdir(path.dirname(usageFile), { recursive: true });
  await fs.writeFile(usageFile, JSON.stringify(value, null, 2));
}

// Privacy-first sync: the database stores only client-encrypted vault ciphertext.
// Password verification data is salted and hashed; plaintext vault data never reaches this server.
const authSecret = process.env.AUTH_SECRET || "";
const databaseUrl = process.env.DATABASE_URL || "";
if (!databaseUrl) console.warn("DATABASE_URL is not configured; encrypted sync endpoints will be unavailable.");
const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, ssl: process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false }, max: 5 }) : null;
const scrypt = (password, salt) => crypto.scryptSync(password, salt, 64).toString("hex");
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: "محاولات كتير في وقت قصير. جرّب بعد 15 دقيقة." } });
async function ensureVaultTable() {
  if (!pool) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS rafeeq_vaults (
    email TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    ciphertext TEXT,
    iv TEXT,
    updated_at TIMESTAMPTZ
  )`);
}
function issueToken(email){const payload=Buffer.from(JSON.stringify({email,exp:Date.now()+7*86400000})).toString("base64url");const sig=crypto.createHmac("sha256",authSecret).update(payload).digest("base64url");return payload+"."+sig;}
function auth(req,res,next){try{if(!authSecret)throw Error();const [payload,sig]=String(req.headers.authorization||"").replace(/^Bearer /,"").split(".");const expected=crypto.createHmac("sha256",authSecret).update(payload).digest();const actual=Buffer.from(sig,"base64url");if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw Error();const data=JSON.parse(Buffer.from(payload,"base64url").toString());if(data.exp<Date.now()||typeof data.email!=="string")throw Error();req.userEmail=data.email;next();}catch{return res.status(401).json({error:"جلسة الدخول غير صالحة. سجّل الدخول مرة أخرى."});}}
function syncReady(res){if(!pool||!authSecret){res.status(503).json({error:"المزامنة غير مهيأة على الخادم بعد."});return false;}return true;}
app.post("/api/vault/register",loginLimiter,async(req,res)=>{try{if(!syncReady(res))return;const email=String(req.body?.email||"").trim().toLowerCase(),password=String(req.body?.password||"");if(!/^\S+@\S+\.\S+$/.test(email)||password.length<12)return res.status(400).json({error:"استخدم بريدًا صحيحًا وكلمة مرور لا تقل عن 12 حرفًا."});const salt=crypto.randomBytes(16).toString("hex"),passwordHash=scrypt(password,salt);try{await pool.query("INSERT INTO rafeeq_vaults(email,salt,password_hash) VALUES($1,$2,$3)",[email,salt,passwordHash]);}catch(e){if(e.code==="23505")return res.status(409).json({error:"الحساب موجود بالفعل. استخدم تسجيل الدخول."});throw e;}res.json({token:issueToken(email),salt});}catch(e){console.error(e);res.status(500).json({error:"تعذر إنشاء الحساب."});}});
app.post("/api/vault/login",loginLimiter,async(req,res)=>{try{if(!syncReady(res))return;const email=String(req.body?.email||"").trim().toLowerCase(),password=String(req.body?.password||"");const result=await pool.query("SELECT salt,password_hash FROM rafeeq_vaults WHERE email=$1",[email]);const u=result.rows[0];if(!u)return res.status(401).json({error:"البريد أو كلمة المرور غير صحيحة."});const actual=Buffer.from(scrypt(password,u.salt)),expected=Buffer.from(u.password_hash);if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))return res.status(401).json({error:"البريد أو كلمة المرور غير صحيحة."});res.json({token:issueToken(email),salt:u.salt});}catch(e){console.error(e);res.status(500).json({error:"تعذر تسجيل الدخول."});}});
app.get("/api/vault",auth,async(req,res)=>{try{if(!syncReady(res))return;const r=await pool.query("SELECT ciphertext,iv,updated_at FROM rafeeq_vaults WHERE email=$1",[req.userEmail]);if(!r.rowCount)return res.status(404).json({error:"الحساب غير موجود."});const u=r.rows[0];res.json({ciphertext:u.ciphertext,iv:u.iv,updatedAt:u.updated_at});}catch(e){console.error(e);res.status(500).json({error:"تعذر قراءة النسخة المشفرة."});}});
app.put("/api/vault",auth,async(req,res)=>{try{if(!syncReady(res))return;const {ciphertext,iv}=req.body||{};if(typeof ciphertext!=="string"||ciphertext.length>10_000_000||typeof iv!=="string")return res.status(400).json({error:"بيانات النسخة المشفرة غير صالحة."});const r=await pool.query("UPDATE rafeeq_vaults SET ciphertext=$1,iv=$2,updated_at=NOW() WHERE email=$3 RETURNING updated_at",[ciphertext,iv,req.userEmail]);if(!r.rowCount)return res.status(404).json({error:"الحساب غير موجود."});res.json({updatedAt:r.rows[0].updated_at});}catch(e){console.error(e);res.status(500).json({error:"تعذر حفظ النسخة المشفرة."});}});

app.get("/api/status", async (_req,res) => {
  const usage = await readUsage();
  res.json({
    configured: Boolean(client && economyModel && strongModel),
    economyReady: Boolean(economyModel), strongReady: Boolean(strongModel),
    month: usage.month, spentUsd: usage.spentUsd || 0,
    monthlyBudgetUsd: monthlyLimitUsd,
    note: "التكلفة تقديرية وتعتمد على أسعار النماذج المضبوطة في إعدادات الخادم."
  });
});
app.post("/api/chat", async (req,res) => {
  if (!client || !economyModel || !strongModel) {
    return res.status(503).json({ error: "خدمة الذكاء الاصطناعي غير مهيأة على الخادم بعد." });
  }
  const message = String(req.body?.message || "").trim();
  if (!message || message.length > 12000) return res.status(400).json({error:"الرسالة فارغة أو طويلة جداً."});
  try {
    let usage = await readUsage();
    const month = new Date().toISOString().slice(0,7);
    if (usage.month !== month) usage = { month, spentUsd: 0, requests: 0 };
    if ((usage.spentUsd || 0) >= monthlyLimitUsd) {
      return res.status(429).json({error:"وصلنا للسقف الشهري المحدد للتكلفة. أوقفنا طلبات الذكاء الاصطناعي لحماية ميزانيتك."});
    }
    const route = isComplex(message) ? "strong" : "economy";
    const model = route === "strong" ? strongModel : economyModel;
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
    const input = [
      ...history.filter(x => ["user","assistant"].includes(x.role) && typeof x.content === "string")
        .map(x => ({ role:x.role, content:x.content.slice(0,4000) })),
      { role:"user", content:message }
    ];
    const result = await client.responses.create({
      model, instructions:systemPrompt, input, max_output_tokens:900
    });
    const inRate = Number(route === "strong" ? process.env.STRONG_INPUT_USD_PER_MILLION : process.env.ECONOMY_INPUT_USD_PER_MILLION);
    const outRate = Number(route === "strong" ? process.env.STRONG_OUTPUT_USD_PER_MILLION : process.env.ECONOMY_OUTPUT_USD_PER_MILLION);
    const inTokens = result.usage?.input_tokens || 0;
    const outTokens = result.usage?.output_tokens || 0;
    const estimate = (Number.isFinite(inRate) && Number.isFinite(outRate))
      ? (inTokens*inRate + outTokens*outRate)/1_000_000 : 0;
    usage.spentUsd = Number((usage.spentUsd + estimate).toFixed(6));
    usage.requests = (usage.requests || 0) + 1;
    await saveUsage(usage);
    res.json({reply:result.output_text || "مش قادر أطلع رد واضح المرة دي.", route, model, usage:{inputTokens:inTokens,outputTokens:outTokens,estimatedUsd:estimate,monthSpentUsd:usage.spentUsd}});
  } catch (error) {
    console.error("AI request failed:", error?.message || error);
    res.status(502).json({error:"حصل خطأ أثناء الاتصال بالنموذج. مفيش تغيير حصل في بياناتك."});
  }
});
ensureVaultTable().then(() => {
  app.listen(PORT, "0.0.0.0", () => console.log(`Rafeeq server listening on ${PORT}`));
}).catch(error => {
  console.error("Database initialization failed:", error);
  process.exit(1);
});
