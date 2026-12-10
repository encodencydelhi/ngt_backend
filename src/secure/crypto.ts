import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import argon2 from "argon2";
import bcrypt from "bcryptjs";
import { HttpError } from "./http.ts";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const common = new Set(["password1234", "password12345", "qwerty123456", "123456789012", "administrator", "admin12345678", "letmein123456", "welcome12345"]);
const argonOptions = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 } as const;

export const randomToken = () => randomBytes(32).toString("base64url");
export const sha256 = (input: string) => createHash("sha256").update(input).digest("hex");
export const legacyHash = (hash: string) => /^\$2[aby]\$/.test(hash);

export function compareSecret(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hashPassword(password: string) {
  return argon2.hash(password, argonOptions);
}

export function checkPassword(password: string, digest: string) {
  return legacyHash(digest) ? bcrypt.compare(password, digest) : argon2.verify(digest, password);
}

export async function enforcePassword(password: string, breachUrl?: string) {
  const normalized = password.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (password.length < 12 || password.length > 128 || common.has(normalized) || /^(.)\1+$/.test(password) || Buffer.byteLength(password) > 256) {
    throw new HttpError(400, "Choose a unique password of at least 12 characters");
  }
  if (!breachUrl) return;
  const digest = createHash("sha1").update(password).digest("hex").toUpperCase();
  try {
    const response = await fetch(breachUrl.replace(/\/$/, "") + "/" + digest.slice(0, 5), {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("Breach service unavailable");
    if ((await response.text()).split(/\r?\n/).some(line => {
      const [suffix, count] = line.split(":");
      return suffix === digest.slice(5) && Number(count) > 0;
    })) throw new HttpError(400, "Choose a password that has not been exposed in a breach");
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "Password screening is temporarily unavailable");
  }
}

export function packSecret(plain: string, key: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return "v1." + [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString("base64url")).join(".");
}

export function unpackSecret(ciphertext: string, key: string, context: string) {
  const [version, ...parts] = ciphertext.split(".");
  if (version !== "v1" || parts.length !== 3) throw new Error("Unsupported encrypted record format");
  const [iv, tag, data] = parts.map(part => Buffer.from(part, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}

export function newTotp() {
  return Array.from(randomBytes(32), byte => alphabet[byte & 31]).join("");
}

function decodeBase32(secret: string) {
  const bytes: number[] = [];
  let bits = 0, value = 0;
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  return Buffer.from(bytes);
}

export function totpAt(secret: string, counter: number) {
  const body = Buffer.alloc(8);
  body.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", decodeBase32(secret)).update(body).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}

export function matchingStep(secret: string, code: string, now = Date.now()) {
  const current = Math.floor(now / 30000);
  return [current, current - 1, current + 1].find(step => compareSecret(totpAt(secret, step), code));
}

const codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Short, readable reference such as NGT-VOL-2026-7K3QX9MD (40 random bits, no 0/O or 1/I/L confusion). */
export function readableReference(prefix: string, seed: string, at = new Date()) {
  let value = BigInt("0x" + sha256(seed).slice(0, 10)), code = "";
  for (let index = 0; index < 8; index++) { code = codeAlphabet[Number(value & 31n)] + code; value >>= 5n; }
  return "NGT-" + prefix + "-" + at.toLocaleDateString("en-IN", { year: "numeric", timeZone: "Asia/Kolkata" }) + "-" + code;
}
