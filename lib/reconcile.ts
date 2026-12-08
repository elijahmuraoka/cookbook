import type { CookInput } from "./journal";
import type { Draft } from "./model";

export type Choice = "mine" | "saved";
export type ConflictingField = { label: string; mine: unknown; saved: unknown };

function reconciler(choices: Record<string, Choice>) {
  const conflicts: ConflictingField[] = [];
  function field<T>(label: string, original: T, working: T, latest: T): T {
    const same = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
    if (same(working, original)) return latest;
    if (same(latest, original) || same(working, latest)) return working;
    conflicts.push({ label, mine: working, saved: latest });
    return choices[label] === "saved" ? latest : working;
  }
  return { field, conflicts };
}

export function reconcileDraft(base: Draft, mine: Draft, saved: Draft, choices: Record<string, Choice> = {}) {
  const { field, conflicts } = reconciler(choices);
  const draft = {
    title: field("Recipe name", base.title, mine.title, saved.title),
    summary: field("Description", base.summary, mine.summary, saved.summary),
    duration: field("Time", base.duration, mine.duration, saved.duration),
    yield: field("Yield", base.yield, mine.yield, saved.yield),
    ingredients: field("Ingredients", base.ingredients, mine.ingredients, saved.ingredients),
    method: field("Method", base.method, mine.method, saved.method),
    photos: field("Dish photos", base.photos, mine.photos, saved.photos),
    cover: field("Cover photo", base.cover, mine.cover, saved.cover),
    chefNotes: field("Chef notes", base.chefNotes ?? "", mine.chefNotes ?? "", saved.chefNotes ?? ""),
    source: {
      credit: field("Source credit", base.source.credit, mine.source.credit, saved.source.credit),
      note: field("Review notes", base.source.note, mine.source.note, saved.source.note),
      photo: field("Original card", base.source.photo, mine.source.photo, saved.source.photo),
      references: field("Reference photos", base.source.references, mine.source.references, saved.source.references),
    },
  };
  const coverNeedsReview = !!draft.cover && !draft.photos.some(photo => photo.id === draft.cover);
  if (coverNeedsReview) draft.cover = null;
  return { draft, conflicts, coverNeedsReview };
}

export function reconcileCook(base: CookInput, mine: CookInput, saved: CookInput, choices: Record<string, Choice> = {}) {
  const { field, conflicts } = reconciler(choices);
  const content = {
    recipeId: base.recipeId,
    cookedOn: field("Cooked on", base.cookedOn, mine.cookedOn, saved.cookedOn),
    changes: field("What changed?", base.changes, mine.changes, saved.changes),
    notes: field("How did it turn out?", base.notes, mine.notes, saved.notes),
    rating: field("Rating", base.rating, mine.rating, saved.rating),
    photos: field("Cook photos", base.photos, mine.photos, saved.photos),
  };
  return { content, conflicts };
}
