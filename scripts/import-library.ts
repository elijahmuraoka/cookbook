import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { cookSchema, saveCook, type CookInput } from "../lib/journal";
import { preparePhoto } from "../lib/media";
import { approve, contentSchema, idSchema, missingForApproval, saveDraft, type Book, type Draft, type Media } from "../lib/model";
import { changeBook, readBook, writeMedia } from "../lib/store";

const attachmentSchema = z.object({
  role: z.enum(["source", "dish", "process"]),
  path: z.string().min(1),
  sha256: z.string().regex(/^[\da-f]{64}$/),
  caption: z.string(),
});
const cookImportSchema = cookSchema.omit({ recipeId: true, photos: true }).partial().extend({
  id: idSchema, media: z.array(attachmentSchema).default([]),
});
const importSchema = z.object({
  version: z.literal(1),
  recipes: z.array(z.object({
    id: idSchema, draft: contentSchema, media: z.array(attachmentSchema), cooks: z.array(cookImportSchema),
  })),
});

const [manifestPath, ...options] = Bun.argv.slice(2);
const apply = options.includes("--apply");
if (!manifestPath || options.some(option => option !== "--apply" && option !== "--approve-ready") ||
    (!process.env.COOKBOOK_DATA_DIR && !process.env.BLOB_READ_WRITE_TOKEN)) {
  console.error("Set COOKBOOK_DATA_DIR for a local book or use the authorized BLOB_READ_WRITE_TOKEN. Run: bun scripts/import-library.ts manifest.json [--apply] [--approve-ready]");
  process.exit(2);
}

const manifest = await realpath(manifestPath);
const root = dirname(manifest);
const input = importSchema.parse(JSON.parse(await readFile(manifest, "utf8")));
const images = new Map<string, Awaited<ReturnType<typeof preparePhoto>>>();
async function prepare(attachment: z.infer<typeof attachmentSchema>): Promise<Media> {
  const file = await realpath(resolve(root, attachment.path));
  const outside = relative(root, file);
  if (outside === ".." || outside.startsWith(".." + sep) || isAbsolute(outside)) {
    throw new Error("Import attachments must stay inside the manifest directory.");
  }
  const bytes = await readFile(file);
  if (createHash("sha256").update(bytes).digest("hex") !== attachment.sha256) {
    throw new Error("Attachment bytes differ from the manifest: " + basename(file));
  }
  const key = attachment.role === "source" ? "source:" + attachment.sha256 : attachment.sha256;
  let image = images.get(key);
  if (!image) {
    image = await preparePhoto(new File([new Uint8Array(bytes)], basename(file)), attachment.role === "source");
    images.set(key, image);
  }
  return { id: image.id, alt: attachment.caption.trim().slice(0, 500), original: image.original?.id };
}

function distinct(photos: Media[]) {
  return [...new Map(photos.map(photo => [photo.id, photo])).values()];
}

const entries: { id: string; draft: Draft; cooks: (Omit<CookInput, "recipeId"> & { id: string })[] }[] = [];
for (const entry of input.recipes) {
  if (entry.media.filter(attachment => attachment.role === "source").length > 1) throw new Error("Only one original card can be attached per recipe.");
  const source = entry.media.find(attachment => attachment.role === "source");
  const dishes = distinct(await Promise.all(entry.media.filter(attachment => attachment.role === "dish").map(prepare)));
  const draft = contentSchema.parse({
    ...entry.draft, photos: dishes, cover: dishes[0]?.id ?? null,
    source: { ...entry.draft.source, photo: source ? await prepare(source) : null },
  });
  const cooks = [];
  for (const cook of entry.cooks) {
    if (cook.media.some(attachment => attachment.role === "source")) throw new Error("Keep original cards with their recipe.");
    cooks.push({ id: cook.id, cookedOn: cook.cookedOn ?? null, changes: cook.changes ?? "", notes: cook.notes ?? "",
      rating: cook.rating ?? null, photos: distinct(await Promise.all(cook.media.map(prepare))) });
  }
  entries.push({ id: entry.id, draft, cooks });
}

function normalizedTitle(title: string) {
  return title.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();
}

function importInto(book: Book) {
  const receipt = [];
  for (const { id, draft, cooks } of entries) {
    const exact = book.recipes.find(recipe => recipe.id === id);
    const matched = exact ?? book.recipes.find(({ draft: saved }) =>
      normalizedTitle(saved.title) === normalizedTitle(draft.title) &&
      !!(draft.ingredients.length && draft.method.length) &&
      JSON.stringify(saved.ingredients) === JSON.stringify(draft.ingredients) &&
      JSON.stringify(saved.method) === JSON.stringify(draft.method) &&
      saved.source.credit === draft.source.credit);
    const recipe = matched ?? saveDraft(book, id, 0, draft);
    if (!matched && options.includes("--approve-ready") && !missingForApproval(draft).length) approve(book, recipe.id, recipe.revision);
    let addedCooks = 0;
    for (const { id, ...content } of cooks) {
      const existing = book.cooks?.find(cook => cook.id === id);
      if (existing && existing.recipeId !== recipe.id) throw new Error("An imported cook matches another recipe.");
      if (existing) continue;
      saveCook(book, id, 0, cookSchema.parse({ ...content, recipeId: recipe.id }));
      addedCooks++;
    }
    receipt.push({ id: recipe.id, title: draft.title, status: matched ? "kept existing" : recipe.published ? "private reader" : "draft", addedCooks });
  }
  return receipt;
}

// Validate the complete import against a copy of the current collection before writing photos.
const preview = importInto(structuredClone((await readBook()).book));
if (!apply) console.log(JSON.stringify({ applied: false, images: images.size, recipes: preview }, null, 2));
else {
  for (const image of images.values()) {
    if (image.original) await writeMedia(image.original.id, image.original.bytes, image.original.mime);
    await writeMedia(image.id, image.bytes, image.mime);
  }
  const recipes = await changeBook(importInto);
  console.log(JSON.stringify({ applied: true, images: images.size, recipes }, null, 2));
}
