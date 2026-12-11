import { randomBytes } from "node:crypto";
import { z, ZodError } from "zod";
import {
  agentCredential, ownerSignedIn, requireOwner, requireSameOrigin,
  secretEqual, secretHash, signInCookie, signOutCookie,
} from "./auth";
import {
  approve, blankDraft, captureSchema, contentSchema, idSchema, maxUploadBytes, mediaId,
  RequestError, requireMediaRole, revisionSchema, saveDraft, saveSchema, settingsSchema, type Book, type Draft,
} from "./model";
import {
  cookSchema, correctObservation, emptyTaste, feedbackForCook, forgetObservation, observationCorrectionSchema, observationSchema, recordObservation, saveCook, tasteSchema,
} from "./journal";
import { imageTypes, preparePhoto } from "./media";
import { activeShare, createShare, guestCanReadPhoto, guestOrigin, shareByToken, validGuestToken } from "./sharing";
import { changeBook, mediaExists, readBook, readMedia, writeMedia } from "./store";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

function json(value: unknown, status = 200, extra?: HeadersInit): Response {
  return Response.json(value, { status, headers: { ...headers, ...extra } });
}

async function body(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new RequestError(415, "Send JSON for this action.");
  }
  try { return await request.json(); }
  catch { throw new RequestError(400, "The request was incomplete. Try again."); }
}

async function form(request: Request): Promise<FormData> {
  if (Number(request.headers.get("content-length")) > maxUploadBytes + 85_000) {
    throw new RequestError(413, "Choose an image under 3.8 MB.");
  }
  try { return await request.formData(); }
  catch { throw new RequestError(400, "The upload was interrupted. Select the photo and try again."); }
}

function ownerBook(book: Book, includePending: boolean) {
  return {
    ...(includePending && book.pendingObservations ? { pendingObservations: book.pendingObservations } : {}),
    settings: book.settings, started: book.started, agentPaired: !!book.agentHash,
    cookingAgentPaired: !!book.cookingAgentHash, sharingEnabled: !!guestOrigin(),
    cooks: book.cooks ?? [], taste: book.taste ?? emptyTaste, observations: book.observations ?? [],
    recipes: book.recipes.map(({ id, revision, editedAt, draft, published, captureSignature }) =>
      ({ id, revision, editedAt, draft, published, fromAgent: !!captureSignature })),
  };
}

function requireAgent(book: Book, token: string, cookingOnly = false) {
  const digest = secretHash(token);
  if (book.cookingAgentHash && secretEqual(book.cookingAgentHash, digest)) return;
  if (!cookingOnly && book.agentHash && secretEqual(book.agentHash, digest)) return;
  throw new RequestError(401, "The cookbook token is invalid or was revoked.");
}

function canCook(section: string, id: string | undefined, action: string | undefined, method: string) {
  if (action) return false;
  if (section === "book") return !id && method === "GET";
  if (section === "recipes" || section === "cooks" || section === "observations") return !!id && method === "PUT";
  return section === "media" && (id ? method === "GET" : method === "POST");
}

async function validateMedia(content: Draft, previous: Draft | undefined, publishedPhotos: string[] = []) {
  // Existing untyped pilot objects may stay attached in their original role.
  const oldDishIds = [...(previous?.photos ?? []).map(photo => photo.id), ...publishedPhotos];
  const oldSourceIds = [previous?.source.photo, ...(previous?.source.references ?? [])].flatMap(photo => photo ? [photo.id] : []);
  const sources = [content.source.photo, ...(content.source.references ?? [])].flatMap(photo => photo ? [photo.id] : []);
  for (const photo of content.photos) requireMediaRole(photo.id, "dish", oldDishIds);
  for (const id of sources) requireMediaRole(id, "source", oldSourceIds);
  const files = content.photos.flatMap(photo => {
    if (!photo.original) return [photo.id];
    requireMediaRole(photo.original, "source", []);
    return [photo.id, photo.original];
  });
  files.push(...sources);
  if (!(await Promise.all(files.map(mediaExists))).every(Boolean)) {
    throw new RequestError(422, "An attached photo is missing. Reattach it before saving or approving.");
  }
}

