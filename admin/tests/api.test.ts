import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { beforeEach, afterEach, it, expect } from "vitest";
import app from "../server/index";
import { hash } from "../server/crypto";
let sqlite: DatabaseSync;
const data = {
  name: "old",
  initials: "N",
  description: "",
  bio: [],
  skills: [],
  projects: [],
  activities: [],
  links: [],
};
function prepare(sql: string) {
  let values: unknown[] = [];
  const statement = {
    bind(...v: unknown[]) {
      values = v;
      return statement;
    },
    async first() {
      return sqlite.prepare(sql).get(...(values as [])) ?? null;
    },
    async all() {
      return { results: sqlite.prepare(sql).all(...(values as [])) };
    },
    async run() {
      const r = sqlite.prepare(sql).run(...(values as []));
      return { meta: { changes: Number(r.changes) } };
    },
  };
  return statement;
}
const db = {
  prepare,
  async batch(statements: ReturnType<typeof prepare>[]) {
    sqlite.exec("BEGIN");
    try {
      const r = await Promise.all(statements.map((s) => s.run()));
      sqlite.exec("COMMIT");
      return r;
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};
const env = {
  DB: db,
  ADMIN_ORIGIN: "http://localhost:5173",
  RP_ID: "localhost",
  SETUP_SECRET: "test",
  ENCRYPTION_SECRET: "test",
  ASSETS: { fetch: () => new Response("asset") },
};
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  auth = true,
  origin = "http://localhost:5173",
) {
  return app.request(
    "https://admin.test/api/" + path,
    {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(auth
          ? { Cookie: "admin_session=test", "X-CSRF-Token": "csrf" }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env as never,
  );
}
beforeEach(async () => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(
    readFileSync(
      new URL("../migrations/0001_initial.sql", import.meta.url),
      "utf8",
    ),
  );
  sqlite
    .prepare("INSERT INTO sessions VALUES(?,?,?)")
    .run(await hash("test"), "csrf", Math.floor(Date.now() / 1000) + 300);
  sqlite
    .prepare("INSERT INTO content VALUES(1,?,?,1,1)")
    .run(JSON.stringify(data), JSON.stringify(data));
});
afterEach(() => sqlite.close());
it("requires a completed session", async () => {
  expect(
    (await request("manage/content", "GET", undefined, false)).status,
  ).toBe(401);
});
it("rejects cross-origin writes", async () => {
  expect(
    (
      await request(
        "manage/publish",
        "POST",
        { version: 1 },
        true,
        "https://evil.test",
      )
    ).status,
  ).toBe(403);
});
it("rejects missing CSRF", async () => {
  const r = await app.request(
    "https://admin.test/api/manage/publish",
    {
      method: "POST",
      headers: {
        Origin: env.ADMIN_ORIGIN,
        "Content-Type": "application/json",
        Cookie: "admin_session=test",
      },
      body: '{"version":1}',
    },
    env as never,
  );
  expect(r.status).toBe(403);
});
it("keeps drafts private until publish and detects stale writes", async () => {
  const draft = { ...data, name: "new" };
  expect(
    (await request("manage/content", "PUT", { content: draft, version: 1 }))
      .status,
  ).toBe(200);
  let r = await (await request("manage/content")).json();
  expect(r.published.name).toBe("old");
  expect(r.draft.name).toBe("new");
  expect(
    (await request("manage/content", "PUT", { content: data, version: 1 }))
      .status,
  ).toBe(409);
  expect((await request("manage/publish", "POST", { version: 1 })).status).toBe(
    409,
  );
  expect((await request("manage/publish", "POST", { version: 2 })).status).toBe(
    200,
  );
  r = await (await request("manage/content")).json();
  expect(r.published.name).toBe("new");
  expect(sqlite.prepare("SELECT count(*) n FROM history").get()?.n).toBe(1);
});
it("logout invalidates the session", async () => {
  expect((await request("manage/logout", "POST", {})).status).toBe(200);
  expect((await request("manage/content")).status).toBe(401);
});
it("registers a software passkey, completes TOTP, and rejects replayed tickets", async () => {
  const { generateKeyPairSync, sign, createHash } = await import("node:crypto");
  const { totp } = await import("../server/crypto");
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = publicKey.export({ format: "jwk" });
  const b64 = (v: Uint8Array) => Buffer.from(v).toString("base64url");
  function cbor(v: unknown): Buffer {
    const head = (major: number, n: number) =>
      n < 24
        ? Buffer.from([(major << 5) | n])
        : n < 256
          ? Buffer.from([(major << 5) | 24, n])
          : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
    if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
    if (typeof v === "string") {
      const b = Buffer.from(v);
      return Buffer.concat([head(3, b.length), b]);
    }
    if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
    if (v instanceof Map)
      return Buffer.concat([
        head(5, v.size),
        ...Array.from(v, ([k, x]) => Buffer.concat([cbor(k), cbor(x)])),
      ]);
    throw Error("Unsupported CBOR");
  }
  const start = await (
    await request("auth/register/options", "POST", { secret: "test" }, false)
  ).json();
  const id = Buffer.from("test-credential-id");
  const rpHash = createHash("sha256").update("localhost").digest();
  const cose = cbor(
    new Map<number, unknown>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x!, "base64url")],
      [-3, Buffer.from(jwk.y!, "base64url")],
    ]),
  );
  const length = Buffer.alloc(2);
  length.writeUInt16BE(id.length);
  const authData = Buffer.concat([
    rpHash,
    Buffer.from([0x45]),
    Buffer.alloc(4),
    Buffer.alloc(16),
    length,
    id,
    cose,
  ]);
  const client = Buffer.from(
    JSON.stringify({
      type: "webauthn.create",
      challenge: start.options.challenge,
      origin: env.ADMIN_ORIGIN,
    }),
  );
  const response = {
    id: b64(id),
    rawId: b64(id),
    type: "public-key",
    response: {
      clientDataJSON: b64(client),
      attestationObject: b64(
        cbor(
          new Map<string, unknown>([
            ["fmt", "none"],
            ["attStmt", new Map()],
            ["authData", authData],
          ]),
        ),
      ),
      transports: ["internal"],
    },
    clientExtensionResults: {},
  };
  const verified = await request(
    "auth/register/verify",
    "POST",
    { ticket: start.ticket, response },
    false,
  );
  expect(verified.status).toBe(200);
  const setup = await verified.json();
  expect(
    (
      await request(
        "auth/register/verify",
        "POST",
        { ticket: start.ticket, response },
        false,
      )
    ).status,
  ).toBe(401);
  const finish = await request(
    "auth/setup/finish",
    "POST",
    {
      ticket: setup.ticket,
      code: await totp(setup.secret, Math.floor(Date.now() / 30000)),
    },
    false,
  );
  expect(finish.status).toBe(200);
  const recovery = await finish.json();
  expect(recovery.codes).toHaveLength(10);
  expect(
    (await request("auth/register/options", "POST", { secret: "test" }, false))
      .status,
  ).toBe(401);
  const login = await (
    await request("auth/login/options", "POST", {}, false)
  ).json();
  const loginClient = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: login.options.challenge,
      origin: env.ADMIN_ORIGIN,
    }),
  );
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(1);
  const loginData = Buffer.concat([rpHash, Buffer.from([5]), counter]);
  const signature = sign(
    "sha256",
    Buffer.concat([
      loginData,
      createHash("sha256").update(loginClient).digest(),
    ]),
    privateKey,
  );
  const loginResponse = {
    id: b64(id),
    rawId: b64(id),
    type: "public-key",
    response: {
      clientDataJSON: b64(loginClient),
      authenticatorData: b64(loginData),
      signature: b64(signature),
    },
    clientExtensionResults: {},
  };
  const checked = await request(
    "auth/login/verify",
    "POST",
    { ticket: login.ticket, response: loginResponse },
    false,
  );
  expect(checked.status).toBe(200);
  const mfa = await checked.json();
  expect(
    (await request("manage/content", "GET", undefined, false)).status,
  ).toBe(401);
  const completed = await request(
    "auth/mfa",
    "POST",
    { ticket: mfa.ticket, recovery: true, code: recovery.codes[0] },
    false,
  );
  expect(completed.status).toBe(200);
  expect(completed.headers.get("set-cookie")).toContain("HttpOnly");
  expect(
    (
      await request(
        "auth/mfa",
        "POST",
        { ticket: mfa.ticket, recovery: true, code: recovery.codes[0] },
        false,
      )
    ).status,
  ).toBe(401);
});
it('recovers without passkey or TOTP and rejects reused recovery codes',async()=>{
 sqlite.prepare('INSERT INTO owner VALUES(1,?,0)').run('unused');
 sqlite.prepare('INSERT INTO recovery VALUES(?)').run(await hash('standalone-recovery'));
 expect((await request('auth/mfa','POST',{recovery:true,code:'wrong'},false)).status).toBe(401);
 const result=await request('auth/mfa','POST',{recovery:true,code:'standalone-recovery'},false);
 expect(result.status).toBe(200);expect(result.headers.get('set-cookie')).toContain('HttpOnly');
 expect((await request('manage/content')).status).toBe(401);
 expect((await request('auth/mfa','POST',{recovery:true,code:'standalone-recovery'},false)).status).toBe(401);
});
