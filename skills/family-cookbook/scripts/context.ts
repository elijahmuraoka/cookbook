import { textSearch } from "./search";

// This skill is also installed on its own, without the web application's dependencies.
type Photo = { id: string; alt: string };
type Content = {
  title: string; summary: string; duration: string; yield?: string; ingredients: string[]; method: string[]; chefNotes?: string;
  photos?: Photo[]; source?: { credit?: string; photo?: Photo | null; references?: Photo[] };
};
type Recipe = {
  id: string; revision: number; editedAt: string; draft: Content; published?: { revision: number; content: Content };
};
type Cook = {
  id: string; recipeId: string; recipeRevision: number; cookedOn: string | null;
  editedAt: string; changes: string; notes: string; rating: number | null; photos?: Photo[];
};
type Observation = { id: string; cookId: string; text: string };
type Taste = Record<"likes" | "avoids" | "equipment" | "notes", string>;
type Book = { recipes: Recipe[]; cooks: Cook[]; observations: Observation[]; taste: Taste };

export function privateUrl(origin: URL, view: "edit" | "read" | "cook", id: string) {
  return new URL("/#" + view + "/" + encodeURIComponent(id), origin).href;
}

export function historyUrl(origin: URL, cook: Pick<Cook, "recipeId" | "id">) {
  return privateUrl(origin, "edit", cook.recipeId) + "/cook/" + encodeURIComponent(cook.id);
}

export function recipeLinks(origin: URL, recipe: {
  id: string; published?: unknown; draft?: { ingredients?: unknown[]; method?: unknown[] };
}) {
  const completeDraft = recipe.draft?.ingredients?.length && recipe.draft.method?.length;
  const view = recipe.published ? "read" : completeDraft ? "cook" : undefined;
  return {
    recipeUrl: privateUrl(origin, "edit", recipe.id),
    cookUrl: view ? privateUrl(origin, view, recipe.id) : undefined,
  };
}

function wordKey(word: string) {
  const lower = word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (lower.length > 4 && lower.endsWith("ies")) return lower.slice(0, -3) + "y";
  if (lower.endsWith("oes")) return lower.slice(0, -2);
  if (lower.length > 3 && lower.endsWith("s") && !/(ss|is|us)$/.test(lower)) return lower.slice(0, -1);
  return lower;
}

function words(text: string) {
  return (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(wordKey);
}

function hits(text: string, terms: string[]) {
  if (!terms.length) return 0;
  const tokens = new Set(words(text));
  return terms.filter(term => tokens.has(term)).length;
}

function groupBy<T>(values: T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const id = key(value);
    const group = groups.get(id);
    if (group) group.push(value);
    else groups.set(id, [value]);
  }
  return groups;
}

// An edit to a dated cook must not make it look like a new attempt.
// When a date is unknown, use the log timestamp only for ordering.
function cookOrder(cook: Cook) {
  const day = cook.cookedOn ?? cook.editedAt.slice(0, 10);
  return day + " " + cook.editedAt;
}

function excerpt(text: string, length: number, terms: string[]) {
  if (text.length <= length) return text;
  let start = 0;
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    if (!terms.includes(wordKey(match[0]))) continue;
    if (match.index + match[0].length >= length) start = Math.max(0, match.index - Math.floor(length / 3));
    break;
  }
  start = Math.min(start, text.length - length + 1);
  const end = start + length - (start > 0 ? 1 : 0);
  if (end >= text.length) return (start > 0 ? "…" : "") + text.slice(start);
  return (start > 0 ? "…" : "") + text.slice(start, end - 1) + "…";
}

