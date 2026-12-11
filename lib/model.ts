import { z } from "zod";
import type { Cook, Observation, Taste } from "./journal";

export const maxLineLength = 500;
export const maxRecipeLines = 100;
const line = z.string().trim().max(maxLineLength);
const recipeLines = z.array(line.min(1)).max(maxRecipeLines);
export const maxUploadBytes = 3_800_000;
export const idSchema = z.uuid();
export const themeSchema = z.enum(["terracotta", "olive", "blueberry"]);
const displaySchema = z.enum(["system", "light", "dark"]);
const themeColor = z.string().regex(/^#[0-9a-f]{6}$/i).toLowerCase();
export const mediaId = z.string().regex(/^(?:(?:dish|source)-)?[0-9a-f]{64}\.(jpe?g|png|webp|avif)$/);
export const mediaSchema = z.object({ id: mediaId, alt: line, original: mediaId.optional() });
export const sourceSchema = z.object({
  credit: line, note: z.string().trim().max(1500), photo: mediaSchema.nullable(),
  references: z.array(mediaSchema).max(8).optional(),
});

export const contentSchema = z.object({
  title: z.string().trim().min(1).max(140),
  summary: z.string().trim().max(1200),
  duration: z.string().trim().max(70),
  yield: z.string().trim().max(70),
  ingredients: recipeLines,
  method: recipeLines,
  photos: z.array(mediaSchema).max(8),
  cover: mediaId.nullable(),
  source: sourceSchema,
  chefNotes: z.string().trim().max(1500).optional(),
}).superRefine((content, context) => {
  const ids = content.photos.map(photo => photo.id);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: "custom", path: ["photos"], message: "A photo can appear only once." });
  }
  if (content.cover && !ids.includes(content.cover)) {
    context.addIssue({ code: "custom", path: ["cover"], message: "Choose a cover from the dish photos." });
  }
  const sources = [content.source.photo, ...(content.source.references ?? [])].flatMap(photo => photo ? [photo.id] : []);
  if (new Set(sources).size !== sources.length || sources.some(id => ids.includes(id))) {
    context.addIssue({ code: "custom", path: ["source"], message: "Attach each source photo once." });
  }
});

export const settingsSchema = z.object({
  name: z.string().trim().min(1).max(64),
  theme: themeSchema,
  display: displaySchema.optional(),
  accentColor: themeColor.optional(),
  secondaryColor: themeColor.optional(),
});
export const saveSchema = z.object({ expectedRevision: z.number().int().nonnegative(), content: contentSchema });
export const revisionSchema = saveSchema.pick({ expectedRevision: true });
export const captureSchema = z.object({
  requestId: idSchema,
  title: z.string().trim().min(1).max(140),
  summary: z.string().trim().max(1200).default(""),
  duration: z.string().trim().max(70).default(""),
  yield: z.string().trim().max(70).default(""),
  ingredients: recipeLines.default([]),
  method: recipeLines.default([]),
  credit: line.default(""),
  reviewNote: z.string().trim().max(1500).default(""),
  chefNotes: z.string().trim().max(1500).optional(),
});

export type Theme = z.infer<typeof themeSchema>;
export type Display = z.infer<typeof displaySchema>;
export type Media = z.infer<typeof mediaSchema>;
export type Draft = z.infer<typeof contentSchema>;
export type ReaderContent = Omit<Draft, "source">;
export type Published = { revision: number; approvedAt: string; content: ReaderContent };
export type Recipe = {
  id: string;
  revision: number;
  editedAt: string;
  draft: Draft;
  published?: Published;
  captureSignature?: string;
};
export type BookSettings = z.infer<typeof settingsSchema>;
export type SharedBook = {
  settings: BookSettings;
  recipes: { id: string; published: Published }[];
};
export type ShareSnapshot = SharedBook & { target: string; token: string; expiresAt: number };
export type Book = {
  version: 1;
  settings: BookSettings;
  started: boolean;
  recipes: Recipe[];
  agentHash?: string;
  cookingAgentHash?: string;
  cooks?: Cook[];
  taste?: Taste;
  observations?: Observation[];
  shares?: ShareSnapshot[];
};

export function emptyBook(): Book {
  return { version: 1, settings: { name: "The Family Cookbook", theme: "terracotta" }, started: false, recipes: [] };
}

export function blankDraft(): Draft {
  return { title: "", summary: "", duration: "", yield: "", ingredients: [], method: [],
    photos: [], cover: null, source: { credit: "", note: "", photo: null } };
}

export function readerContent(draft: ReaderContent): ReaderContent {
  const { title, summary, duration, yield: servings, ingredients, method, photos, cover, chefNotes } = draft;
  return { title, summary, duration, yield: servings, ingredients, method, photos: photos.map(({ id, alt }) => ({ id, alt })), cover,
    ...(chefNotes ? { chefNotes } : {}) };
}

export function requireMediaRole(id: string, role: "dish" | "source", previouslyAttached: string[]): void {
  const other = role === "dish" ? "source-" : "dish-";
  if (id.startsWith(other) || (!id.startsWith(role + "-") && !previouslyAttached.includes(id))) {
    throw new RequestError(422, role === "dish" ? "Choose a dish photo for the reader." : "Attach the original card in the source field.");
  }
}

export function missingForApproval(content: ReaderContent): string[] {
  const missing: string[] = [];
  if (!content.ingredients.length) missing.push("ingredients");
  if (!content.method.length) missing.push("method steps");
  if (!content.cover) missing.push("a dish cover photo");
  return missing;
}

export function matchesRecipe(query: string, ...fields: (string | string[])[]): boolean {
  const normalize = (text: string) => text.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const haystack = normalize(fields.flat().join(" "));
  return normalize(query).trim().split(/\s+/).filter(Boolean).every(term => haystack.includes(term));
}

export class RequestError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function saveDraft(book: Book, id: string, expected: number, content: Draft): Recipe {
  const existing = book.recipes.find(item => item.id === id);
  const revision = existing?.revision ?? 0;
  const { chefNotes, ...fields } = content;
  const notes = chefNotes ?? existing?.draft.chefNotes;
  const draft = notes ? { ...fields, chefNotes: notes } : fields;
  if (existing && (revision === expected || revision === expected + 1)
    && JSON.stringify(existing.draft) === JSON.stringify(draft)) return existing;
  if (revision !== expected) {
    throw new RequestError(409, "A newer draft is saved. Your changes are still here. Review the saved version before trying again.");
  }
  if (!existing && book.recipes.length >= 500) throw new RequestError(409, "This cookbook has reached its 500-recipe limit.");
  const saved = { ...existing, id, draft, revision: revision + 1, editedAt: new Date().toISOString() };
  if (existing) book.recipes[book.recipes.indexOf(existing)] = saved;
  else book.recipes.unshift(saved);
  return saved;
}

export function approve(book: Book, id: string, expected: number): Published {
  const recipe = book.recipes.find(item => item.id === id);
  if (!recipe) throw new RequestError(404, "Recipe not found.");
  if (recipe.revision !== expected) throw new RequestError(409, "This draft changed after you previewed it. Open the updated preview to approve it.");
  if (recipe.published?.revision === expected) return recipe.published;
  const content = readerContent(recipe.draft);
  const missing = missingForApproval(content);
  if (missing.length) throw new RequestError(422, "Before approving, add " + missing.join(", ") + ".");
  recipe.published = { revision: expected, approvedAt: new Date().toISOString(), content };
  return recipe.published;
}
