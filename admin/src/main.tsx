import {ContentEditor} from './ContentEditor';
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  startRegistration,
  startAuthentication,
} from "@simplewebauthn/browser";
import QRCode from "qrcode";
import { type Portfolio } from "@portfolio/content";
import "./style.css";
import type {
  generateRegistrationOptions,
  generateAuthenticationOptions,
} from "@simplewebauthn/server";
type Responses = {
  status: { initialized: boolean };
  "manage/session": { csrf: string };
  "manage/content": {
    draft: Portfolio;
    published: Portfolio;
    version: number;
    published_version: number;
  };
  "auth/register/options": {
    options: Awaited<ReturnType<typeof generateRegistrationOptions>>;
    ticket: string;
  };
  "auth/register/verify": {
    added?: boolean;
    ticket: string;
    secret: string;
    uri: string;
  };
  "auth/login/options": {
    options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
    ticket: string;
  };
  "auth/login/verify": { ticket: string };
  "auth/setup/finish": { codes: string[] };
  "auth/mfa": { csrf: string; recovered: boolean };
  "manage/logout": { ok: boolean };
  "manage/publish": { ok: boolean };
  "manage/totp/options": { ticket: string; uri: string; secret: string };
  "manage/totp/finish": { codes: string[] };
};
let csrf = "";
async function api<K extends keyof Responses>(
  path: K,
  body?: unknown,
  method = "POST",
): Promise<Responses[K]> {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json()) as Responses[K] & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "通信に失敗しました");
  return data;
}
function App() {
  const [ready, setReady] = useState(false),
    [initialized, setInitialized] = useState(true),
    [logged, setLogged] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [secret, setSecret] = useState(""),
    [ticket, setTicket] = useState(""),
    [code, setCode] = useState(""),
    [qr, setQr] = useState(""),
    [totpSecret, setTotpSecret] = useState(""),
    [codes, setCodes] = useState<string[]>([]),
    [recovery, setRecovery] = useState(false),
    [tab, setTab] = useState("About"),
    [content, setContent] = useState<Portfolio | null>(null),
    [baseline, setBaseline] = useState(""),
    [version, setVersion] = useState(0),
    [published, setPublished] = useState(0);
  const dirty = !!content && JSON.stringify(content) !== baseline;
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "処理に失敗しました");
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const data = await api("manage/content");
    setContent(data.draft);
    setBaseline(JSON.stringify(data.draft));
    setVersion(data.version);
    setPublished(data.published_version);
  }
  useEffect(() => {
    void run(async () => {
      setInitialized((await api("status")).initialized);
      try {
        csrf = (await api("manage/session")).csrf;
      } catch {
        setReady(true);
        return;
      }
      setLogged(true);
      setReady(true);
      await load();
    }).finally(() => setReady(true));
  }, []);
  useEffect(() => {
    const listener = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", listener);
    return () => window.removeEventListener("beforeunload", listener);
  }, [dirty]);
  async function register() {
    const start = await api("auth/register/options", { secret });
    const response = await startRegistration({ optionsJSON: start.options });
    const data = await api("auth/register/verify", {
      ticket: start.ticket,
      response,
    });
    if (data.added) {
      setMessage("パスキーを追加しました");
      return;
    }
    setTicket(data.ticket);
    setTotpSecret(data.secret);
    setQr(await QRCode.toDataURL(data.uri));
  }
  async function login() {
    const start = await api("auth/login/options", {});
    const response = await startAuthentication({ optionsJSON: start.options });
    const data = await api("auth/login/verify", {
      ticket: start.ticket,
      response,
    });
    setTicket(data.ticket);
    setCode("");
    return data.ticket;
  }
  const update = (patch: Partial<Portfolio>) =>
    setContent((current) => (current ? { ...current, ...patch } : current));
  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    multiline = false,
  ) => (
    <label key={label}>
      {label}
      {multiline ? (
        <textarea value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
  if (!ready)
    return (
      <main>
        <p>読み込み中…</p>
      </main>
    );
  if (!logged)
    return (
      <main className="login">

        {codes.length > 0 ? (
          <>
            <h2>回復コード</h2>
            <p>
              安全な場所に保存してください。各コードは一度だけ使用できます。
            </p>
            <button className="login-primary" disabled={busy} onClick={() => void run(async () => {
              const {downloadRecovery}=await import('./recovery-pdf');
              await downloadRecovery(codes);
              setCodes([]);setInitialized(true);setTicket('');setQr('');setCode('');
            })}>ダウンロードして次へ</button>
          </>
        ) : !ticket ? (
          <>
            {!initialized && <input className="setup-key" aria-label="セットアップキー" placeholder="セットアップキー" value={secret} onChange={e => setSecret(e.target.value)} />}
            <button
              disabled={busy}
              className="login-primary"
              onClick={() => void run(initialized ? login : register)}
            >
              {initialized ? "パスキーで認証" : "パスキーを登録"}
            </button>
            {initialized && <a className="login-help-link" href="#recovery" onClick={e => {e.preventDefault();setRecovery(true);setTicket('recovery-start');setCode('');setError('');}}>ログインできない場合</a>}
          </>
        ) : (
          <form className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (!initialized) {
                  const result = await api("auth/setup/finish", {
                    ticket,
                    code,
                  });
                  setCodes(result.codes);
                } else {
                  const mfaTicket = recovery ? undefined : ticket;
                  const result = await api("auth/mfa", {
                    ticket: mfaTicket,
                    code,
                    recovery,
                  });
                  csrf = result.csrf;
                  setLogged(true);
                  if (result.recovered) { setTab('About'); setMessage('パスキーと認証アプリを再登録してください'); }
                  await load();
                }
                setTicket("");
              });
            }}
          >
            {qr && (
              <>
                <img
                  src={qr}
                  width="200"
                  height="200"
                  alt="認証アプリ登録用QRコード"
                />

              </>
            )}
            <input aria-label={recovery ? "回復コード" : "認証アプリの6桁コード"} placeholder={recovery ? "回復コード" : "認証アプリの6桁コード"} value={code} onChange={e => setCode(e.target.value)} inputMode={recovery ? "text" : "numeric"} autoComplete="one-time-code" maxLength={recovery ? 64 : 6} required />
            <button className="auth-confirm" disabled={busy}>確認</button>


          </form>
        )}
        <div className="feedback-slot">
          <p role="alert" className="error">{error}</p>
{error && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setTicket("");
                setQr("");
                setCode("");
                setError("");
              }}
            >
              やり直す
            </button>
)}
        </div>
      </main>
    );
  return (
    <div className="shell">
      <aside>
        <a className="brand" href="#">
          namiyama <span>admin</span>
        </a>
        <nav>
          {["About", "Activity", "Works"].map((name) => (
            <button
              key={name}
              aria-current={tab === name ? "page" : undefined}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (dirty && !confirm("未保存の変更を破棄しますか？")) return;
              await api("manage/logout", {});
              setLogged(false);
              setContent(null);
            })
          }
        >
          ログアウト
        </button>
      </aside>
      <main>
        <header>
          <div>
            <h1>{tab}</h1>
            <p className="muted">
              {dirty
                ? "未保存の変更あり"
                : version !== published
                  ? "公開前の下書き"
                  : "公開済み"}
            </p>
          </div>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy || !dirty}
              onClick={() =>
                void run(async () => {
                  const r = await api(
                    "manage/content",
                    { version, content },
                    "PUT",
                  );
                  setVersion(r.version);
                  await load();
                  setMessage("下書きを保存しました");
                })
              }
            >
              下書きを保存
            </button>
            <button
              disabled={busy || dirty || version === published}
              onClick={() =>
                void run(async () => {
                  await api("manage/publish", { version });
                  setPublished(version);
                  setMessage("公開しました");
                })
              }
            >
              公開
            </button>
          </div>
        </header>
        <div className="feedback-slot">
          <p role="alert" className="error">{error}</p>
          <p role="status">{!error && (busy ? "処理中…" : message)}</p>
        </div>
        {content && (
          <fieldset disabled={busy}>
            <ContentEditor tab={tab} content={content} onChange={update} />
            {recovery && (                <section className="record">
                  <h2>認証</h2>
                  <button onClick={() => void run(register)}>
                    パスキーを追加
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      void run(async () => {
                        const r = await api("manage/totp/options", {});
                        setTicket(r.ticket);
                        setQr(await QRCode.toDataURL(r.uri));
                        setTotpSecret(r.secret);
                      })
                    }
                  >
                    認証アプリを再登録
                  </button>
                  {ticket && qr && (
                    <>
                      <img
                        src={qr}
                        alt="認証アプリ登録用QRコード"
                        width="200"
                        height="200"
                      />
                      <code>{totpSecret}</code>
                      {field("新しい6桁コード", code, setCode)}
                      <button
                        onClick={() =>
                          void run(async () => {
                            const r = await api("manage/totp/finish", {
                              ticket,
                              code,
                            });
                            setCodes(r.codes);
                            setTicket("");
                            setQr("");
                            setMessage("認証アプリを更新しました");
                          })
                        }
                      >
                        登録を確定
                      </button>
                    </>
                  )}
                  {codes.length > 0 && (
                    <>
                      <h3>新しい回復コード</h3>
                      <button disabled={busy} onClick={() => void run(async () => {const {downloadRecovery}=await import('./recovery-pdf');await downloadRecovery(codes);setCodes([]);})}>回復コードをダウンロード</button>
                    </>
                  )}
                </section>)}
          </fieldset>
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
