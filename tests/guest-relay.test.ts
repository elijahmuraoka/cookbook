import { expect, test } from "bun:test";
import { upstreamPath } from "../guest-relay/api/relay";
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
