const encoder = new TextEncoder();
export const token = () => crypto.randomUUID() + crypto.randomUUID();
export async function hash(v: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(v))),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function equal(a: string, b: string) {
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let n = 0;
  for (let i = 0; i < x.length; i++) n |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return n === 0;
}
export async function encrypt(value: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encoder.encode(secret)),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(value),
  );
  return JSON.stringify({
    iv: Array.from(iv),
    data: Array.from(new Uint8Array(bytes)),
  });
}
export async function decrypt(value: string, secret: string) {
  const v = JSON.parse(value);
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encoder.encode(secret)),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(v.iv) },
      key,
      new Uint8Array(v.data),
    ),
  );
}
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function newTotp() {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    (v) => alphabet[v % 32],
  ).join("");
}
export async function totp(secret: string, step: number) {
  let bits = "";
  for (const c of secret)
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const key = await crypto.subtle.importKey(
    "raw",
    bytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(step));
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = digest[19] & 15;
  return (
    (new DataView(digest.buffer).getUint32(offset) & 0x7fffffff) %
    1000000
  )
    .toString()
    .padStart(6, "0");
}
export async function verifyTotp(secret: string, code: string, last = -1) {
  const step = Math.floor(Date.now() / 30000);
  for (const n of [step - 1, step, step + 1])
    if (n > last && (await equal(await totp(secret, n), code))) return n;
  return -1;
}
