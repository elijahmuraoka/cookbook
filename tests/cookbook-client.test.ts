import { expect, test } from "bun:test";
import { join } from "node:path";

const skill = join(import.meta.dir, "../skills/family-cookbook");
const taste = { likes: "Lemon", avoids: "Sesame", equipment: "Rice cooker", notes: "Prefer mild." };

function dish(id: string, title: string) {
  return {
    id, revision: 1, editedAt: "2026-01-01T12:00:00Z",
    draft: { title, summary: "", duration: "", ingredients: ["1 shallot"], method: ["Slice it."] },
  };
}

async function context(book: unknown, words: string[], expectedStatus = 200, command = "context") {
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(request) {
      requests.push(request.method + " " + new URL(request.url).pathname);
      if (request.headers.get("Authorization") !== "Bearer test-pairing") return new Response(null, { status: 401 });
      return Response.json(book, { status: expectedStatus });
    },
  });
  try {
    const run = Bun.spawn([process.execPath, "--no-env-file", "scripts/cookbook.ts", command, ...words], {
      cwd: skill, stdout: "pipe", stderr: "pipe", env: {
        COOKBOOK_URL: server.url.origin, COOKBOOK_AGENT_TOKEN: "test-pairing",
      },
    });
    const [stdout, stderr, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
    return { stdout, stderr, code, requests, origin: server.url.origin };
  } finally {
    await server.stop(true);
  }
}

test("pantry lookup returns the matching edition, stated tastes and revision-linked cook evidence from a large book", async () => {
  const original = dish("80e142a2-bacb-493a-bb9c-56d572d098dd", "Lemon barley");
  const changed = { ...original, revision: 2, draft: { ...original.draft, title: "Lemon farro" },
    published: { content: original.draft, revision: 1 } };
  const others = Array.from({ length: 450 }, () => dish(crypto.randomUUID(), "Baked apple"));
  const cook = { id: crypto.randomUUID(), recipeId: changed.id, recipeRevision: 1, cookedOn: "2026-03-03",
    editedAt: "2026-03-03T12:00:00Z", changes: "Added preserved lime. ".repeat(10), notes: "Needed less salt", rating: 4 };
  const observation = { id: crypto.randomUUID(), cookId: cook.id, text: "Reduce salt with preserved lime." };
  const book = { recipes: [...others, changed], taste, cooks: [cook], observations: [observation] };
  const run = await context(book, ["barley"]);
  expect(run.code, run.stderr).toBe(0);
  expect(run.requests).toEqual(["GET /api/book"]);
  const answer = JSON.parse(run.stdout);
  expect(answer.taste).toEqual(taste);
  expect(answer.matchedRecipes).toBe(1);
  expect(answer.recipes[0]).toMatchObject({ id: changed.id, title: "Lemon barley", edition: "approved", revision: 1,
    cookUrl: run.origin + "/#read/" + changed.id,
    cooks: [{ id: cook.id, recipeRevision: 1, changes: cook.changes, observations: [observation],
      historyUrl: run.origin + "/#edit/" + changed.id + "/cook/" + cook.id }] });
  expect(run.stdout).not.toContain("Baked apple");
  expect(run.stdout.length).toBeLessThan(4096);

  const newer = JSON.parse((await context(book, ["farro"])).stdout);
  expect(newer.recipes[0]).toMatchObject({ title: "Lemon farro", edition: "draft", revision: 2 });
  expect(new URL(newer.recipes[0].cookUrl).hash).toBe("#cook/" + changed.id);
  const feedback = JSON.parse((await context(book, ["preserved", "lime"])).stdout);
  expect(feedback.recipes[0].cooks[0].observations).toEqual([observation]);
  const missing = JSON.parse((await context(book, ["pistachio"])).stdout);
  expect(missing).toMatchObject({ taste, selection: "text", matchedRecipes: 0, recipes: [] });
  const broad = JSON.parse((await context(book, [])).stdout);
  expect(broad.selection).toBe("recent");
  expect(broad.recipes[0].id).toBe(changed.id);
  expect(broad.omittedRecipes).toBeGreaterThan(400);
});

