import { describe, expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import sharp from "sharp";
import { newSession, validSession } from "../lib/auth";
import { correctObservation, recordObservation, saveCook } from "../lib/journal";
import { reconcileDraft } from "../lib/reconcile";
import { preparePhoto } from "../lib/media";
import { activeShare, createShare, guestCanReadPhoto, shareByToken } from "../lib/sharing";
import {
  approve, blankDraft, contentSchema, emptyBook, recipeMatcher,
  readerContent, requireMediaRole, saveDraft, settingsSchema, type Draft,
} from "../lib/model";

const id = "7548c35e-1667-4c86-9409-5296d7d37d23";
const photo = { id: "a".repeat(64) + ".webp", alt: "Pasta on a plate" };
const scan = { id: "b".repeat(64) + ".png", alt: "Handwritten recipe card" };
const sample = (): Draft => ({
  ...blankDraft(), title: "Sunday ragù", ingredients: ["2 tomatoes"], method: ["Simmer gently."],
  photos: [photo], cover: photo.id,
  source: { credit: "Example family credit", note: "Confirm the simmer time.", photo: scan },
});

describe("cookbook colors", () => {
  test("accepts existing preset settings and stores a normalized custom accent", () => {
    const settings = { name: "Dinner", theme: "olive" } as const;
    expect(settingsSchema.parse(settings)).toEqual(settings);
    expect(settingsSchema.parse({ ...settings, accentColor: "#18ABC3" }))
      .toEqual({ ...settings, accentColor: "#18abc3" });
    expect(settingsSchema.safeParse({ ...settings, accentColor: "url(https://example.invalid)" }).success).toBe(false);
  });
});

describe("owner revisions", () => {
  test("saves an incomplete draft and rejects an incomplete approval", () => {
    const book = emptyBook();
    saveDraft(book, id, 0, { ...blankDraft(), title: "Dinner" });
    expect(() => approve(book, id, 1)).toThrow("Before approving");
  });

  test("records one revision after an identical write is retried", () => {
    const book = emptyBook();
    const draft = sample();
    saveDraft(book, id, 0, draft);
    expect(saveDraft(book, id, 0, draft).revision).toBe(1);
    expect(book.recipes).toHaveLength(1);
  });

  test("keeps chef notes across older edits and freezes them in the approved edition", () => {
    const book = emptyBook();
    const original = sample();
    const withNotes = { ...original, chefNotes: "Reserve a little pasta water." };
    expect(saveDraft(book, id, 0, withNotes).revision).toBe(1);
    const approved = approve(book, id, 1);
    expect(approved.content.chefNotes).toBe(withNotes.chefNotes);
    expect(approved.content).not.toHaveProperty("source");
    const olderPayload = { ...original, title: "Weeknight ragù" };
    expect(saveDraft(book, id, 1, olderPayload).draft.chefNotes).toBe(withNotes.chefNotes);
    expect(saveDraft(book, id, 2, { ...olderPayload, chefNotes: "" }).draft.chefNotes).toBeUndefined();
    expect(book.recipes[0].published?.content.chefNotes).toBe(withNotes.chefNotes);
  });

  test("preserves the approved revision when reopening a preview without editing", () => {
    const book = emptyBook();
    saveDraft(book, id, 0, sample());
    const approved = approve(book, id, 1);
    expect(saveDraft(book, id, 1, sample()).revision).toBe(approved.revision);
    expect(book.recipes[0].published).toEqual(approved);
  });

  test("prevents stale saves and stale approval while keeping approved text unchanged", () => {
    const book = emptyBook();
    saveDraft(book, id, 0, sample());
    const approved = approve(book, id, 1);
    saveDraft(book, id, 1, { ...sample(), title: "New private name" });
    expect(() => saveDraft(book, id, 1, { ...sample(), title: "Stale edit" })).toThrow("newer draft");
    expect(() => approve(book, id, 1)).toThrow("changed after");
    expect(book.recipes[0].published).toEqual(approved);
    expect(approved.content.title).toBe("Sunday ragù");
  });

  test("drops all original-card fields from the reader projection", () => {
    expect(readerContent(sample())).not.toHaveProperty("source");
    expect(contentSchema.safeParse({ ...sample(), source: { ...sample().source, photo } }).success).toBe(false);
  });

  test("search accepts accent-free and ingredient terms", () => {
    expect(recipeMatcher("ragu tomato")("Sunday ragù", ["2 tomatoes"])).toBe(true);
    expect(recipeMatcher("ragu shrimp")("Sunday ragù", ["2 tomatoes"])).toBe(false);
  });

  test("search recognizes caption word forms without shortening dates or partial words", () => {
    expect(recipeMatcher("steaming berries")("Steam the berry mixture.")).toBe(true);
    expect(recipeMatcher("browning")("Browned butter")).toBe(true);
    expect(recipeMatcher("browning")("Brownie batter")).toBe(false);
    expect(recipeMatcher("baking cookies")("Bake a cookie")).toBe(true);
    expect(recipeMatcher("chopped peaches")("Chop one peach")).toBe(true);
    expect(recipeMatcher("berry")("Fresh berries")).toBe(true);
    expect(recipeMatcher("canned")("You can use fresh tomatoes.")).toBe(false);
    expect(recipeMatcher("greens")("Green salad")).toBe(true);
    expect(recipeMatcher("2026-04-02")("2026-02-04")).toBe(false);
  });
});

describe("sessions and media", () => {
  test("signed sessions reject tampering, expiry and a rotated key", () => {
    const now = Date.now();
    const token = newSession("some-test-owner-key", now);
    expect(validSession(token, "some-test-owner-key", now)).toBe(true);
    expect(validSession(token + "x", "some-test-owner-key", now)).toBe(false);
    expect(validSession(token, "some-test-owner-key", now + 12 * 3600_000)).toBe(false);
    expect(validSession(token, "different-test-owner-key", now)).toBe(false);
  });

  test("retains actual card bytes and gives duplicate images a stable object ID", async () => {
    const png = await sharp({create: {width: 3, height: 3, channels: 3, background: "#b99773"}}).png().toBuffer();
    const file = new File([new Uint8Array(png)], "example.png", { type: "image/png" });
    const source = await preparePhoto(file, true);
    expect(source.bytes).toEqual(Buffer.from(png));
    const dish = await preparePhoto(file, false);
    expect(dish.mime).toBe("image/webp");
    expect(dish.id).toBe((await preparePhoto(file, false)).id);
  });

  test("rejects corrupt or disguised files", async () => {
    const fake = new File(["<svg>"], "example.jpg", { type: "image/jpeg" });
    await expect(preparePhoto(fake, false)).rejects.toThrow("couldn’t be opened");
  });
});

test("source media IDs cannot become covers, and untyped pilot objects stay where they were", () => {
  expect(() => requireMediaRole("source-" + scan.id, "dish", [])).toThrow("Choose a dish photo");
  expect(() => requireMediaRole(photo.id, "dish", [])).toThrow("Choose a dish photo");
  expect(() => requireMediaRole(photo.id, "dish", [photo.id])).not.toThrow();
});

test("three-way merge preserves independent private fields and asks only on competing edits", () => {
  const base = sample();
  const mine = { ...base, title: "Mine", method: ["My new method."] };
  const saved = { ...base, title: "Saved", source: { ...base.source, credit: "New source credit" } };
  const { draft, conflicts } = reconcileDraft(base, mine, saved, { "Recipe name": "saved" });
  expect(conflicts.map(conflict => conflict.label)).toEqual(["Recipe name"]);
  expect(draft.title).toBe("Saved");
  expect(draft.method).toEqual(mine.method);
  expect(draft.source.credit).toBe("New source credit");
});


test("guest snapshots retain only approved reader content and expire", () => {
  const book = emptyBook();
  saveDraft(book, id, 0, sample());
  expect(() => createShare(book, id)).toThrow("Approve a recipe");
  approve(book, id, 1);
  const now = Date.now();
  const shared = createShare(book, id, now);
  expect(shared.recipes[0].published.content).not.toHaveProperty("source");
  expect(guestCanReadPhoto(shared, photo.id)).toBe(true);
  expect(guestCanReadPhoto(shared, scan.id)).toBe(false);
  expect(guestCanReadPhoto(shared, "dish-" + "f".repeat(64) + ".webp")).toBe(false);
  saveDraft(book, id, 1, { ...sample(), title: "Revised privately" });
  approve(book, id, 2);
  expect(activeShare(book, id, now)?.recipes[0].published.content.title).toBe("Sunday ragù");
  expect(createShare(book, id, now).token).toBe(shared.token);
  expect(shareByToken(book, shared.token, shared.expiresAt)).toBeUndefined();
});

test("cook history records the viewed recipe revision and preserves it through retries and edits", () => {
  const book = emptyBook();
  saveDraft(book, id, 0, sample());
  const approved = approve(book, id, 1);
  const draft = saveDraft(book, id, 1, { ...sample(), title: "Second version" });
  const content = { recipeId: id, cookedOn: null, changes: "", notes: "First cook", rating: null, photos: [] };
  const cookId = crypto.randomUUID();
  expect(saveCook(book, cookId, 0, content, approved.revision).recipeRevision).toBe(1);
  expect(saveCook(book, crypto.randomUUID(), 0, content, draft.revision).recipeRevision).toBe(2);
  expect(saveCook(book, crypto.randomUUID(), 0, content).recipeRevision).toBe(2);

  approve(book, id, 2);
  expect(saveCook(book, cookId, 0, content, 1).revision).toBe(1);
  expect(() => saveCook(book, cookId, 0, content, 2)).toThrow("another recipe revision");
  const updated = { ...content, notes: "Added more lemon" };
  expect(saveCook(book, cookId, 1, updated).recipeRevision).toBe(1);
  expect(saveCook(book, cookId, 1, updated, 1).revision).toBe(2);
  expect(() => saveCook(book, cookId, 1, content, 1)).toThrow("This cook changed");
  expect(() => saveCook(book, crypto.randomUUID(), 0, content, 3)).toThrow("recipe revision");
});

test("only a feedback edit pauses the affected cook’s advice until the owner reviews it", () => {
  const book = emptyBook();
  saveDraft(book, id, 0, sample());
  const input = { recipeId: id, cookedOn: null, changes: "", notes: "Lime helped", rating: null, photos: [] };
  const cookId = crypto.randomUUID(), other = crypto.randomUUID();
  saveCook(book, cookId, 0, input);
  saveCook(book, other, 0, input);
  const note = { cookId, text: "Use lime" };
  const first = recordObservation(book, crypto.randomUUID(), note);
  const second = recordObservation(book, crypto.randomUUID(), { ...note, cookId: other });
  const dated = { ...input, cookedOn: "2026-04-07", photos: [photo] };
  saveCook(book, cookId, 1, dated);
  expect(book.observations).toEqual([first, second]);
  const updated = { ...dated, notes: "Too sour" };
  saveCook(book, cookId, 2, updated);
  saveCook(book, cookId, 2, updated);
  expect(book.observations).toEqual([second]);
  expect(book.pendingObservations).toEqual([first]);
  expect(() => recordObservation(book, first.id, note)).toThrow("review");
  const patch = { expectedText: first.text, text: "Skip lime" };
  expect(() => correctObservation(book, first.id, patch)).toThrow("review");
  saveCook(book, cookId, 3, { ...updated, rating: 2 });
  expect(() => correctObservation(book, first.id, { ...patch, expectedCookRevision: 3 })).toThrow("changed");
  correctObservation(book, first.id, { ...patch, expectedCookRevision: 4 });
  expect(book.observations?.map(item => item.text)).toEqual(["Use lime", "Skip lime"]);
  expect(book.pendingObservations).toBeUndefined();
  saveCook(book, cookId, 4, { ...updated, changes: "Less juice", rating: 2 });
  const confirm = { expectedText: "Skip lime", text: "Skip lime", expectedCookRevision: 5 };
  expect(correctObservation(book, first.id, confirm).text).toBe("Skip lime");
  expect(correctObservation(book, first.id, confirm).text).toBe("Skip lime");
  expect(book.observations).toHaveLength(2);
  saveCook(book, cookId, 5, { ...input, notes: "" });
  expect(() => correctObservation(book, first.id, { ...confirm, expectedCookRevision: 6 })).toThrow("feedback");
  expect(book.pendingObservations).toHaveLength(1);
});