async function agentCapture(request: Request): Promise<Response> {
  const token = agentCredential(request);
  const currentBook = (await readBook()).book;
  requireAgent(currentBook, token);
  const data = await form(request);
  const metadata = data.get("recipe");
  if (typeof metadata !== "string" || metadata.length > 75_000) throw new RequestError(400, "Include a recipe JSON field.");
  let raw: unknown;
  try { raw = JSON.parse(metadata); }
  catch { throw new RequestError(400, "The recipe field is not valid JSON."); }
  const { requestId, credit, reviewNote, ...fields } = captureSchema.parse(raw);
  const file = data.get("sourcePhoto");
  if (file && !(file instanceof File)) throw new RequestError(400, "Attach the source card as an image file.");
  const image = file instanceof File ? await preparePhoto(file, true) : undefined;
  const source = { credit, note: reviewNote, photo: image
    ? { id: image.id, alt: "Original source for " + fields.title } : null };
  const draft = contentSchema.parse({ ...blankDraft(), ...fields, source });
  const signature = secretHash(JSON.stringify(draft));
  const existingCapture = currentBook.recipes.find(item => item.id === requestId);
  if (existingCapture && existingCapture.captureSignature !== signature) {
    throw new RequestError(409, "This request ID was already used for different recipe content.");
  }
  if (!existingCapture && currentBook.recipes.length >= 500) {
    throw new RequestError(409, "This cookbook has reached its 500-recipe limit.");
  }
  if (image) await writeMedia(image.id, image.bytes, image.mime);

  const result = await changeBook(book => {
    // Recheck in the transaction so revocation wins a concurrent capture.
    requireAgent(book, token);
    const existing = book.recipes.find(item => item.id === requestId);
    if (existing) {
      if (existing.captureSignature !== signature) throw new RequestError(409, "This request ID was already used for different recipe content.");
      return { created: false, id: existing.id };
    }
    const saved = saveDraft(book, requestId, 0, draft);
    saved.captureSignature = signature;
    return { created: true, id: saved.id };
  });
  return json({ ...result, editPath: "/#edit/" + result.id }, result.created ? 201 : 200);
}

async function photoResponse(photo: string) {
  const bytes = await readMedia(photo);
  if (!bytes) throw new RequestError(404, "Photo not found.");
  return new Response(bytes, { headers: { ...headers, "Content-Type": imageTypes[photo.split(".").at(-1)!] } });
}

