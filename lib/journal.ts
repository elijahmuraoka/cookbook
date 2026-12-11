import { z } from "zod";
import { RequestError, idSchema, mediaSchema, type Book } from "./model";

export const cookSchema = z.object({
  recipeId: idSchema,
  cookedOn: z.iso.date().nullable(),
  changes: z.string().trim().max(2400),
  notes: z.string().trim().max(2400),
  rating: z.number().int().min(1).max(5).nullable(),
  photos: z.array(mediaSchema).max(8).refine(photos => new Set(photos.map(photo => photo.id)).size === photos.length,
    "Use each photo only once."),
});

const tasteText = z.string().trim().max(1600);
export const tasteSchema = z.object({ likes: tasteText, avoids: tasteText, equipment: tasteText, notes: tasteText });
export const observationSchema = z.object({ cookId: idSchema, text: z.string().trim().min(1).max(400) });
export const observationCorrectionSchema = observationSchema.pick({ text: true }).extend({
  expectedText: observationSchema.shape.text,
  expectedCookRevision: z.number().int().positive().optional(),
});

export type CookInput = z.infer<typeof cookSchema>;
export type Cook = CookInput & { id: string; revision: number; recipeRevision: number; editedAt: string };
export type Taste = z.infer<typeof tasteSchema>;
export type Observation = z.infer<typeof observationSchema> & { id: string };

export const emptyTaste: Taste = { likes: "", avoids: "", equipment: "", notes: "" };

export function feedbackForCook(book: Pick<Book, "observations" | "pendingObservations">, id: string) {
  return {
    observations: book.observations?.filter(item => item.cookId === id) ?? [],
    pendingObservations: book.pendingObservations?.filter(item => item.cookId === id) ?? [],
  };
}

export function hasFeedback(cook: CookInput) {
  return !!(cook.notes || cook.changes || cook.rating !== null);
}

// Keep paused notes out of the active list even for older readers.
function pauseChangedFeedback(book: Book, previous: Cook, next: CookInput) {
  if (previous.changes === next.changes && previous.notes === next.notes && previous.rating === next.rating) return;
  const linked = book.observations?.filter(item => item.cookId === previous.id);
  if (!linked?.length) return;
  book.pendingObservations = [...(book.pendingObservations ?? []), ...linked];
  book.observations = book.observations?.filter(item => item.cookId !== previous.id);
}

export function saveCook(book: Book, id: string, expectedRevision: number, content: CookInput, recipeRevision?: number): Cook {
  const recipe = book.recipes.find(item => item.id === content.recipeId);
  if (!recipe) throw new RequestError(404, "Save a recipe before logging a cook.");
  if (recipeRevision !== undefined && (!Number.isSafeInteger(recipeRevision) || recipeRevision < 1 || recipeRevision > recipe.revision)) {
    throw new RequestError(422, "This recipe revision does not exist.");
  }
  const cooks = book.cooks ??= [];
  const index = cooks.findIndex(cook => cook.id === id);
  const previous = cooks[index];
  if (previous && previous.recipeId !== content.recipeId) {
    throw new RequestError(409, "This cook belongs to another recipe.");
  }
  if (previous && recipeRevision !== undefined && recipeRevision !== previous.recipeRevision) {
    throw new RequestError(409, "This cook was logged against another recipe revision.");
  }
  const revision = previous?.revision ?? 0;
  if (previous && (revision === expectedRevision || revision === expectedRevision + 1)
      && JSON.stringify(cookSchema.parse(previous)) === JSON.stringify(content)) return previous;
  if (expectedRevision !== revision) throw new RequestError(409, "This cook changed. Reopen it before saving again.");
  const cook: Cook = {
    ...content, id, revision: revision + 1, recipeRevision: previous?.recipeRevision ?? recipeRevision ?? recipe.revision,
    editedAt: new Date().toISOString(),
  };
  if (previous) {
    pauseChangedFeedback(book, previous, cook);
    cooks[index] = cook;
  } else cooks.push(cook);
  return cook;
}

export function recordObservation(book: Book, id: string, input: z.infer<typeof observationSchema>): Observation {
  if (book.pendingObservations?.some(item => item.id === id || (item.cookId === input.cookId && item.text === input.text))) {
    throw new RequestError(409, "This observation is waiting for owner review in Settings.");
  }
  const observations = book.observations ??= [];
  const previous = observations.find(item => item.id === id);
  if (previous) {
    if (previous.cookId === input.cookId && previous.text === input.text) return previous;
    throw new RequestError(409, "This observation ID was already used for different feedback.");
  }
  const cook = book.cooks?.find(item => item.id === input.cookId);
  if (!cook || !hasFeedback(cook)) {
    throw new RequestError(422, "Record the cook feedback that supports this observation first.");
  }
  const observation = { id, ...input };
  observations.push(observation);
  return observation;
}

export function correctObservation(book: Book, id: string, input: z.infer<typeof observationCorrectionSchema>): Observation {
  const pending = book.pendingObservations?.find(item => item.id === id);
  const observation = pending ?? book.observations?.find(item => item.id === id);
  if (!observation) throw new RequestError(404, "This observation is no longer in the cookbook.");
  if (pending && input.expectedCookRevision === undefined) {
    throw new RequestError(409, "Open Settings to review the updated cook first.");
  }
  const cook = book.cooks?.find(item => item.id === observation.cookId);
  if (input.expectedCookRevision !== undefined && input.expectedCookRevision !== cook?.revision) {
    throw new RequestError(409, "This cook changed. Reload it before reviewing the observation.");
  }
  if (!pending && observation.text === input.text) return observation;
  if (observation.text !== input.expectedText) {
    throw new RequestError(409, "This observation changed. Reload it before saving again.");
  }
  if (pending) {
    if (!cook || !hasFeedback(cook)) throw new RequestError(422, "Add feedback to this cook before using the observation.");
    removePending(book, id);
    (book.observations ??= []).push(pending);
  }
  observation.text = input.text;
  return observation;
}

function removePending(book: Book, id: string) {
  if (!book.pendingObservations) return;
  book.pendingObservations = book.pendingObservations.filter(item => item.id !== id);
  if (!book.pendingObservations.length) delete book.pendingObservations;
}

export function forgetObservation(book: Book, id: string) {
  removePending(book, id);
  book.observations = book.observations?.filter(item => item.id !== id);
}
