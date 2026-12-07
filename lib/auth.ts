import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { RequestError } from "./model";

const cookieName = "cookbook_owner";
const sessionSeconds = 12 * 60 * 60;

export function secretHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function secretEqual(left: string, right: string): boolean {
  return timingSafeEqual(Buffer.from(secretHash(left)), Buffer.from(secretHash(right)));
}

function ownerKey(): string {
  const key = process.env.COOKBOOK_OWNER_KEY;
  if (!key || key.length < 32) throw new RequestError(503, "Owner access is not configured.");
  return key;
}

function sign(body: string, key: string): string {
  return createHmac("sha256", key).update("cookbook-session:" + body).digest("base64url");
}

export function newSession(key: string, now = Date.now()): string {
  const body = [Math.floor(now / 1000) + sessionSeconds, randomBytes(18).toString("base64url")].join(".");
  return body + "." + sign(body, key);
}

export function validSession(token: string, key: string, now = Date.now()): boolean {
  const parts = token.split(".");
  if (parts.length !== 3 || !/^\d{1,12}$/.test(parts[0]) || !/^[\w-]{24}$/.test(parts[1])) return false;
  return Number(parts[0]) > Math.floor(now / 1000) &&
    secretEqual(parts[2], sign(parts.slice(0, 2).join("."), key));
}

function cookieValue(request: Request): string {
  const prefix = cookieName + "=";
  return request.headers.get("cookie")?.split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length) ?? "";
}

export function ownerSignedIn(request: Request): boolean {
  const token = cookieValue(request);
  return !!token && validSession(token, ownerKey());
}

export function requireOwner(request: Request): void {
  if (!ownerSignedIn(request)) throw new RequestError(401, "Sign in to open the cookbook.");
}

function cookie(request: Request, value: string, age: number): string {
  const secure = new URL(request.url).protocol === "https:" || process.env.VERCEL === "1";
  return [cookieName + "=" + value, "Path=/", "HttpOnly", "SameSite=Strict",
    "Max-Age=" + age, ...(secure ? ["Secure"] : [])].join("; ");
}

export function signInCookie(request: Request, candidate: string): string {
  const key = ownerKey();
  if (!secretEqual(candidate, key)) throw new RequestError(401, "That private key didn’t match.");
  return cookie(request, newSession(key), sessionSeconds);
}

export function signOutCookie(request: Request): string {
  return cookie(request, "", 0);
}

export function requireSameOrigin(request: Request): void {
  const host = request.headers.get("host");
  const scheme = process.env.VERCEL === "1" ? "https:" : new URL(request.url).protocol;
  if (!host || request.headers.get("origin") !== scheme + "//" + host) {
    throw new RequestError(403, "Open the cookbook directly to make changes.");
  }
}

export function agentCredential(request: Request): string {
  const header = request.headers.get("authorization");
  const match = header?.match(/^Bearer (cbk_[\w-]{43})$/);
  if (!match) throw new RequestError(401, "A cookbook draft token is required.");
  return match[1];
}