test("a batch of new ideas leaves room for past cooks without overriding a closer match", async () => {
  const saved = ["Barley pilaf", "Lentil salad", "Herb rolls"].map(name => dish(crypto.randomUUID(), name));
  const ideas = ["Barley soup", "Lemon cake", "Apple pie"].map((name, index) =>
    ({ ...dish(crypto.randomUUID(), name), editedAt: `2026-09-0${index + 1}T12:00:00Z` }));
  const cooks = saved.map((recipe, index) => ({
    id: crypto.randomUUID(), recipeId: recipe.id, recipeRevision: 1,
    cookedOn: [null, "2026-06-04", "2026-01-02"][index],
    editedAt: index === 2 ? "2026-09-04T12:00:00Z" : "2026-06-05T12:00:00Z",
    changes: "", notes: "Too much salt.", rating: 2,
  }));
  const book = { recipes: [...ideas, ...saved], taste, cooks, observations: [] };
  const broad = JSON.parse((await context(book, [])).stdout);
  expect(broad.recipes.map((r: { title: string }) => r.title)).toEqual(["Barley pilaf", "Lentil salad", "Apple pie"]);
  expect(broad.recipes[0].cooks[0]).toMatchObject({ cookedOn: null, notes: "Too much salt.", rating: 2 });
  expect(broad.omittedRecipes).toBe(3);
  expect(JSON.parse((await context(book, ["barley"])).stdout).recipes[0].id).toBe(saved[0].id);
  expect(JSON.parse((await context(book, ["barley", "soup"])).stdout).recipes[0].id).toBe(ideas[0].id);
  const fresh = JSON.parse((await context({ ...book, cooks: [] }, [])).stdout);
  expect(fresh.recipes[0].id).toBe(ideas[2].id);
  const tried = JSON.parse((await context({ ...book, recipes: saved }, [])).stdout);
  expect(tried.recipes[2].id).toBe(saved[2].id);
});

test("dish words keep the latest cook first while a remembered detail finds a previous attempt", async () => {
  const recipe = dish(crypto.randomUUID(), "Pear porridge");
  const cooks = ["2026-03-02", "2026-03-03", "2026-03-04"].map((cookedOn, i) => ({
    id: crypto.randomUUID(), recipeId: recipe.id, recipeRevision: 1, cookedOn, editedAt: cookedOn + "T12:00:00Z",
    changes: "", notes: ["The pear was gritty.", "Pear too firm.", "Perfect."][i], rating: [2, 3, 5][i],
  }));
  const book = { recipes: [recipe], cooks, taste, observations: [] };
  const lookup = async (...terms: string[]) => JSON.parse((await context(book, terms)).stdout).recipes[0].cooks;
  expect((await lookup("pears"))[0].id).toBe(cooks[2].id);
  expect((await lookup("pear", "gritty"))[0].id).toBe(cooks[0].id);
});

test("undated cooks on the same day retain their log order across dishes", async () => {
  const morning = { ...dish(crypto.randomUUID(), "Oats"), editedAt: "2026-07-09T12:00:00Z" };
  const evening = dish(crypto.randomUUID(), "Bean stew");
  const recipes = [morning, evening];
  const cooks = recipes.map((recipe, i) => ({
    id: crypto.randomUUID(), recipeId: recipe.id, recipeRevision: 1, cookedOn: null,
    editedAt: i ? "2026-06-05T18:00:00Z" : "2026-06-05T09:00:00Z", changes: "", notes: "", rating: null,
  }));
  const answer = JSON.parse((await context({ recipes, cooks, taste, observations: [] }, [])).stdout);
  expect(answer.recipes[0].id).toBe(evening.id);
  expect(answer.recipes[0].cooks[0].cookedOn).toBeNull();
});

test("context exits without emitting a shortlist for a denied or incompatible read", async () => {
  for (const [body, status] of [[{ error: "The cookbook token was revoked." }, 401], [{ ok: true }, 200]] as const) {
    const result = await context(body, ["citrus"], status);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/revoked|unsupported|unrecognized/i);
  }
});

test("common ingredient forms find evidence beyond the first excerpt and signal the omitted material", async () => {
  const item = dish(crypto.randomUUID(), "Soft egg custard");
  item.draft.ingredients = ["cream", "milk", "chives", "salt", "pepper", "one beaten egg"];
  const cook = { id: crypto.randomUUID(), recipeId: item.id, recipeRevision: 1, cookedOn: "2026-05-14",
    editedAt: "2026-05-14T20:30:00Z", changes: "", notes: "The custard set well. ".repeat(14) + "Try scallions.", rating: 4 };
  const observations = ["Try chopped scallions.", "Steamed in ramekins.", "Room for more herbs."].map(text =>
    ({ id: crypto.randomUUID(), cookId: cook.id, text }));
  const otherCooks = ["2026-04-01", "2026-03-10"].map(cookedOn =>
    ({ ...cook, id: crypto.randomUUID(), cookedOn, editedAt: cookedOn + "T12:00:00Z", notes: "Set well." }));
  const book = { recipes: [item, dish(crypto.randomUUID(), "Eggplant noodles")], taste,
    cooks: [cook, ...otherCooks], observations };
  const result = await context(book, ["eggs"]);
  expect(result.code, result.stderr).toBe(0);
  const answer = JSON.parse(result.stdout);
  expect(answer.matchedRecipes).toBe(1);
  expect(answer.recipes[0]).toMatchObject({ id: item.id, detailsTruncated: false, omittedCooks: 1 });
  expect(answer.recipes[0].ingredients).toContain("one beaten egg");
  const history = JSON.parse((await context(book, ["scallion"])).stdout).recipes[0].cooks;
  expect(history[0]).toMatchObject({ id: cook.id, detailsTruncated: true, omittedObservations: 1 });
  expect(history[0].notes).toContain("Try scallions.");
});