export async function handle(request: Request, segments: string[]): Promise<Response> {
  try {
    const [section, id, action] = segments;
    const method = request.method;
    if (section === "agent" && id === "capture" && !action && method === "POST") return await agentCapture(request);
    if (section === "guest" && id && method === "GET" && (segments.length === 2 || segments.length === 3)) {
      if (!guestOrigin() || !validGuestToken(id)) throw new RequestError(404, "This share link is unavailable.");
      const share = shareByToken((await readBook()).book, id);
      if (!share) throw new RequestError(404, "This share link is unavailable.");
      if (action) {
        if (!guestCanReadPhoto(share, action)) throw new RequestError(404, "Photo not found.");
        return await photoResponse(action);
      }
      return json({ settings: share.settings, recipes: share.recipes, single: share.target !== "book" });
    }
    if (section === "session" && !id) {
      if (method === "GET") return json({ signedIn: ownerSignedIn(request) });
      requireSameOrigin(request);
      if (method === "POST") {
        const { key } = z.object({ key: z.string().min(1).max(160) }).parse(await body(request));
        return json({ signedIn: true }, 200, { "Set-Cookie": signInCookie(request, key.trim()) });
      }
      if (method === "DELETE") return json({ signedIn: false }, 200, { "Set-Cookie": signOutCookie(request) });
    }
    const cookingToken = request.headers.has("authorization") ? agentCredential(request) : undefined;
    if (cookingToken) {
      requireAgent((await readBook()).book, cookingToken, true);
      if (!canCook(section, id, action, method)) throw new RequestError(403, "This action needs the cookbook owner.");
    } else {
      requireOwner(request);
      if (method !== "GET") requireSameOrigin(request);
    }
    const changeAsActor = <T>(change: (book: Book) => T) => changeBook(book => {
      if (cookingToken) requireAgent(book, cookingToken, true);
      return change(book);
    });

    if (section === "book" && !id && method === "GET") return json(ownerBook((await readBook()).book, !cookingToken));
    if (section === "shares" && id && segments.length === 2) {
      const origin = guestOrigin();
      if (!origin) throw new RequestError(404, "Guest links are not enabled.");
      if (id !== "book") idSchema.parse(id);
      if (method === "DELETE") {
        await changeBook(book => { book.shares = book.shares?.filter(item => item.target !== id); });
        return json({ share: null });
      }
      if (method === "GET" || method === "POST") {
        const share = method === "POST" ? await changeBook(book => createShare(book, id))
          : activeShare((await readBook()).book, id);
        return json({ share: share ? { url: origin + "/share/" + share.token, expiresAt: share.expiresAt } : null });
      }
    }
    if (section === "settings" && !id && method === "PUT") {
      const settings = settingsSchema.parse(await body(request));
      await changeBook(book => { book.started = true; book.settings = settings; });
      return json({ settings });
    }
    if (section === "taste" && !id && method === "PUT") {
      const taste = tasteSchema.parse(await body(request));
      await changeBook(book => { book.taste = taste; });
      return json({ taste });
    }
    if (section === "cooks" && id && !action && method === "PUT") {
      const cookId = idSchema.parse(id);
      const { expectedRevision, recipeRevision, content } = revisionSchema.extend({
        recipeRevision: z.number().int().positive().optional(), content: cookSchema,
      }).parse(await body(request));
      const existing = (await readBook()).book.cooks?.find(cook => cook.id === cookId);
      for (const photo of content.photos) requireMediaRole(photo.id, "dish", existing?.photos.map(item => item.id) ?? []);
      const media = content.photos.flatMap(photo => {
        if (!photo.original) return [photo.id];
        requireMediaRole(photo.original, "source", []);
        return [photo.id, photo.original];
      });
      if (!(await Promise.all(media.map(mediaExists))).every(Boolean)) {
        throw new RequestError(422, "A cook photo is missing. Reattach it and try again.");
      }
      return json(await changeAsActor(book => {
        const cook = saveCook(book, cookId, expectedRevision, content, recipeRevision);
        return cookingToken ? cook : { ...cook, feedback: feedbackForCook(book, cookId) };
      }));
    }
    if (section === "observations" && id && !action) {
      const observationId = idSchema.parse(id);
      if (method === "PUT") {
        const observation = observationSchema.parse(await body(request));
        return json(await changeAsActor(book => recordObservation(book, observationId, observation)));
      }
      if (method === "PATCH") {
        const correction = observationCorrectionSchema.parse(await body(request));
        return json(await changeBook(book => correctObservation(book, observationId, correction)));
      }
      if (method === "DELETE") {
        await changeBook(book => forgetObservation(book, observationId));
        return json({ removed: true });
      }
    }
    if (section === "recipes" && id && !action && method === "PUT") {
      const recipeId = idSchema.parse(id);
      const { expectedRevision, content } = saveSchema.parse(await body(request));
      const { book } = await readBook();
      const existing = book.recipes.find(item => item.id === recipeId);
      if ((existing?.revision ?? 0) !== expectedRevision) {
        // Check an idempotent retry without accepting an outdated edit.
        saveDraft(book, recipeId, expectedRevision, content);
      }
      await validateMedia(content, existing?.draft, existing?.published?.content.photos.map(photo => photo.id));
      const { captureSignature, ...recipe } = await changeAsActor(book => saveDraft(book, recipeId, expectedRevision, content));
      return json({ ...recipe, fromAgent: !!captureSignature });
    }
    if (section === "recipes" && id && action === "approve" && method === "POST" && segments.length === 3) {
      const recipeId = idSchema.parse(id);
      const { expectedRevision } = revisionSchema.parse(await body(request));
      const existing = (await readBook()).book.recipes.find(item => item.id === recipeId);
      if (existing && existing.revision === expectedRevision) {
        await validateMedia(existing.draft, existing.draft);
      }
      return json(await changeBook(book => approve(book, recipeId, expectedRevision)));
    }
    if (section === "media" && !id && method === "POST") {
      const data = await form(request);
      const file = data.get("image");
      if (!(file instanceof File)) throw new RequestError(400, "Choose a photo to upload.");
      const image = await preparePhoto(file, data.get("kind") === "source");
      const original = data.get("converted") === "true" ? undefined : image.original;
      if (original) await writeMedia(original.id, original.bytes, original.mime);
      await writeMedia(image.id, image.bytes, image.mime);
      return json({ id: image.id, alt: "", original: original?.id }, 201);
    }
    if (section === "media" && id && !action && method === "GET") {
      const photo = mediaId.parse(id);
      return await photoResponse(photo);
    }
    if (section === "agent" && (id === "pair" || id === "cooking-pair") && !action) {
      const key = id === "pair" ? "agentHash" : "cookingAgentHash";
      if (method === "POST") {
        const token = "cbk_" + randomBytes(32).toString("base64url");
        await changeBook(book => { book[key] = secretHash(token); });
        return json({ token }, 201);
      }
      if (method === "DELETE") {
        await changeBook(book => { delete book[key]; });
        return json({ paired: false });
      }
    }
    throw new RequestError(404, "This cookbook page could not be found.");
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const field = String(first.path[0] ?? "input");
      const position = typeof first.path[1] === "number" ? first.path[1] + 1 : null;
      const label = position && field === "method" ? "method step " + position
        : position && field === "ingredients" ? "ingredient " + position : field;
      return json({ error: label === "title" ? "Enter a recipe name under 140 characters." : "Check " + label + ": " + first.message }, 422);
    }
    // Provider messages can include credentials or private object locations.
    console.error("Cookbook request failed", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "The cookbook is temporarily unavailable. Your unsaved changes are still in this browser." }, 503);
  }
}
