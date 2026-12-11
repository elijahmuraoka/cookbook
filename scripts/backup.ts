import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { cookSchema, observationSchema, tasteSchema } from "../lib/journal";
import { imageTypes } from "../lib/media";
import { blankDraft, contentSchema, emptyBook, idSchema, mediaId, settingsSchema, type Book, type Media } from "../lib/model";
import { changeBook, readBook, readMedia, writeMedia } from "../lib/store";

const manifestName = "manifest.json";
const maxManifestBytes = 8_000_000;
const maxPhotoBytes = 16_000_000;
const positiveRevision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const { source: _source, ...readerFields } = contentSchema.shape;
const readerSchema = z.strictObject(readerFields).refine(content =>
  contentSchema.safeParse({ ...content, source: blankDraft().source }).success);
const savedObservations = z.array(observationSchema.extend({ id: idSchema }).strict()).optional();
const cookbookSchema = z.strictObject({
  version: z.literal(1),
  started: z.boolean(),
  settings: settingsSchema.strict(),
  recipes: z.array(z.strictObject({
    id: idSchema,
    revision: positiveRevision,
    editedAt: z.iso.datetime(),
    draft: contentSchema.strict(),
    published: z.strictObject({
      revision: positiveRevision,
      approvedAt: z.iso.datetime(),
      content: readerSchema,
    }).optional(),
    captureSignature: sha256.optional(),
  })).max(500),
  cooks: z.array(z.strictObject({
    ...cookSchema.shape,
    id: idSchema,
    revision: positiveRevision,
    recipeRevision: positiveRevision,
    editedAt: z.iso.datetime(),
  }).refine(cook => cookSchema.safeParse(cook).success)).optional(),
  taste: tasteSchema.strict().optional(),
  observations: savedObservations,
  pendingObservations: savedObservations,
});
const photoSchema = z.strictObject({ id: mediaId, bytes: z.number().int().positive().max(maxPhotoBytes), sha256 });
const manifestSchema = z.strictObject({
  format: z.literal("personal-cookbook/backup-1"),
  createdAt: z.iso.datetime(),
  book: cookbookSchema,
  photos: z.array(photoSchema),
});

type Photo = z.infer<typeof photoSchema>;
type PortableBook = z.infer<typeof cookbookSchema>;

function checkedBook(book: Book | PortableBook): PortableBook {
  const { version, started, settings, recipes, cooks, taste, observations, pendingObservations } = book;
  const portable = cookbookSchema.parse({ version, started, settings, recipes, cooks, taste, observations, pendingObservations });
  const recipeById = new Map(portable.recipes.map(recipe => [recipe.id, recipe]));
  const cookById = new Map(portable.cooks?.map(cook => [cook.id, cook]));
  const notes = [...(portable.observations ?? []), ...(portable.pendingObservations ?? [])];
  const observationIds = new Set(notes.map(observation => observation.id));
  if (recipeById.size !== portable.recipes.length || cookById.size !== (portable.cooks?.length ?? 0) ||
      observationIds.size !== notes.length) {
    throw new Error("The cookbook has duplicate record IDs.");
  }
  const verifyPrivatePhoto = (photo: Media) => {
    if (photo.id.startsWith("source-") || (photo.original && !photo.original.startsWith("source-"))) {
      throw new Error("A dish photo or its original has the wrong media role.");
    }
  };
  for (const recipe of portable.recipes) {
    if (recipe.draft.source.photo?.id.startsWith("dish-") ||
        recipe.draft.source.references?.some(photo => photo.id.startsWith("dish-"))) {
      throw new Error("A source card has the wrong media role.");
    }
    for (const photo of recipe.draft.photos) verifyPrivatePhoto(photo);
    if (recipe.published && recipe.published.revision > recipe.revision) {
      throw new Error("An approved edition has a newer revision than its recipe.");
    }
    for (const photo of recipe.published?.content.photos ?? []) {
      if (photo.id.startsWith("source-") || photo.original) {
        throw new Error("An approved edition refers to a private original.");
      }
    }
  }
  for (const cook of portable.cooks ?? []) {
    for (const photo of cook.photos) verifyPrivatePhoto(photo);
    if (cook.recipeRevision > (recipeById.get(cook.recipeId)?.revision ?? 0)) {
      throw new Error("A cook refers to a missing recipe or revision.");
    }
  }
  if (notes.some(observation => !cookById.has(observation.cookId))) {
    throw new Error("A taste observation refers to a missing cook.");
  }
  return portable;
}

function photoIds(book: PortableBook): string[] {
  const ids = new Set<string>();
  const attach = (photo: Media) => {
    ids.add(photo.id);
    if (photo.original) ids.add(photo.original);
  };
  for (const { draft, published } of book.recipes) {
    for (const photo of draft.photos) attach(photo);
    if (draft.source.photo) attach(draft.source.photo);
    for (const photo of draft.source.references ?? []) attach(photo);
    for (const photo of published?.content.photos ?? []) attach(photo);
  }
  for (const cook of book.cooks ?? []) {
    for (const photo of cook.photos) attach(photo);
  }
  return [...ids].sort();
}

