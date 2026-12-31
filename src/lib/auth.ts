import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const COOKIE = "pill_session";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

function secret() {
  const s = process.env.SESSION_SECRET || process.env.APP_PASSWORD;
  if (!s) throw new Error("SESSION_SECRET is not set.");
  return s;
}

function sign(payload: string) {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function passwordOk(input: string) {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return false;
  // Compare hashes so the length of the password is not leaked
  return safeEqual(sign(`pw:${input}`), sign(`pw:${pw}`));
}

export function makeToken() {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  // Changing APP_PASSWORD also logs everyone out
  const pwTag = sign(`pw:${process.env.APP_PASSWORD}`).slice(0, 8);
  const payload = `${exp}.${pwTag}`;
  return `${payload}.${sign(payload)}`;
}

function tokenOk(token: string | undefined) {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [exp, pwTag, mac] = parts;
  if (!safeEqual(mac, sign(`${exp}.${pwTag}`))) return false;
  if (pwTag !== sign(`pw:${process.env.APP_PASSWORD}`).slice(0, 8)) return false;
  return Number(exp) > Date.now() / 1000;
}

export async function isLoggedIn() {
  try {
    const jar = await cookies();
    return tokenOk(jar.get(COOKIE)?.value);
  } catch {
    return false;
  }
}

export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
  maxAge: MAX_AGE,
};

/** Blocks form posts from other sites. */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") || req.headers.get("host"));
  } catch {
    return false;
  }
}
