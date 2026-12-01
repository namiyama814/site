import { Hono } from "hono";
import {bodyLimit} from "hono/body-limit";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { WebAuthnCredential } from "@simplewebauthn/server";
import { contentSchema } from "@portfolio/content";
import {
  token,
  hash,
  equal,
  encrypt,
  decrypt,
  newTotp,
  verifyTotp,
} from "./crypto";
type Bindings = Env & { SETUP_SECRET: string; ENCRYPTION_SECRET: string };
const app = new Hono<{
  Bindings: Bindings;
  Variables: { session: { id: string; csrf: string } };
}>();
function fail(status: 400 | 401 | 403 | 409 | 429, message: string): never {
  throw new HTTPException(status, { message });
}
const now = () => Math.floor(Date.now() / 1000);
app.use('/api/*', bodyLimit({maxSize:2_000_000,onError:c=>c.json({error:'データが大きすぎます'},413)}));
app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  if (c.req.method !== "GET") {
    if (c.req.header("Origin") !== c.env.ADMIN_ORIGIN)
      fail(403, "Originが一致しません");
    if (!c.req.header("Content-Type")?.startsWith("application/json"))
      fail(400, "JSONが必要です");
  }
  if (c.req.path.startsWith("/api/auth/")) {
    const key = `auth:${c.req.header("CF-Connecting-IP") ?? "local"}`;
    const r = await c.env.DB.prepare(
      "INSERT INTO attempts(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<? THEN 1 ELSE count+1 END, expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING count",
    )
      .bind(key, now() + 300, now(), now())
      .first<{ count: number }>();
    if (r && r.count > 40) fail(429, "しばらく待って再試行してください");
  }
  await next();
});
async function ticket(db: Env["DB"], kind: string, data: unknown) {
  const id = token();
  await db
    .prepare("INSERT INTO tickets VALUES(?,?,?,?)")
    .bind(await hash(id), kind, JSON.stringify(data), now() + 300)
    .run();
  return id;
}
async function take(db: Env["DB"], id: string, kind: string) {
  const row = await db
    .prepare(
      "DELETE FROM tickets WHERE id=? AND kind=? AND expires>? RETURNING data",
    )
    .bind(await hash(id), kind, now())
    .first<{ data: string }>();
  if (!row) fail(401, "認証が期限切れです。最初からやり直してください");
  return JSON.parse(row.data);
}
async function owner(db: Env["DB"]) {
  return db
    .prepare("SELECT * FROM owner WHERE id=1")
    .first<{ totp: string; last_step: number }>();
}
async function credentials(db: Env["DB"]) {
  const rows = await db
    .prepare("SELECT data FROM credentials")
    .all<{ data: string }>();
  return rows.results.map((r) => JSON.parse(r.data) as WebAuthnCredential);
}
const pack = (v: WebAuthnCredential) =>
  JSON.stringify({ ...v, publicKey: Array.from(v.publicKey) });
