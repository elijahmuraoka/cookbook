import { randomBytes } from "node:crypto";
import { idSchema, mediaId, readerContent, RequestError, settingsSchema, type Book, type ShareSnapshot } from "./model";

const shareLifetime = 30 * 24 * 60 * 60 * 1000;
const tokenShape = /^[A-Za-z0-9_-]{32}$/;

export function guestOrigin() {
  try {
    const url = new URL(process.env.COOKBOOK_GUEST_ORIGIN ?? "");
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return undefined;
    if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
      return url.origin;
    }
  } catch { /* Guest access is disabled when no valid origin is configured. */ }
}

export function activeShare(book: Book, target: string, now = Date.now()) {
  return book.shares?.find(share => share.target === target && share.expiresAt > now);
}

export function createShare(book: Book, target: string, now = Date.now()): ShareSnapshot {
  if (target !== "book" && !idSchema.safeParse(target).success) throw new RequestError(404, "Recipe unavailable.");
  const existing = activeShare(book, target, now);
  if (existing) return existing;
  const sourcePhotos = new Set(book.recipes.flatMap(recipe => recipe.draft.source.photo?.id ?? []));
  const recipes: ShareSnapshot["recipes"] = [];
  for (const recipe of book.recipes) {
    if (!recipe.published || (target !== "book" && recipe.id !== target)) continue;
    const content = structuredClone(readerContent(recipe.published.content));
    content.photos = content.photos.filter(photo =>
      mediaId.safeParse(photo.id).success && !photo.id.startsWith("source-") && !sourcePhotos.has(photo.id));
    if (!content.photos.some(photo => photo.id === content.cover)) content.cover = null;
    const { revision, approvedAt } = recipe.published;
    recipes.push({ id: recipe.id, published: { revision, approvedAt, content } });
  }
  if (!recipes.length) throw new RequestError(422, "Approve a recipe before sharing.");
  const settings = settingsSchema.parse(book.settings);
  if (target !== "book") settings.name = "Recipe";
  const share = { target, token: randomBytes(24).toString("base64url"), expiresAt: now + shareLifetime, settings, recipes };
  book.shares = [...(book.shares ?? []).filter(item => item.expiresAt > now), share];
  return share;
}

export function shareByToken(book: Book, token: string, now = Date.now()) {
  return book.shares?.find(share => share.token === token && share.expiresAt > now);
}

export function validGuestToken(token: string) {
  return tokenShape.test(token);
}

export function guestCanReadPhoto(share: ShareSnapshot, photo: string) {
  return mediaId.safeParse(photo).success && !photo.startsWith("source-") &&
    share.recipes.some(recipe => recipe.published.content.photos.some(item => item.id === photo));
}
