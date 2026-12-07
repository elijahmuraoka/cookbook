import { basename } from "node:path";

const [command, ...args] = Bun.argv.slice(2);
const help = `Usage: bun cookbook.ts book
       bun cookbook.ts capture recipe.json [original-card]
       bun cookbook.ts photo file [source]
       bun cookbook.ts recipe UUID update.json
       bun cookbook.ts cook UUID cook.json
       bun cookbook.ts observation UUID observation.json`;

if (!command || command === "--help") {
  console.log(help);
  process.exit();
}

const url = process.env.COOKBOOK_URL;
const token = process.env.COOKBOOK_AGENT_TOKEN;
const automation = process.env.COOKBOOK_VERCEL_AUTOMATION_SECRET;
if (!url || !token) {
  console.error("Set COOKBOOK_URL and COOKBOOK_AGENT_TOKEN in this agent's environment.");
  process.exit(2);
}

function jsonFile(path: string | undefined) {
  if (!path) throw new Error(help);
  return Bun.file(path).json();
}

function privateUrl(origin: URL, view: "edit" | "read" | "cook", id: string) {
  return new URL("/#" + view + "/" + encodeURIComponent(id), origin).href;
}

function recipeLinks(origin: URL, recipe: {
  id: string; published?: unknown; draft?: { ingredients?: unknown[]; method?: unknown[] };
}) {
  const completeDraft = recipe.draft?.ingredients?.length && recipe.draft.method?.length;
  const view = recipe.published ? "read" : completeDraft ? "cook" : undefined;
  return {
    recipeUrl: privateUrl(origin, "edit", recipe.id),
    cookUrl: view ? privateUrl(origin, view, recipe.id) : undefined,
  };
}

try {
  const origin = new URL(url);
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
      (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))) {
    throw new Error("Use the private HTTPS cookbook origin.");
  }
  const headers = new Headers({ Authorization: "Bearer " + token });
  if (automation) headers.set("x-vercel-protection-bypass", automation);
  let path = "/api/book";
  let method = "GET";
  let body: BodyInit | undefined;
  if (command === "capture") {
    const form = new FormData();
    form.set("recipe", JSON.stringify(await jsonFile(args[0])));
    if (args[1]) form.set("sourcePhoto", Bun.file(args[1]), basename(args[1]));
    path = "/api/agent/capture";
    method = "POST";
    body = form;
  } else if (command === "photo") {
    if (!args[0] || (args[1] && args[1] !== "source")) throw new Error(help);
    const form = new FormData();
    form.set("image", Bun.file(args[0]), basename(args[0]));
    if (args[1]) form.set("kind", "source");
    path = "/api/media";
    method = "POST";
    body = form;
  } else if (command === "recipe" || command === "cook" || command === "observation") {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(args[0] ?? "")) throw new Error("Use a record UUID.");
    path = "/api/" + command + "s/" + args[0];
    method = "PUT";
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(await jsonFile(args[1]));
  } else if (command !== "book" || args.length) {
    throw new Error(help);
  }
  const response = await fetch(new URL(path, origin), { headers, method, body, redirect: "error", signal: AbortSignal.timeout(35_000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "Cookbook returned HTTP " + response.status + ".");
  if (command === "book" && Array.isArray(data.recipes)) {
    for (const recipe of data.recipes) Object.assign(recipe, recipeLinks(origin, recipe));
  } else if (command === "recipe" && data.id) {
    Object.assign(data, recipeLinks(origin, data));
  } else if (command === "capture" && data.id) {
    data.recipeUrl = privateUrl(origin, "edit", data.id);
  } else if (command === "cook" && data.recipeId) {
    data.recipeUrl = privateUrl(origin, "edit", data.recipeId);
    data.cookUrl = privateUrl(origin, "cook", data.recipeId);
  }
  console.log(JSON.stringify(data));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Cookbook request failed.");
  process.exitCode = 1;
}