test("family credit, method and chef-note matches explain the correct edition", async () => {
  const original = dish(crypto.randomUUID(), "Bean stew");
  const item = { ...original, revision: 2,
    published: { revision: 1, content: { ...original.draft, method: ["Finish under the broiler."],
      chefNotes: "The broiler browns the crumbs." } },
    draft: { ...original.draft, method: ["Serve cold."], source: { credit: "Aunt Della", note: "Private unrelated review note" } },
  };
  const book = { recipes: [item], taste, cooks: [], observations: [] };
  const family = JSON.parse((await context(book, ["Della"])).stdout).recipes[0];
  expect(family).toMatchObject({ id: item.id, edition: "draft", revision: 2 });
  expect(family.evidence).toContainEqual({ field: "credit", text: "Aunt Della" });
  const older = JSON.parse((await context(book, ["broiler"])).stdout).recipes[0];
  expect(older).toMatchObject({ edition: "approved", revision: 1, omittedEvidence: 0 });
  expect(older.evidence).toContainEqual({ field: "method", step: 1, text: "Finish under the broiler." });
  expect(older.evidence).toContainEqual({ field: "chefNotes", text: "The broiler browns the crumbs." });
  expect(JSON.stringify(older)).not.toContain("Aunt Della");
  expect(JSON.stringify([family, older])).not.toContain("Private unrelated review note");
});

test("a single lookup gives the top edition in cooking order and keeps other results compact", async () => {
  const base = dish(crypto.randomUUID(), "Herb rolls");
  const approved = { ...base.draft, yield: "Makes 8", ingredients: ["flour", "yeast", "salt", "water", "oil", "basil"],
    method: ["Mix the dough.", "- Fold in the basil.", "Bake until golden."], chefNotes: "Rest before slicing." };
  const item = { ...base, published: { content: approved, revision: 1 }, revision: 2,
    draft: { ...base.draft, method: ["Unshared revision"], source: { note: "Unshared source" } } };
  const second = dish(crypto.randomUUID(), "Basil soup");
  second.draft.method = ["Secondary directions"];
  const run = await context({ recipes: [second, item], taste, cooks: [], observations: [] }, ["herb", "rolls", "basil"]);
  expect(run.requests).toEqual(["GET /api/book"]);
  const [first, next] = JSON.parse(run.stdout).recipes;
  expect(first).toMatchObject({ edition: "approved", revision: 1, ingredients: approved.ingredients,
    method: approved.method, yield: approved.yield, chefNotes: approved.chefNotes, detailsTruncated: false });
  expect(next.method).toBeUndefined();
  expect(next.detailsTruncated).toBe(true);
  expect(run.stdout).not.toContain("Unshared");
  expect(run.stdout).not.toContain("Secondary directions");
});

test("oversize directions stay excerpted and sparse drafts never masquerade as cookable", async () => {
  const long = dish(crypto.randomUUID(), "Saffron buns");
  long.draft.method = Array(10).fill("焼".repeat(220));
  const sparse = dish(crypto.randomUUID(), "Plum jam");
  sparse.draft.method = [];
  const book = { recipes: [long, sparse], taste, cooks: [], observations: [] };
  const output = await context(book, ["saffron"]);
  const large = JSON.parse(output.stdout).recipes[0];
  expect(large.detailsTruncated).toBe(true);
  expect(large.method).toBeUndefined();
  expect(output.stdout.length).toBeLessThan(2048);
  const partial = JSON.parse((await context(book, ["plum"])).stdout).recipes[0];
  expect(partial.cookUrl).toBeUndefined();
  expect(partial.recipeUrl).toContain("#edit/");
  expect(partial.method).toEqual([]);
});

