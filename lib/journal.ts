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
});

export type CookInput = z.infer<typeof cookSchema>;
export type Cook = CookInput & { id: string; revision: number; recipeRevision: number; editedAt: string };
export type Taste = z.infer<typeof tasteSchema>;
export type Observation = z.infer<typeof observationSchema> & { id: string };

export const emptyTaste: Taste = { likes: "", avoids: "", equipment: "", notes: "" };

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
  if (previous) cooks[index] = cook;
  else cooks.push(cook);
  return cook;
}

export function recordObservation(book: Book, id: string, input: z.infer<typeof observationSchema>): Observation {
  const observations = book.observations ??= [];
  const previous = observations.find(item => item.id === id);
  if (previous) {
    if (previous.cookId === input.cookId && previous.text === input.text) return previous;
    throw new RequestError(409, "This observation ID was already used for different feedback.");
  }
  const cook = book.cooks?.find(item => item.id === input.cookId);
  if (!cook || (!cook.notes && !cook.changes && cook.rating === null)) {
    throw new RequestError(422, "Record the cook feedback that supports this observation first.");
  }
  const observation = { id, ...input };
  observations.push(observation);
  return observation;
}

export function correctObservation(book: Book, id: string, input: z.infer<typeof observationCorrectionSchema>): Observation {
  const observation = book.observations?.find(item => item.id === id);
  if (!observation) throw new RequestError(404, "This observation is no longer in the cookbook.");
  if (observation.text === input.text) return observation;
  if (observation.text !== input.expectedText) {
    throw new RequestError(409, "This observation changed. Reload it before saving again.");
  }
  observation.text = input.text;
  return observation;
}
