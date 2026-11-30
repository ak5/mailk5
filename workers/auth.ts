import { timingSafeEqual } from "node:crypto";

const encoder = new TextEncoder();

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export async function verifySecret(actual: string, secret?: string) {
  return !!secret && actual.length <= 1024 &&
    timingSafeEqual(await digest(actual), await digest(secret));
}

async function sign(value: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", await digest("mailtest-session:" + secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cookie(request: Request, value: string, maxAge: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `mailtest_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function sessionCookie(request: Request, secret: string) {
  const duration = 12 * 3600;
  const expires = Date.now() + duration * 1000;
  return cookie(request, `${expires}.${await sign(String(expires), secret)}`, duration);
}

export const logoutCookie = (request: Request) => cookie(request, "", 0);

export async function hasSession(request: Request, secret?: string) {
  if (!secret) return false;
  const value = request.headers.get("Cookie")?.match(/(?:^|;\s*)mailtest_session=(\d+)\.([a-f0-9]{64})(?:;|$)/);
  return !!value && Number(value[1]) > Date.now() && verifySecret(value[2], await sign(value[1], secret));
}

export function sameOrigin(request: Request) {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

export function ip(request: Request) {
  return request.headers.get("CF-Connecting-IP") ?? "local";
}