export function cookbookContext(origin: URL, book: Book, args: string[]) {
  if (!Array.isArray(book.recipes) || !Array.isArray(book.cooks) || !Array.isArray(book.observations)
    || !["likes", "avoids", "equipment", "notes"].every(key => typeof book.taste?.[key as keyof Taste] === "string")) {
    throw new Error("Unsupported cookbook response. The agent could not read recipes, tastes and cook history.");
  }

  const terms = [...new Set(words(args.join(" ")))];
  const search = args.some(arg => arg.trim());
  const byCook = groupBy(book.observations, entry => entry.cookId);
  const byRecipe = groupBy(book.cooks, cook => cook.recipeId);

  const ranked = book.recipes.map(recipe => {
    const history = (byRecipe.get(recipe.id) ?? []).map(cook => {
      const observations = (byCook.get(cook.id) ?? []).map(note => ({ note, score: hits(note.text, terms) }))
        .sort((a, b) => b.score - a.score);
      const text = [cook.notes, cook.changes, ...observations.map(item => item.note.text)].join(" ");
      return { cook, observations, text };
    });

    function score(content: Content) {
      if (!terms.length) return 0;
      const ingredients = content.ingredients.join(" ");
      const all = [content.title, ingredients, content.summary, content.duration, content.chefNotes, content.source?.credit,
        ...content.method, ...history.map(item => item.text)].join(" ");
      const exactTitle = terms.length > 0 && words(content.title).join(" ") === terms.join(" ");
      return (exactTitle ? 1_000_000 : 0) + hits(all, terms) * 100
        + hits(content.title, terms) * 8 + hits(ingredients, terms) * 4;
    }
    const draftScore = score(recipe.draft);
    const published = recipe.published;
    const publishedScore = published ? score(published.content) : -1;
    const approved = published && publishedScore >= draftScore ? published : undefined;
    const latestCook = history.reduce((latest, { cook }) => {
      const order = cookOrder(cook);
      return order > latest ? order : latest;
    }, "");
    return { recipe, approved, history, latestCook, score: Math.max(draftScore, publishedScore) };
  }).filter(row => !search || row.score > 0)
    .sort((a, b) => b.score - a.score || b.latestCook.localeCompare(a.latestCook)
      || b.recipe.editedAt.localeCompare(a.recipe.editedAt) || a.recipe.id.localeCompare(b.recipe.id));

  // For an open question, leave room for one new idea alongside recent cooks.
  const shortlist = ranked.slice(0, 3);
  if (!search && shortlist[2]?.latestCook) {
    const idea = ranked.find(row => !row.latestCook);
    if (idea) shortlist[2] = idea;
  }

  const recipes = shortlist.map(({ recipe, approved, history }, rank) => {
    const content = approved?.content ?? recipe.draft;
    // Most requests can use one read. Never mix an approved recipe with its newer draft
    // or copy private source material into the cooking instructions.
    const directions = {
      summary: content.summary, ingredients: content.ingredients, method: content.method, chefNotes: content.chefNotes,
    };
    const complete = rank === 0 && Buffer.byteLength(JSON.stringify(directions)) <= 5 * 1024;
    const details = complete ? directions : {
      summary: excerpt(content.summary, 160, terms),
      ingredients: content.ingredients.map(line => ({ line, score: hits(line, terms) }))
        .sort((a, b) => b.score - a.score).slice(0, 5).map(item => excerpt(item.line, 100, terms)),
    };
    // Credits belong to the private draft. Approved editions contain their own frozen method and chef notes.
    const lines = [
      { field: "credit", text: approved ? "" : (content.source?.credit ?? "") },
      { field: "chefNotes", text: content.chefNotes ?? "" },
      ...content.method.map((text, index) => ({ field: "method", step: index + 1, text })),
    ];
    const supporting = lines.map(line => ({ line, score: hits(line.text, terms) }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    const evidence = supporting.slice(0, 3).map(({ line }) => ({ ...line, text: excerpt(line.text, 160, terms) }));
    // A dish name identifies the recipe. Only extra clues should promote an older attempt.
    const titleWords = new Set(words(content.title));
    const clues = terms.filter(term => !titleWords.has(term));
    const attempts = history.map(item => ({ ...item, score: hits(item.text, clues) }))
      .sort((a, b) => b.score - a.score || cookOrder(b.cook).localeCompare(cookOrder(a.cook)));
    const cooks = attempts.slice(0, 2).map(({ cook, observations }, index) => {
      const limit = rank === 0 && index === 0 ? 320 : 160;
      const notes = excerpt(cook.notes, limit, terms);
      const changes = excerpt(cook.changes, limit, terms);
      return {
        id: cook.id, recipeRevision: cook.recipeRevision, historyUrl: historyUrl(origin, cook),
        cookedOn: cook.cookedOn, rating: cook.rating, changes, notes,
        detailsTruncated: notes !== cook.notes || changes !== cook.changes,
        observations: observations.slice(0, 2).map(({ note }) => note),
        omittedObservations: Math.max(0, observations.length - 2),
      };
    });
    return {
      id: recipe.id, title: content.title, edition: approved ? "approved" : "draft",
      revision: approved?.revision ?? recipe.revision, ...recipeLinks(origin, { id: recipe.id, draft: content, published: approved }),
      duration: content.duration, yield: content.yield, ...details, detailsTruncated: !complete,
      evidence, omittedEvidence: supporting.length - evidence.length, cooks, omittedCooks: history.length - cooks.length,
    };
  });
  return {
    selection: search ? "text" : "recent", taste: book.taste,
    matchedRecipes: ranked.length, omittedRecipes: ranked.length - recipes.length, recipes,
  };
}

const photoLabels = {
  card: "handwritten original card scan photo",
  reference: "reference photo",
  dish: "dish photo",
  cook: "cook photo",
};
type PhotoKind = keyof typeof photoLabels;

export function findPhotos(origin: URL, book: Book, args: string[]) {
  if (!Array.isArray(book.recipes) || !Array.isArray(book.cooks)) {
    throw new Error("Unsupported cookbook response. The agent could not read photo metadata.");
  }
  const paging = args[0] === "--page";
  const page = paging ? Number(args[1]) : 1;
  const pageSize = 8;
  if (!Number.isSafeInteger(page * pageSize) || !Number.isInteger(page) || page < 1) {
    throw new Error("Choose a photo page starting at 1.");
  }
  const { terms, count } = textSearch(args.slice(paging ? 2 : 0).join(" "));
  const byRecipe = groupBy(book.cooks, cook => cook.recipeId);
  const results = book.recipes.flatMap(recipe => {
    const { title, source, photos } = recipe.draft;
    // A cover can also belong to a cook. Match each attachment first so words from
    // different photos never combine into a hit, then show each image once per recipe.
    const matches = new Map<string, { photo: Photo; kind: PhotoKind; score: number; cook?: Cook }>();
    function consider(photo: Photo, kind: PhotoKind, cook?: Cook) {
      const context = cook ? [cook.cookedOn, cook.notes, cook.changes]
        : kind === "dish" ? [] : [source?.credit];
      const label = photoLabels[kind];
      if (count([title, label, photo.alt, ...context].join(" ")) !== terms.length) return;
      const score = count(photo.alt) * 2 + count(label);
      const previous = matches.get(photo.id);
      if (!previous || score > previous.score) matches.set(photo.id, { photo, kind, score, cook });
    }
    for (const photo of photos ?? []) consider(photo, "dish");
    if (source?.photo) consider(source.photo, "card");
    for (const photo of source?.references ?? []) consider(photo, "reference");
    for (const cook of byRecipe.get(recipe.id) ?? []) {
      for (const photo of cook.photos ?? []) consider(photo, "cook", cook);
    }
    return [...matches.values()].map(({ photo, kind, score, cook }) => ({
      score, title, kind, caption: excerpt(photo.alt, 180, terms),
      recipeUrl: privateUrl(origin, "edit", recipe.id),
      photoUrl: new URL("/api/media/" + encodeURIComponent(photo.id), origin).href,
      cookId: cook?.id, cookedOn: cook?.cookedOn, historyUrl: cook && historyUrl(origin, cook),
    }));
  }).sort((a, b) => b.score - a.score);
  const end = page * pageSize;
  const photos = results.slice(end - pageSize, end).map(({ score, ...match }) => match);
  return {
    matchedPhotos: results.length, omittedPhotos: results.length - photos.length,
    page, nextPage: end < results.length ? page + 1 : null, photos,
  };
}