test("photo lookup finds the right attachment without copying private notes or the full book", async () => {
  const item = dish(crypto.randomUUID(), "Crème brûlée");
  const photo = { id: "dish-" + "a".repeat(64) + ".webp", alt: "Glazed crust", original: "private-original" };
  const card = { id: "source-" + "b".repeat(64) + ".jpg", alt: "Grandmother’s notebook" };
  const label = { id: "source-" + "c".repeat(64) + ".png", alt: "Vanilla packaging" };
  const source = { credit: "Della", note: "private-review", photo: card, references: [label] };
  const cook = { id: crypto.randomUUID(), recipeId: item.id, cookedOn: "2026-04-02", photos: [photo],
    changes: "Used a broiler", notes: "private-feedback" };
  const book = { recipes: [{ ...item, draft: { ...item.draft, photos: [photo], source } }], cooks: [cook] };
  const lookup = async (...terms: string[]) => JSON.parse((await context(book, terms, 200, "find-photos")).stdout);
  const all = await context(book, [], 200, "find-photos");
  expect(all.code, all.stderr).toBe(0);
  expect(all.requests).toEqual(["GET /api/book"]);
  expect(JSON.parse(all.stdout).matchedPhotos).toBe(3);
  expect(all.stdout).not.toMatch(/private-|test-pairing|shallot/);
  expect((await lookup("grandmother's", "card")).photos).toMatchObject([{ kind: "card" }]);
  expect((await lookup("crust", "--json")).photos).toMatchObject([{ caption: photo.alt }]);
  expect((await lookup("glazing")).photos).toMatchObject([{ caption: photo.alt }]);
  const scan = await lookup("della", "scan");
  expect(scan.photos).toMatchObject([{ kind: "card", caption: card.alt, title: item.draft.title }]);
  expect(scan.photos[0].historyUrl).toBeUndefined();
  expect(new URL(scan.photos[0].recipeUrl).hash).toBe("#edit/" + item.id);
  const ref = await lookup("creme", "vanilla");
  expect(ref.photos[0].kind).toBe("reference");
  expect(new URL(ref.photos[0].photoUrl).pathname).toBe("/api/media/" + label.id);
  const logged = await lookup("broiler", "2026-04-02");
  expect(logged.photos).toMatchObject([{ kind: "cook", cookId: cook.id, cookedOn: cook.cookedOn }]);
  expect(new URL(logged.photos[0].historyUrl).hash).toBe("#edit/" + item.id + "/cook/" + cook.id);
  expect(new URL(logged.photos[0].photoUrl).pathname).toBe("/api/media/" + photo.id);
  expect((await lookup("dish", "crust")).photos[0].kind).toBe("dish");
  expect((await lookup("crust", "notebook")).matchedPhotos).toBe(0);
});

test("photo lookup bounds large results, preserves recipe associations and fails closed", async () => {
  const recipes = Array.from({ length: 10 }, (_, i) => {
    const item = dish(crypto.randomUUID(), "Roll " + i);
    return { ...item, draft: { ...item.draft, photos: [{ id: "dish-" + "d".repeat(64) + ".webp", alt: "Rolls" }] } };
  });
  const run = await context({ recipes, cooks: [] }, ["roll"], 200, "find-photos");
  expect(run.code, run.stderr).toBe(0);
  const result = JSON.parse(run.stdout);
  expect(result).toMatchObject({ matchedPhotos: 10, omittedPhotos: 2 });
  expect(result.photos).toHaveLength(8);
  expect(result.nextPage).toBe(2);
  const next = JSON.parse((await context({ recipes, cooks: [] }, ["--page", "2", "roll"], 200, "find-photos")).stdout);
  expect(next.nextPage).toBeNull();
  expect(new Set([...result.photos, ...next.photos].map(photo => photo.recipeUrl)).size).toBe(10);
  expect((await context({ recipes, cooks: [] }, ["--page", "0"], 200, "find-photos")).code).toBe(1);
  for (const status of [200, 401]) {
    const denied = await context({ error: "Unavailable" }, ["roll"], status, "find-photos");
    expect(denied.code).toBe(1);
    expect(denied.stdout).toBe("");
  }
});

test("full book links each cook to its own history even beyond the shortlist", async () => {
  const recipe = dish(crypto.randomUUID(), "Rye toast");
  const cooks = Array.from({ length: 3 }, () => ({ id: crypto.randomUUID(), recipeId: recipe.id }));
  const full = await context({ recipes: [recipe], cooks }, [], 200, "book");
  expect(full.code, full.stderr).toBe(0);
  expect(JSON.parse(full.stdout).cooks.map((cook: { historyUrl: string }) => cook.historyUrl)).toEqual(
    cooks.map(cook => full.origin + "/#edit/" + recipe.id + "/cook/" + cook.id));
});

test("photo lookup keeps the whole date together and matches caption fragments", async () => {
  const recipe = dish(crypto.randomUUID(), "Oat rolls");
  const cooks = ["2026-04-02", "2026-02-04"].map((cookedOn, i) => ({
    id: crypto.randomUUID(), recipeId: recipe.id, cookedOn, changes: "", notes: "",
    photos: [{ id: "dish-" + String(i).repeat(64) + ".webp", alt: "Browning in the oven" }],
  }));
  const book = { recipes: [recipe], cooks };
  const find = async (query: string) => JSON.parse((await context(book, [query], 200, "find-photos")).stdout);
  expect((await find("cook 2026-04-02")).photos.map((p: { cookedOn: string }) => p.cookedOn)).toEqual(["2026-04-02"]);
  expect((await find("browni")).matchedPhotos).toBe(2);
});
