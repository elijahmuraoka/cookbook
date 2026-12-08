import { expect, spyOn, test } from "bun:test";
import relay, { upstreamPath } from "../guest-relay/api/relay";
import { readerContent, blankDraft } from "../lib/model";

const token = "t".repeat(32);
const display = "dish-" + "a".repeat(64) + ".webp";
const original = "source-" + "b".repeat(64) + ".jpg";

test("only known guest routes and static assets reach the protected upstream", () => {
  expect(upstreamPath({ kind: "page", token })).toBe("/share/" + token);
  expect(upstreamPath({ kind: "photo", token, photo: display })).toBe("/api/guest/" + token + "/" + display);
  expect(upstreamPath({ kind: "photo", token, photo: original })).toBeNull();
  expect(upstreamPath({ kind: "asset", asset: "chunks/recipe.123.js" })).toBe("/_next/static/chunks/recipe.123.js");
  expect(upstreamPath({ kind: "asset", asset: "chunks/app/share/[token]/page.js" }))
    .toBe("/_next/static/chunks/app/share/%5Btoken%5D/page.js");
  expect(upstreamPath({ kind: "asset", asset: "chunks/recipe.js.map" })).toBeNull();
  expect(upstreamPath({ kind: "asset", asset: "../../api/book.js" })).toBeNull();
  expect(upstreamPath({ kind: "book", token })).toBeNull();
});

test("a guest-facing dish image has no reference to its private original", () => {
  expect(readerContent({
    ...blankDraft(), photos: [{ id: display, alt: "A bowl of noodles", original }], cover: display,
  }).photos).toEqual([{ id: display, alt: "A bowl of noodles" }]);
});

test("uses the relay's own identity without forwarding visitor headers", async () => {
  const oldEnv = new Map([
    "COOKBOOK_PRIVATE_ORIGIN", "COOKBOOK_RELAY_AUTOMATION_SECRET", "VERCEL_OIDC_TOKEN",
  ].map(key => [key, process.env[key]]));
  const contextKey = Symbol.for("@vercel/request-context");
  const oldContext = Object.getOwnPropertyDescriptor(globalThis, contextKey);
  const projectContext = { get: () => ({ headers: { "x-vercel-oidc-token": "synthetic-platform-identity" } }) };
  const upstream = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("guest response"))
    .mockResolvedValueOnce(new Response("guest response"));
  let status = 0;
  const response = {
    setHeader() {},
    status(code: number) { status = code; return this; },
    end() {},
  };
  const request = {
    method: "GET",
    query: { kind: "entry", token },
    headers: { cookie: "owner=visitor", "x-vercel-trusted-oidc-idp-token": "visitor-token" },
  };
  try {
    process.env.COOKBOOK_PRIVATE_ORIGIN = "https://cookbook.example";
    delete process.env.COOKBOOK_RELAY_AUTOMATION_SECRET;
    process.env.VERCEL_OIDC_TOKEN = "synthetic-local-identity";
    Reflect.set(globalThis, contextKey, projectContext);
    await relay(request, response);
    expect(status).toBe(200);
    expect(String(upstream.mock.calls[0]?.[0])).toBe("https://cookbook.example/api/guest/" + token);
    expect(upstream.mock.calls[0]?.[1]?.headers).toEqual({
      "x-vercel-trusted-oidc-idp-token": "synthetic-platform-identity",
    });
    expect(upstream.mock.calls[0]?.[1]?.redirect).toBe("manual");

    delete process.env.VERCEL_OIDC_TOKEN;
    Reflect.deleteProperty(globalThis, contextKey);
    await relay(request, response);
    expect(status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);

    process.env.COOKBOOK_RELAY_AUTOMATION_SECRET = "synthetic-legacy-credential";
    Reflect.set(globalThis, contextKey, projectContext);
    await relay(request, response);
    expect(status).toBe(200);
    expect(upstream.mock.calls[1]?.[1]?.headers).toEqual({
      "x-vercel-protection-bypass": "synthetic-legacy-credential",
    });
  } finally {
    upstream.mockRestore();
    if (oldContext) Object.defineProperty(globalThis, contextKey, oldContext);
    else Reflect.deleteProperty(globalThis, contextKey);
    for (const [key, value] of oldEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
