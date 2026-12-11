import { getVercelOidcTokenSync } from "@vercel/oidc";

const tokenShape = /^[\w-]{32}$/;
const dishPhoto = /^(?:dish-)?[\da-f]{64}\.(?:jpe?g|png|webp|avif)$/;
const assetSegment = /^[\w][\w.~-]*$/;

export function upstreamPath(query) {
  const { kind, token, photo, asset } = query;
  if (kind === "asset") {
    if (typeof asset !== "string" || !/\.(?:css|js|woff2?|png|svg)$/.test(asset)) return null;
    const isGuestChunk = asset.split("/").every(part => assetSegment.test(part) || part === "[token]" || part === "%5Btoken%5D");
    return isGuestChunk ? "/_next/static/" + asset.replace("[token]", "%5Btoken%5D") : null;
  }
  if (typeof token !== "string" || !tokenShape.test(token)) return null;
  if (kind === "page") return "/share/" + token;
  if (kind === "entry") return "/api/guest/" + token;
  if (kind === "photo" && typeof photo === "string" && dishPhoto.test(photo)) {
    return "/api/guest/" + token + "/" + photo;
  }
  return null;
}

export default async function relay(request, response) {
  response.setHeader("Cache-Control", "private, no-store, max-age=0");
  response.setHeader("X-Robots-Tag", "noindex, nofollow");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  if (request.method !== "GET") return response.status(405).end();
  const path = upstreamPath(request.query ?? {});
  if (!path) return response.status(404).end();

  try {
    const origin = new URL(process.env.COOKBOOK_PRIVATE_ORIGIN ?? "");
    if (origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash) return response.status(503).end();
    const automationSecret = process.env.COOKBOOK_RELAY_AUTOMATION_SECRET;
    const credentialHeader = automationSecret ? "x-vercel-protection-bypass" : "x-vercel-trusted-oidc-idp-token";
    let credential;
    try { credential = automationSecret || getVercelOidcTokenSync(); }
    catch { return response.status(503).end(); }
    // The destination is configured by the owner. Send only the relay's upstream
    // credential and ignore all inbound cookies, headers and origin redirects.
    const upstream = await fetch(new URL(path, origin), {
      headers: { [credentialHeader]: credential },
      redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10_000),
    });
    if (upstream.status === 404 || upstream.status === 410) return response.status(404).end();
    if (!upstream.ok || upstream.status !== 200) return response.status(502).end();
    const type = upstream.headers.get("content-type");
    if (type) response.setHeader("Content-Type", type);
    return response.status(200).end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    return response.status(502).end();
  }
}
