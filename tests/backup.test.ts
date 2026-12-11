import { afterEach, beforeEach, expect, test } from "bun:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { recordObservation, saveCook } from "../lib/journal";
import { preparePhoto } from "../lib/media";
import { approve, blankDraft, saveDraft } from "../lib/model";
import { changeBook, readBook, readMedia, writeMedia } from "../lib/store";
import { exportBackup, restoreBackup } from "../scripts/backup";

const originalDisk = process.env.COOKBOOK_DATA_DIR;
let root: string;

beforeEach(async () => {
  if (process.env.VERCEL === "1") throw new Error("Run backup tests against local storage only.");
  root = await mkdtemp(join(tmpdir(), "cookbook-backup-"));
  process.env.COOKBOOK_DATA_DIR = join(root, "source");
  await mkdir(process.env.COOKBOOK_DATA_DIR);
});

afterEach(async () => {
  if (originalDisk === undefined) delete process.env.COOKBOOK_DATA_DIR;
  else process.env.COOKBOOK_DATA_DIR = originalDisk;
  if (root) {
    await rm(root, { recursive: true });
    root = "";
  }
});

test("missing storage cannot create a replacement book or a successful empty backup", async () => {
  const archive = join(root, "archive");
  await expect(exportBackup(archive)).rejects.toThrow("No saved cookbook");
  const missing = join(root, "disconnected");
  process.env.COOKBOOK_DATA_DIR = missing;
  await expect(exportBackup(archive)).rejects.toThrow("storage is unavailable");
  await expect(changeBook(book => { book.started = true; })).rejects.toThrow("storage is unavailable");
  await expect(access(missing)).rejects.toThrow();
  await expect(access(archive)).rejects.toThrow();
});

async function seed() {
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#6b5850" } }).jpeg().toBuffer();
  const file = new File([image], "sample.jpg", { type: "image/jpeg" });
  const source = await preparePhoto(file, true);
  const finished = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#9a6231" } }).jpeg().toBuffer();
  const dish = await preparePhoto(new File([finished], "finished.jpg", { type: "image/jpeg" }), false);
  await writeMedia(source.id, source.bytes, source.mime);
  await writeMedia(dish.id, dish.bytes, dish.mime);
  if (!dish.original) throw new Error("Expected the finished photo to have an original.");
  await writeMedia(dish.original.id, dish.original.bytes, dish.original.mime);
  const recipeId = crypto.randomUUID();
  const cookId = crypto.randomUUID();
  const original = { id: source.id, alt: "Test card" };
  const photo = { id: dish.id, alt: "Test cook", original: dish.original.id };
  await changeBook(book => {
    book.started = true;
    book.cookingAgentHash = "fixture-token-hash";
    book.shares = [{ settings: book.settings, recipes: [], target: "book", token: "fixture-share-token", expiresAt: 9 }];
    const recipe = saveDraft(book, recipeId, 0, { ...blankDraft(), title: "Baked apples",
      method: ["Bake until tender."], ingredients: ["Two apples"], photos: [photo], cover: dish.id,
      source: { credit: "Fixture", note: "", photo: original },
    });
    approve(book, recipeId, recipe.revision);
    saveDraft(book, recipeId, recipe.revision, { ...recipe.draft, summary: "Private amendment" });
    saveCook(book, cookId, 0, { recipeId, cookedOn: "2026-12-07", changes: "Reduced the sugar.", notes: "Prefer this version.", rating: 5, photos: [photo] });
    recordObservation(book, crypto.randomUUID(), { cookId, text: "Use less sugar when baking apples." });
  });
  return { source, finished, originalId: dish.original.id };
}

test("restores exact media, private draft and cook feedback while leaving credentials and share links behind", async () => {
  const { source, finished, originalId } = await seed();
  const archive = join(root, "archive");
  const exported = await exportBackup(archive);
  const manifest = await readFile(join(archive, "manifest.json"), "utf8");
  expect(manifest).not.toContain("fixture-token-hash");
  expect(manifest).not.toContain("fixture-share-token");
  expect(exported.photos).toHaveLength(3);
  process.env.COOKBOOK_DATA_DIR = join(root, "target");

  expect(await restoreBackup(archive)).toEqual({ restored: true, recipes: 1, cooks: 1, photos: 3 });
  const { book } = await readBook();
  expect(book.recipes[0].draft.summary).toBe("Private amendment");
  expect(book.recipes[0].published?.content.summary).toBe("");
  expect(book.recipes[0].published?.content.photos[0].original).toBeUndefined();
  expect(book.cooks?.[0].rating).toBe(5);
  expect(book.observations?.[0].cookId).toBe(book.cooks?.[0].id);
  expect(Buffer.from(await new Response(await readMedia(source.id)).arrayBuffer())).toEqual(source.bytes);
  expect(book.cooks?.[0].photos[0].original).toBe(originalId);
  expect(Buffer.from(await new Response(await readMedia(originalId)).arrayBuffer())).toEqual(finished);
  expect((await restoreBackup(archive)).restored).toBe(false);

  await changeBook(current => { current.settings.name = "A different cookbook"; });
  await expect(restoreBackup(archive)).rejects.toThrow("fresh cookbook store");
});

test("rejects changed media before writing a new collection", async () => {
  const { source } = await seed();
  const archive = join(root, "archive");
  await exportBackup(archive);
  const corrupted = Buffer.from(source.bytes);
  corrupted[40] ^= 1;
  await writeFile(join(archive, "media", source.id), corrupted);
  process.env.COOKBOOK_DATA_DIR = join(root, "target");

  await expect(restoreBackup(archive)).rejects.toThrow("do not match");
  await expect(access(process.env.COOKBOOK_DATA_DIR!)).rejects.toThrow();
  await mkdir(process.env.COOKBOOK_DATA_DIR!);
  const { book, etag } = await readBook();
  expect(book.recipes).toHaveLength(0);
  expect(etag).toBeNull();
  expect(await readMedia(source.id)).toBeNull();
});

test("restoring a corrected cook preserves the pending note without making it active", async () => {
  await seed();
  await changeBook(book => {
    const cook = book.cooks![0];
    saveCook(book, cook.id, cook.revision, { ...cook, notes: "Too tart." });
  });
  const archive = join(root, "review");
  await exportBackup(archive);
  process.env.COOKBOOK_DATA_DIR = join(root, "target");
  await restoreBackup(archive);
  const { book } = await readBook();
  expect(book.observations).toEqual([]);
  expect(book.pendingObservations?.[0].text).toBe("Use less sugar when baking apples.");
});