function describePhoto(id: string, bytes: Buffer): Photo {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (id.slice(0, id.lastIndexOf(".")).replace(/^(?:dish|source)-/, "") !== hash) {
    throw new Error("Photo bytes do not match the content ID: " + id);
  }
  return photoSchema.parse({ id, bytes: bytes.length, sha256: hash });
}

async function readFileWithLimit(path: string, maximum: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maximum) throw new Error("Invalid backup file: " + path);
    const bytes = await file.readFile();
    if (bytes.length > maximum) throw new Error("Backup file exceeds its size limit: " + path);
    return bytes;
  } finally {
    await file.close();
  }
}

async function readArchivePhoto(directory: string, photo: Photo) {
  const bytes = await readFileWithLimit(join(directory, "media", photo.id), photo.bytes);
  if (!isDeepStrictEqual(describePhoto(photo.id, bytes), photo)) {
    throw new Error("The backup photo does not match its manifest: " + photo.id);
  }
  return bytes;
}

async function storagePhoto(id: string) {
  const data = await readMedia(id);
  if (!data) throw new Error("The cookbook is missing photo " + id);
  return Buffer.from(await new Response(data).arrayBuffer());
}

export async function exportBackup(directory: string) {
  const { book, etag } = await readBook();
  if (etag === null) throw new Error("No saved cookbook was found in the selected source. Check the storage location before exporting.");
  const portable = checkedBook(book);
  await mkdir(directory, { mode: 0o700 });
  await mkdir(join(directory, "media"), { mode: 0o700 });
  const photos: Photo[] = [];
  for (const id of photoIds(portable)) {
    const bytes = await storagePhoto(id);
    photos.push(describePhoto(id, bytes));
    await writeFile(join(directory, "media", id), bytes, { mode: 0o600, flag: "wx" });
  }
  const manifest = manifestSchema.parse({
    format: "personal-cookbook/backup-1", createdAt: new Date().toISOString(), book: portable, photos,
  });
  await writeFile(join(directory, manifestName), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return manifest;
}

export async function restoreBackup(directory: string) {
  const manifest = manifestSchema.parse(JSON.parse((await readFileWithLimit(join(directory, manifestName), maxManifestBytes)).toString("utf8")));
  const portable = checkedBook(manifest.book);
  if (!isDeepStrictEqual(photoIds(portable), manifest.photos.map(photo => photo.id).sort())) {
    throw new Error("The backup manifest does not list exactly the media referenced by the cookbook.");
  }
  if (Buffer.byteLength(JSON.stringify(portable)) > 1_500_000) {
    throw new Error("The backup exceeds this version’s cookbook storage limit.");
  }
  for (const photo of manifest.photos) await readArchivePhoto(directory, photo);

  // Restore explicitly initializes a new destination after the archive is verified.
  if (process.env.VERCEL !== "1" && process.env.COOKBOOK_DATA_DIR) {
    await mkdir(process.env.COOKBOOK_DATA_DIR, { mode: 0o700 }).catch(error => {
      if (error.code !== "EEXIST") throw error;
    });
  }
  const target = await readBook();
  if (target.etag !== null && !isDeepStrictEqual(checkedBook(target.book), portable)) {
    throw new Error("Restore needs a fresh cookbook store. The current collection was left in place.");
  }
  for (const photo of manifest.photos) {
    const bytes = await readArchivePhoto(directory, photo);
    const extension = photo.id.split(".").at(-1)!;
    await writeMedia(photo.id, bytes, imageTypes[extension]);
    describePhoto(photo.id, await storagePhoto(photo.id));
  }
  const restored = await changeBook(book => {
    if (isDeepStrictEqual(checkedBook(book), portable)) return false;
    if (!isDeepStrictEqual(book, emptyBook())) {
      throw new Error("The target cookbook changed during restore. Its collection was left in place.");
    }
    Object.assign(book, portable);
    return true;
  });
  return { restored, recipes: portable.recipes.length, cooks: portable.cooks?.length ?? 0, photos: manifest.photos.length };
}

const usage = "Usage: bun scripts/backup.ts export|restore <backup-directory> --disk <data-directory>\n"
  + "       bun scripts/backup.ts export|restore <backup-directory> --blob";

if (import.meta.main) {
  const [command, directory, storage, dataDirectory, ...extra] = process.argv.slice(2);
  try {
    if (command === "--help") console.log(usage);
    else {
      if ((command !== "export" && command !== "restore") || !directory || extra.length) throw new Error(usage);
      if (storage === "--disk" && dataDirectory && process.env.VERCEL !== "1") {
        process.env.COOKBOOK_DATA_DIR = resolve(dataDirectory);
      } else if (storage === "--blob" && !dataDirectory && process.env.BLOB_READ_WRITE_TOKEN) {
        delete process.env.COOKBOOK_DATA_DIR;
      } else throw new Error(usage + "\nBlob mode requires BLOB_READ_WRITE_TOKEN.");
      const result = command === "export" ? await exportBackup(resolve(directory)) : await restoreBackup(resolve(directory));
      if ("book" in result) {
        console.log(JSON.stringify({ recipes: result.book.recipes.length, cooks: result.book.cooks?.length ?? 0, photos: result.photos.length }));
      } else console.log(JSON.stringify(result));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Cookbook backup failed.");
    process.exitCode = 1;
  }
}