const unpack = (v: WebAuthnCredential) => ({
  ...v,
  publicKey: new Uint8Array(v.publicKey),
});
app.get("/api/status", async (c) =>
  c.json({ initialized: !!(await owner(c.env.DB)) }),
);
app.post("/api/auth/register/options", async (c) => {
  const body = await c.req.json();
  const exists = await owner(c.env.DB);
  let kind = "setup";
  if (exists) {
    await requireSession(c);
    kind = "add";
  } else if (
    !c.env.SETUP_SECRET ||
    !(await equal(String(body.secret ?? ""), c.env.SETUP_SECRET))
  )
    fail(403, "セットアップキーが違います");
  const opts = await generateRegistrationOptions({
    rpName: "namiyama admin",
    rpID: c.env.RP_ID,
    userName: "namiyama",
    attestationType: "none",
    excludeCredentials: (await credentials(c.env.DB)).map((v) => ({
      id: v.id,
    })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  return c.json({
    options: opts,
    ticket: await ticket(c.env.DB, kind, { challenge: opts.challenge }),
  });
});
app.post("/api/auth/register/verify", async (c) => {
  const body = await c.req.json();
  const exists = await owner(c.env.DB);
  if (exists) await requireSession(c);
  const data = await take(c.env.DB, body.ticket, exists ? "add" : "setup");
  const verification = await verifyRegistrationResponse({
    response: body.response,
    expectedChallenge: data.challenge,
    expectedOrigin: c.env.ADMIN_ORIGIN,
    expectedRPID: c.env.RP_ID,
    requireUserVerification: true,
  });
  if (!verification.verified || !verification.registrationInfo)
    fail(401, "パスキーを検証できません");
  const cred = verification.registrationInfo.credential;
  if (exists) {
    await c.env.DB.prepare("INSERT INTO credentials VALUES(?,?)")
      .bind(cred.id, pack(cred))
      .run();
    return c.json({ added: true });
  }
  const secret = newTotp();
  const encrypted = await encrypt(secret, c.env.ENCRYPTION_SECRET);
  return c.json({
    ticket: await ticket(c.env.DB, "totp-setup", {
      credential: JSON.parse(pack(cred)),
      totp: encrypted,
    }),
    uri: `otpauth://totp/namiyama:admin?secret=${secret}&issuer=namiyama&algorithm=SHA1&digits=6&period=30`,
    secret,
  });
});
app.post("/api/auth/setup/finish", async (c) => {
  if (await owner(c.env.DB)) fail(409, "登録済みです");
  const body = await c.req.json();
  const data = await take(c.env.DB, body.ticket, "totp-setup");
  const step = await verifyTotp(
    await decrypt(data.totp, c.env.ENCRYPTION_SECRET),
    String(body.code),
  );
  if (step < 0) fail(401, "コードが違います。登録をやり直してください");
  const codes = Array.from({ length: 10 }, () => token().replaceAll("-", "").slice(0, 32));
  const statements = [
    c.env.DB.prepare("INSERT INTO owner VALUES(1,?,?)").bind(data.totp, step),
    c.env.DB.prepare("INSERT INTO credentials VALUES(?,?)").bind(
      data.credential.id,
      JSON.stringify(data.credential),
    ),
    ...(await Promise.all(
      codes.map(async (code) =>
        c.env.DB.prepare("INSERT INTO recovery VALUES(?)").bind(
          await hash(code),
        ),
      ),
    )),
  ];
  await c.env.DB.batch(statements);
  return c.json({ codes });
});
app.post("/api/auth/login/options", async (c) => {
  const opts = await generateAuthenticationOptions({
    rpID: c.env.RP_ID,
    userVerification: "required",
    allowCredentials: (await credentials(c.env.DB)).map((v) => ({
      id: v.id,
      transports: v.transports,
    })),
  });
  return c.json({
    options: opts,
    ticket: await ticket(c.env.DB, "login", { challenge: opts.challenge }),
  });
});
app.post("/api/auth/login/verify", async (c) => {
  const body = await c.req.json();
  const data = await take(c.env.DB, body.ticket, "login");
  const cred = (await credentials(c.env.DB)).find(
    (v) => v.id === body.response.id,
  );
  if (!cred) fail(401, "パスキーが一致しません");
  const result = await verifyAuthenticationResponse({
    response: body.response,
    expectedChallenge: data.challenge,
    expectedOrigin: c.env.ADMIN_ORIGIN,
    expectedRPID: c.env.RP_ID,
    credential: unpack(cred),
    requireUserVerification: true,
  });
  if (!result.verified) fail(401, "認証できません");
  await c.env.DB.prepare("UPDATE credentials SET data=? WHERE id=?")
    .bind(
      pack({ ...unpack(cred), counter: result.authenticationInfo.newCounter }),
      cred.id,
    )
    .run();
  return c.json({ ticket: await ticket(c.env.DB, "mfa", {}) });
});
app.post("/api/auth/mfa", async (c) => {
  const body = await c.req.json();
  if (!body.recovery) await take(c.env.DB, body.ticket, "mfa");
  const o = await owner(c.env.DB);
  if (!o) fail(401, "未登録です");
  let recovered = false;
  if (body.recovery) {
    const r = await c.env.DB.prepare(
      "DELETE FROM recovery WHERE hash=? RETURNING hash",
    )
      .bind(await hash(String(body.code)))
      .first();
    if (!r) fail(401, "回復コードが違います");
    await c.env.DB.prepare("DELETE FROM sessions").run();
    recovered = true;
  } else {
    const step = await verifyTotp(
      await decrypt(o.totp, c.env.ENCRYPTION_SECRET),
      String(body.code),
      o.last_step,
    );
    if (step < 0) fail(401, "コードが違うか使用済みです");
    const r = await c.env.DB.prepare(
      "UPDATE owner SET last_step=? WHERE id=1 AND last_step<?",
    )
      .bind(step, step)
      .run();
    if (!r.meta.changes) fail(401, "使用済みのコードです");
  }
  const id = token(),
    csrf = token();
  await c.env.DB.prepare("INSERT INTO sessions VALUES(?,?,?)")
    .bind(await hash(id), csrf, now() + 28800)
    .run();
  setCookie(c, "admin_session", id, {
    httpOnly: true,
    secure: new URL(c.env.ADMIN_ORIGIN).protocol === "https:",
    sameSite: "Strict",
    path: "/",
    maxAge: 28800,
  });
  return c.json({ csrf, recovered });
});
import type { Context } from "hono";
async function requireSession(
  c: Context<{
    Bindings: Bindings;
    Variables: { session: { id: string; csrf: string } };
  }>,
) {
  const id = getCookie(c, "admin_session");
  if (!id) fail(401, "ログインしてください");
  const session = await c.env.DB.prepare(
    "SELECT id,csrf FROM sessions WHERE id=? AND expires>?",
  )
    .bind(await hash(id), now())
    .first<{ id: string; csrf: string }>();
  if (!session) fail(401, "ログインしてください");
  if (
    c.req.method !== "GET" &&
    !(await equal(c.req.header("X-CSRF-Token") ?? "", session.csrf))
  )
    fail(403, "画面を更新してください");
  c.set("session", session);
  return session;
}
app.use("/api/manage/*", async (c, next) => {
  await requireSession(c);
  await next();
});
app.get("/api/manage/session", (c) => c.json({ csrf: c.get("session").csrf }));
app.post("/api/manage/logout", async (c) => {
  await c.env.DB.prepare("DELETE FROM sessions WHERE id=?")
    .bind(c.get("session").id)
    .run();
  deleteCookie(c, "admin_session", { path: "/" });
  return c.json({ ok: true });
});
app.post("/api/manage/totp/options", async (c) => {
  const secret = newTotp();
  return c.json({
    ticket: await ticket(c.env.DB, "totp-reset", {
      totp: await encrypt(secret, c.env.ENCRYPTION_SECRET),
    }),
    secret,
    uri: `otpauth://totp/namiyama:admin?secret=${secret}&issuer=namiyama&algorithm=SHA1&digits=6&period=30`,
  });
});
app.post("/api/manage/totp/finish", async (c) => {
  const body = await c.req.json();
  const data = await take(c.env.DB, body.ticket, "totp-reset");
  const step = await verifyTotp(
    await decrypt(data.totp, c.env.ENCRYPTION_SECRET),
    String(body.code),
  );
  if (step < 0) fail(401, "コードが違います。やり直してください");
  const codes = Array.from({ length: 10 }, () => token().replaceAll("-", "").slice(0, 32));
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE owner SET totp=?,last_step=? WHERE id=1").bind(
      data.totp,
      step,
    ),
    c.env.DB.prepare("DELETE FROM recovery"),
    ...(await Promise.all(
      codes.map(async (code) =>
        c.env.DB.prepare("INSERT INTO recovery VALUES(?)").bind(
          await hash(code),
        ),
      ),
    )),
  ]);
  return c.json({ codes });
});
app.get("/api/manage/content", async (c) => {
  const row = await c.env.DB.prepare("SELECT * FROM content WHERE id=1").first<{
    draft: string;
    published: string;
    version: number;
    published_version: number;
  }>();
  if (!row)
    throw new HTTPException(503, { message: "初期データを投入してください" });
  return c.json({
    ...row,
    draft: JSON.parse(row.draft),
    published: JSON.parse(row.published),
  });
});
app.put("/api/manage/content", async (c) => {
  const body = await c.req.json();
  const parsed = contentSchema.safeParse(body.content);
  if (!parsed.success)
    fail(
      400,
      parsed.error.issues
        .map((v) => `${v.path.join(".")}: ${v.message}`)
        .join("\n"),
    );
  const previous = await c.env.DB.prepare('SELECT draft FROM content WHERE id=1 AND version=?').bind(body.version).first<{draft:string}>();
  if (!previous) fail(409, '別の画面で更新されました。再読み込みしてください');
  const old = contentSchema.parse(JSON.parse(previous.draft));
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date()).replaceAll('-','.');
  parsed.data.activities = parsed.data.activities.map(item => {
    const unchanged = old.activities.find(a => a.title===item.title && a.type===item.type && (a.details??'')===(item.details??''));
    return {...item,date:unchanged?.date ?? today};
  });
  const row = await c.env.DB.prepare(
    "UPDATE content SET draft=?,version=version+1 WHERE id=1 AND version=? RETURNING version",
  )
    .bind(JSON.stringify(parsed.data), body.version)
    .first<{ version: number }>();
  if (!row) fail(409, "別の画面で更新されました。再読み込みしてください");
  return c.json(row);
});
app.post("/api/manage/publish", async (c) => {
  const body = await c.req.json();
  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO history(content,published_at) SELECT draft,? FROM content WHERE id=1 AND version=?",
    ).bind(now(), body.version),
    c.env.DB.prepare(
      "UPDATE content SET published=draft,published_version=version WHERE id=1 AND version=?",
    ).bind(body.version),
  ]);
  if (!results[1].meta.changes)
    fail(409, "下書きが更新されました。再読み込みしてください");
  return c.json({ ok: true });
});
app.onError((err, c) => {
  if (err instanceof HTTPException)
    return c.json({ error: err.message }, err.status);
  console.error(JSON.stringify({ event: "api_error", message: err.name }));
  return c.json({ error: "処理に失敗しました。再試行してください" }, 500);
});
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
export default app;
