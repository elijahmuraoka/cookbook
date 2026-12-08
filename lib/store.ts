import { BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from "@vercel/blob";
import { mkdir, readFile, rename, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { emptyBook, RequestError, type Book } from "./model";

const index = "cookbook/v1.json";
const mediaPath = (id: string) => "cookbook/media/" + id;
type Snapshot = { book: Book; etag: string | null };

function diskDirectory(): string | undefined {
  if (process.env.VERCEL === "1") return undefined;
  return process.env.COOKBOOK_DATA_DIR;
}

async function readDisk(directory: string, key: string): Promise<Buffer | null> {
  try {
    return await readFile(join(directory, key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // A new book has no index yet. A disconnected drive has no root either.
      if (!(await stat(directory).catch(error => {
        if (error.code !== "ENOENT") throw error;
      }))?.isDirectory()) throw new Error("Cookbook storage is unavailable. Check the configured data directory.");
      return null;
    }
    throw error;
  }
}

// Create only a child of an existing directory. Never recreate the configured mount.
async function ensureChildDirectory(directory: string): Promise<void> {
  await mkdir(directory, { mode: 0o700 }).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function readBook(): Promise<Snapshot> {
  const directory = diskDirectory();
  if (directory) {
    const bytes = await readDisk(directory, index);
    return bytes ? { book: JSON.parse(bytes.toString()), etag: digest(bytes) } : { book: emptyBook(), etag: null };
  }
  // Blob serves a weak ETag for compressed JSON. Conditional writes require the origin's strong tag.
  const result = await get(index, { access: "private", useCache: false, headers: { "accept-encoding": "identity" } });
  if (!result) return { book: emptyBook(), etag: null };
  if (result.statusCode !== 200) throw new Error("Cookbook read returned an unexpected status.");
  return { book: await new Response(result.stream).json() as Book, etag: result.blob.etag };
}

async function writeBook(book: Book, etag: string | null): Promise<boolean> {
  const data = JSON.stringify(book);
  if (Buffer.byteLength(data) > 1_500_000) throw new RequestError(409, "The cookbook is full. Shorten an existing draft before retrying.");
  const directory = diskDirectory();
  if (directory) {
    const base = join(directory, "cookbook");
    await ensureChildDirectory(base);
    const lock = join(base, ".write-lock");
    try { await mkdir(lock, { mode: 0o700 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
    try {
      if ((await readBook()).etag !== etag) return false;
      const temporary = join(base, randomUUID() + ".tmp");
      await writeFile(temporary, data, { mode: 0o600 });
      await rename(temporary, join(directory, index));
      return true;
    } finally {
      await rmdir(lock);
    }
  }
  try {
    await put(index, data, {
      access: "private", contentType: "application/json",
      ...(etag ? { allowOverwrite: true, ifMatch: etag } : {}),
    });
    return true;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) return false;
    // Concurrent first use can race on creating the initial document.
    if (etag === null && (await readBook()).etag !== null) return false;
    throw error;
  }
}

export async function changeBook<T>(change: (book: Book) => T): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { book, etag } = await readBook();
    const previous = JSON.stringify(book);
    const value = change(book);
    if (JSON.stringify(book) === previous || await writeBook(book, etag)) return value;
    await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
  }
  throw new RequestError(409, "The cookbook is busy. Your changes are still here. Try again.");
}

export async function writeMedia(id: string, bytes: Buffer, mime: string): Promise<void> {
  const directory = diskDirectory();
  if (directory) {
    const target = join(directory, mediaPath(id));
    const existing = await readDisk(directory, mediaPath(id));
    if (existing?.equals(bytes)) return;
    const mediaDirectory = join(directory, "cookbook/media");
    await ensureChildDirectory(join(directory, "cookbook"));
    await ensureChildDirectory(mediaDirectory);
    const temporary = join(mediaDirectory, randomUUID() + ".tmp");
    try {
      await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
      await rename(temporary, target);
    } finally {
      await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; });
    }
    return;
  }
  const key = mediaPath(id);
  try {
    await put(key, bytes, { access: "private", contentType: mime });
  } catch (error) {
    // Retrying identical content is safe because the key is derived from its bytes.
    const existing = await get(key, { access: "private" });
    if (!existing || existing.statusCode !== 200) throw error;
    await existing.stream.cancel();
  }
}

export async function readMedia(id: string): Promise<BodyInit | null> {
  const directory = diskDirectory();
  if (directory) {
    const bytes = await readDisk(directory, mediaPath(id));
    return bytes ? new Uint8Array(bytes) : null;
  }
  const result = await get(mediaPath(id), { access: "private" });
  return result?.statusCode === 200 ? result.stream : null;
}

export async function mediaExists(id: string): Promise<boolean> {
  const directory = diskDirectory();
  if (directory) return (await readDisk(directory, mediaPath(id))) !== null;
  try { await head(mediaPath(id)); return true; }
  catch (error) {
    if (error instanceof BlobNotFoundError) return false;
    throw error;
  }
}
