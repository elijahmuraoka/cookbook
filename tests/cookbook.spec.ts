import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

const key = "local-test-key-for-cookbook-review-only";
let image: Buffer;

test.beforeAll(async () => {
  image = await sharp({create:{width:640,height:420,channels:3,background:"#a47554"}}).jpeg().toBuffer();
});

async function signIn(page: Page) {
  await page.getByLabel("Cookbook key").fill(key);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function openBook(page: Page) {
  await page.goto("/");
  await signIn(page);
  const setup = page.getByRole("button", { name: "Open my cookbook" });
  const library = page.getByRole("link", { name: "Add a recipe" });
  await expect(setup.or(library)).toBeVisible();
  if (await setup.isVisible()) {
    const preview = page.getByRole("complementary", { name: "Recipe appearance preview" });
    await expect(preview.getByText("Sample recipe", { exact: true })).toBeVisible();
    await expect(preview.getByRole("checkbox", { name: "1 tsp butter" })).toBeVisible();
    await setup.click();
  }
  await expect(page.getByRole("link", { name: "Add a recipe" })).toBeVisible();
}

async function attach(page: Page, action: string, buffer: Buffer = image) {
  const selection = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: action, exact: true }).click();
  await (await selection).setFiles({ name: "sanitized.jpg", mimeType: "image/jpeg", buffer });
}

async function nextRecipeStep(page: Page) {
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

async function openIngredientsStep(page: Page) {
  await nextRecipeStep(page);
  await nextRecipeStep(page);
}

async function openRecipeExtras(page: Page) {
  await nextRecipeStep(page);
  await page.getByText("Photos and original recipe", { exact: true }).click();
}

test("guides recipe entry by keyboard and saves an unfinished draft", async ({ page, browser }, info) => {
  const title = "Sunday soup " + info.project.name + " " + Date.now();
  await openBook(page);
  await page.getByRole("link", { name: "Add a recipe" }).click();
  const name = page.getByLabel("Recipe name");
  await page.getByRole("button", { name: "Show all fields" }).click();
  await expect(page.getByLabel("Method", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit step by step" }).click();
  await expect(page.getByRole("heading", { name: "What are you making?" })).toBeFocused();
  await name.press("Enter");
  await expect(name).toBeFocused();
  expect(await name.evaluate(input => (input as HTMLInputElement).validity.valueMissing)).toBe(true);
  await name.fill("  ");
  await name.press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Enter a recipe name to continue.");
  await attach(page, "Attach an original recipe card");
  await expect(page.getByAltText("Original recipe card")).toBeVisible();
  await name.fill(title);
  await name.press("Enter");
  await expect(page.getByRole("heading", { name: "How much does it make?" })).toBeFocused();
  await page.getByLabel("Servings").fill("Serves 6");
  await page.getByLabel("Time").fill("40 minutes");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(name).toHaveValue(title);
  await expect(page.getByAltText("Original recipe card")).toBeVisible();
  await nextRecipeStep(page);
  await expect(page.getByLabel("Time")).toHaveValue("40 minutes");
  await nextRecipeStep(page);
  const disclosure = page.getByText("Original recipe card", { exact: true });
  const initialLeft = await disclosure.evaluate(el => el.getBoundingClientRect().left);
  const original = page.getByAltText("Original recipe card");
  if (info.project.name === "desktop") {
    await expect(original).toBeVisible();
    await disclosure.click();
  }
  await expect(original).toBeHidden();
  await disclosure.click();
  expect(await disclosure.evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(initialLeft, 0);
  if (info.project.name === "desktop") {
    const inputLeft = await page.getByLabel("Ingredients", { exact: true }).evaluate(el => el.getBoundingClientRect().left);
    expect(await page.locator(".editor-footer").evaluate(el => el.getBoundingClientRect().left)).toBeCloseTo(inputLeft, 0);
  }
  await expect(page.getByLabel("Method", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Method", { exact: true })).not.toHaveAttribute("placeholder", /.+/);
  await expect(page.getByAltText("Original recipe card")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open full-size card in a new tab" })).toHaveAttribute("target", "_blank");
  const ingredients = page.getByLabel("Ingredients");
  await ingredients.fill("1 onion");
  await ingredients.press("Enter");
  await ingredients.pressSequentially("2 carrots");
  await expect(ingredients).toHaveValue("1 onion\n2 carrots");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved privately.")).toBeVisible();
  const otherDevice = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const otherPage = await otherDevice.newPage();
    await openBook(otherPage);
    const tile = otherPage.getByRole("link", { name: title, exact: true });
    await expect(tile).toHaveAttribute("href", /^#resume\//);
    await tile.click();
    await expect(otherPage.getByRole("heading", { name: "How do you make it?" })).toBeVisible();
    await expect(otherPage.getByLabel("Ingredients")).toHaveValue("1 onion\n2 carrots");
    await otherPage.getByRole("button", { name: "Show all fields" }).click();
    await otherPage.reload();
    await expect(otherPage.getByLabel("Recipe name")).toHaveValue(title);
    await otherPage.getByRole("link", { name: "Settings", exact: true }).click();
    await otherPage.getByRole("button", { name: "Cooking agent", exact: true }).click();
    await expect(otherPage.getByRole("heading", { name: "Cooking agent", exact: true })).toBeFocused();
  } finally {
    await otherDevice.close();
  }
  await page.getByRole("navigation", { name: "Cookbook navigation" }).getByRole("link", { name: "My recipes" }).click();
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { name: "How do you make it?" })).toBeVisible();
  await expect(page.getByLabel("Ingredients")).toHaveValue("1 onion\n2 carrots");
  await page.getByRole("button", { name: "Show all fields" }).click();
  await expect(page.getByLabel("Recipe name")).toHaveValue(title);
  await expect(page.getByLabel("Yield")).toHaveValue("Serves 6");
  await expect(page.getByLabel("Ingredients")).toHaveValue("1 onion\n2 carrots");
  await expect(page.getByLabel("Method")).toBeEmpty();
  await page.getByRole("button", { name: "Log a cook" }).click();
  await page.getByLabel("How did it turn out?").fill("Use more stock next time.");
  await page.getByRole("button", { name: "Edit step by step" }).click();
  await expect(page.getByLabel("How did it turn out?")).toBeHidden();
  await page.getByRole("button", { name: "Show all fields" }).click();
  await expect(page.getByLabel("How did it turn out?")).toHaveValue("Use more stock next time.");
});

test("recovers pasted recipe lines and cooks from the newly saved draft", async ({ page, context }, info) => {
  const title = "Pasted recipe " + info.project.name + " " + Date.now();
  await openBook(page);
  await page.getByRole("link", { name: "Add a recipe" }).click();
  await page.getByLabel("Recipe name").fill(title);
  await openIngredientsStep(page);
  const ingredients = page.getByRole("textbox", { name: "Ingredients", exact: true });
  const method = page.getByRole("textbox", { name: "Method", exact: true });
  const saveDraft = page.getByRole("button", { name: "Save draft", exact: true });
  const pasted = "2 carrots\n\n  " + "a".repeat(501);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
  await page.evaluate(value => navigator.clipboard.writeText(value), pasted);
  await ingredients.press("ControlOrMeta+v");
  await expect(ingredients).toHaveValue(pasted);
  await method.fill("Peel the carrots.\nSlice them.");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await saveDraft.click();
  await expect(ingredients).toBeFocused();
  await expect(ingredients).toHaveAttribute("aria-invalid", "true");
  await expect(ingredients).toHaveAccessibleDescription(/Ingredients line 3 is longer than 500 characters/);
  await expect(ingredients).toHaveValue(pasted);
  await ingredients.press("Enter");
  await expect(ingredients).toHaveValue(pasted.slice(0, -1) + "\na");
  await nextRecipeStep(page);
  await expect(page.getByRole("textbox", { name: "Description", exact: true })).toHaveAccessibleDescription(/Introduce the dish/);
  await expect(page.getByRole("textbox", { name: "Chef notes", exact: true })).toHaveAccessibleDescription(/Tips, substitutions/);
  await saveDraft.click();
  await page.getByRole("link", { name: "Cook from this draft" }).click();
  await expect(page).toHaveURL(/#cook\//);
  await expect(page.getByRole("checkbox", { name: "2 carrots", exact: true })).toBeVisible();
  await expect(page.getByText("Slice them.", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Edit recipe", exact: true }).click();
  await expect(page.getByLabel("Recipe name")).toHaveValue(title);
  const tooMany = Array.from({ length: 100 }, (_, index) => "Step " + (index + 1)).join("\n") + "\n\nExtra";
  await method.fill(tooMany);
  await saveDraft.click();
  await expect(method).toBeFocused();
  await expect(method).toHaveAccessibleDescription(/Method has more than 100 nonblank lines. Line 102 is the first extra entry/);
  await expect(method).toHaveValue(tooMany);
  await method.press("Backspace");
  await method.press("Backspace");
  await saveDraft.click();
  await expect(page.getByText("Draft saved privately.")).toBeVisible();
});

test("manual draft, upload recovery, approval, private edits and cooking", async ({ page, context }, info) => {
  const title = "Test tomato ragù " + info.project.name + " " + Date.now();
  await openBook(page);
  if (info.project.name === "desktop") {
    await page.keyboard.press("Tab");
    const a11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(a11y.violations).toEqual([]);
  }
  await page.getByRole("link", { name: "Add a recipe" }).click();
  await page.getByLabel("Recipe name").fill(title);
  await openIngredientsStep(page);
  await page.getByLabel("Ingredients").fill("2 tomatoes\n1 teaspoon salt");
  await page.getByLabel("Method").fill("Chop the tomatoes.\nSimmer gently.");
  await openRecipeExtras(page);
  await page.getByLabel("Description").fill("A sanitized fixture for browser verification.");
  await page.getByLabel("Source credit").fill("Private synthetic credit");

  await attach(page, "Add photo", Buffer.from("invalid image"));
  await expect(page.getByText(/This image couldn’t be opened/)).toBeVisible();
  const drop = (route: import("@playwright/test").Route) => route.abort("connectionreset");
  await page.route("**/api/media", drop, { times: 1 });
  await attach(page, "Add photo");
  await expect(page.getByText(/Connection lost/)).toBeVisible();
  await expect(page.getByLabel("Source credit")).toHaveValue("Private synthetic credit");
  await attach(page, "Add photo");
  await expect(page.getByText("Cover photo", { exact: true })).toBeVisible();
  await page.getByLabel("Photo description").fill("Synthetic fixture for a dish photo");
  await attach(page, "Attach original card");
  await expect(page.getByText("View handwritten card")).toBeVisible();
  await page.getByText("View handwritten card").click();
  await expect(page.getByAltText("Original recipe card")).toBeVisible();
  await page.getByRole("button", { name: "Save & preview" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText("Private synthetic credit")).toHaveCount(0);
  await page.getByRole("button", { name: "Approve this version" }).click();
  await expect(page).toHaveURL(/#read\//);
  await page.getByRole("checkbox", { name: "2 tomatoes" }).check();
  await expect(page.getByRole("checkbox", { name: "2 tomatoes" })).toBeChecked();
  await page.getByRole("navigation", { name: "Recipe sections" }).getByRole("button", { name: "Method" }).click();
  await expect(page.locator("#method")).toBeFocused();
  const readerUrl = page.url();

  await page.getByRole("link", { name: "My recipes", exact: true }).click();
  await page.getByRole("article").getByRole("link", { name: title }).click();
  await page.getByLabel("Recipe name").fill("Changed privately " + info.project.name);
  await context.clearCookies({ name: "cookbook_owner" });
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in again" })).toBeVisible();
  await signIn(page);
  await expect(page.getByLabel("Recipe name")).toHaveValue("Changed privately " + info.project.name);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved privately.")).toBeVisible();
  await page.goto(readerUrl);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const media = await page.getByAltText("Synthetic fixture for a dish photo").getAttribute("src");
  const outsider = await page.context().browser()!.newContext();
  try {
    expect((await outsider.request.get(new URL("/api/book", readerUrl).href)).status()).toBe(401);
    expect((await outsider.request.get(new URL(media!, readerUrl).href)).status()).toBe(401);
  } finally { await outsider.close(); }
  await page.goto("/#library");
  await page.getByRole("searchbox").fill("private synthetic credit handwritten");
  const originalCard = page.getByRole("button", { name: "View photo: Original recipe card, Changed privately " + info.project.name, exact: true });
  await expect(originalCard).toBeVisible();
  await originalCard.click();
  await expect(page.getByRole("dialog").getByAltText("Original recipe card")).toBeVisible();
  await page.getByRole("button", { name: "Close photo" }).click();
  await expect(originalCard).toBeFocused();
  await page.goto("/#reader");
  await page.getByRole("searchbox").fill("private synthetic credit handwritten");
  await expect(page.getByText("No matches", { exact: true })).toBeVisible();
  await expect(originalCard).toHaveCount(0);
  await page.getByRole("searchbox").fill("Synthetic fixture for a dish photo");
  await page.getByRole("button", { name: "View photo: Synthetic fixture for a dish photo, " + title, exact: true }).click();
  const readerPhoto = page.getByRole("dialog");
  await expect(readerPhoto.getByRole("link", { name: "Open full-size photo" })).toHaveAttribute("href", media!);
  await readerPhoto.getByRole("link", { name: "Open recipe" }).click();
  await expect(page).toHaveURL(readerUrl);
});

test("cooking view keeps descriptions short and renders substeps and chef notes", async ({ page }, info) => {
  await openBook(page);
  const base = new URL(page.url()).origin;
  const id = randomUUID();
  const content = {
    title: "Sun-dried tomato, pork and spinach pasta",
    summary: "A creamy pasta with tomatoes and pork. Spinach goes in at the end. This last sentence is provenance.",
    duration: "35 minutes", yield: "Serves 4", ingredients: ["350 g pasta"],
    method: ["Put on a pot of water.", "While those go, prep:", "Dice onion.", "Mince garlic.", "Chop cabbage.", "Cook the pork.", "- Break it up with a spoon."],
    chefNotes: "Save a mug of pasta water to loosen the sauce.", photos: [], cover: null,
    source: { credit: "", note: "Private review detail", photo: null },
  };
  const response = await page.request.put(base + "/api/recipes/" + id, { headers: { Origin: base }, data: { expectedRevision: 0, content } });
  expect(response.ok()).toBe(true);
  await page.goto("/#cook/" + id);
  await expect(page.getByRole("heading", { name: content.title })).toBeVisible();
  await expect(page.locator(".reader-lede")).toHaveText("A creamy pasta with tomatoes and pork. Spinach goes in at the end.");
  await expect(page.locator(".method > li")).toHaveCount(3);
  await expect(page.locator(".method > li > ul > li")).toHaveText(["Dice onion.", "Mince garlic.", "Chop cabbage.", "Break it up with a spoon."]);
  await expect(page.getByRole("complementary", { name: "Chef notes" })).toHaveText(/Save a mug of pasta water/);
  await expect(page.getByText("This last sentence is provenance.")).toBeVisible();
  await expect(page.getByText("Private review detail")).toHaveCount(0);
  if (info.project.name === "phone") {
    const method = page.getByRole("navigation", { name: "Recipe sections" }).getByRole("button", { name: "Method" });
    await method.click();
    await expect(method).toHaveAttribute("aria-current", "location");
    await expect(page.locator("section#method")).toBeFocused();
  }

  const numbered = ["1. Cook pasta: Bring salted water to a boil.", "Save a mug of pasta water.",
    "2. Brown the pork: Heat the pan.", "Add ground pork.", "Cook until browned.", "3. Drain the pasta.", "Serve immediately.", "- Use warm bowls."];
  const short = "Ground pork, sun-dried tomatoes and spinach in a creamy pasta sauce.";
  const longer = "A longer description can preserve background on how the recipe was developed, which version the cook preferred, and the substitutions they tried on earlier occasions.";
  const update = await page.request.put(base + "/api/recipes/" + id, {
    headers: { Origin: base }, data: { expectedRevision: 1, content: { ...content, summary: short + " " + longer, method: numbered } },
  });
  expect(update.ok()).toBe(true);
  await page.reload();
  await expect(page.locator(".method > li")).toHaveCount(4);
  await expect(page.locator(".method > li").last()).toContainText("Serve immediately.");
  await expect(page.locator(".method > li > ul > li")).toHaveText(["Save a mug of pasta water.", "Add ground pork.", "Cook until browned.", "Use warm bowls."]);
  await expect(page.locator(".reader-lede")).toHaveText(short);
  await page.getByText("More about this recipe").click();
  await expect(page.getByText(longer)).toBeVisible();

  const bullets = ["- Toast the bread.", "* Whip the ricotta.", "• Spread and serve."];
  expect((await page.request.put(base + "/api/recipes/" + id, {
    headers: { Origin: base }, data: { expectedRevision: 2, content: { ...content, method: bullets } },
  })).ok()).toBe(true);
  await page.reload();
  await expect(page.locator(".method > li")).toHaveText(["Toast the bread.", "Whip the ricotta.", "Spread and serve."]);
  await expect(page.locator(".method ul")).toHaveCount(0);

  const pasted = ["- Boil water.", "- Cook pasta.", "Tip: salt the water well.", "- Drain.", "* Toss with",
    "butter and lemon.", "• Serve warm.", "1. Pack leftovers.", "- Use a small container.", "2) Refrigerate."];
  expect((await page.request.put(base + "/api/recipes/" + id, {
    headers: { Origin: base }, data: { expectedRevision: 3, content: { ...content, method: pasted } },
  })).ok()).toBe(true);
  await page.reload();
  await expect(page.locator(".method > li")).toHaveText([
    "Boil water.", "Cook pasta. Tip: salt the water well.", "Drain.", "Toss with butter and lemon.", "Serve warm.",
    "Pack leftovers.Use a small container.", "Refrigerate.",
  ]);
  await expect(page.locator(".method ul > li")).toHaveText(["Use a small container."]);
  const book = await (await page.request.get(base + "/api/book")).json();
  expect(book.recipes.find((recipe: { id: string }) => recipe.id === id).draft.method).toEqual(pasted);
});

test("agent captures one private draft per request and cannot read or approve", async ({ page }, info) => {
  await openBook(page);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("radio", { name: "Garden green" }).check();
  await page.getByRole("button", { name: "Save appearance" }).click();
  await expect(page.getByText("Cookbook appearance saved.")).toBeVisible();
  const themes = [
    { name: "Tomato", accent: "#a33728" },
    { name: "Ink blue", accent: "#2f5478" },
    { name: "Garden green", accent: "#396046" },
  ];
  for (const theme of themes) {
    await page.getByRole("radio", { name: theme.name }).check();
    const previewAccent = await page.locator(".theme-preview").evaluate(element => getComputedStyle(element).getPropertyValue("--accent").trim());
    expect(previewAccent).toBe(theme.accent);
  }
  await page.getByRole("button", { name: /^(Pair an agent|Replace draft token)$/ }).click();
  const token = await page.getByLabel("Draft token").inputValue();
  const requestId = randomUUID();
  const title = "Agent test card " + info.project.name + " " + Date.now();
  const outsider = await page.context().browser()!.newContext();
  const baseURL = new URL(page.url()).origin;
  try {
    const headers = { Authorization: "Bearer " + token };
    const multipart = { recipe: JSON.stringify({ requestId, title, credit: "Synthetic source", reviewNote: "Where does the first spoonful go?" }),
      sourcePhoto: { name: "example.jpg", mimeType: "image/jpeg", buffer: image } };
    const capture = await outsider.request.post(baseURL + "/api/agent/capture", { headers, multipart });
    expect(capture.status()).toBe(201);
    expect(await capture.json()).toMatchObject({ id: requestId, created: true });
    const again = await outsider.request.post(baseURL + "/api/agent/capture", { headers, multipart });
    expect(again.status()).toBe(200);
    expect(await again.json()).toMatchObject({ id: requestId, created: false });
    expect((await outsider.request.get(baseURL + "/api/book", { headers })).status()).toBe(401);
    expect((await outsider.request.post(baseURL + "/api/recipes/" + requestId + "/approve", { headers })).status()).toBe(401);
    await page.goto("/#edit/" + requestId);
    await expect(page.getByLabel("Recipe name")).toHaveValue(title);
    await expect(page.getByLabel("Source credit")).toHaveValue("Synthetic source");
    await expect(page.getByLabel("Review notes")).toHaveValue("Where does the first spoonful go?");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Revoke access" }).click();
    await expect(page.getByText("Draft token revoked.")).toBeVisible();
    expect((await outsider.request.post(baseURL + "/api/agent/capture", { headers, multipart })).status()).toBe(401);
  } finally { await outsider.close(); }
});

test("leaving an unfinished cook asks before discarding notes and can cancel an upload", async ({ page }) => {
  await openBook(page);
  const base = new URL(page.url()).origin;
  const id = randomUUID();
  const owner = { Origin: base };
  const draft = {
    title: "Cook note navigation fixture", summary: "", duration: "", yield: "", ingredients: ["1 onion"],
    method: ["Cook gently."], photos: [], cover: null, source: { credit: "", note: "", photo: null },
  };
  expect((await page.request.put("/api/recipes/" + id, { headers: owner, data: { expectedRevision: 0, content: draft } })).ok()).toBeTruthy();
  await page.goto("/#cook/" + id);
  await page.getByRole("button", { name: "Log a cook" }).click();
  const notes = page.getByLabel("How did it turn out?");
  await notes.fill("Sweeter than expected. Use more lemon.");
  const leave = page.getByRole("navigation", { name: "Cookbook navigation" }).getByRole("link", { name: "My recipes" });
  const dialog = page.waitForEvent("dialog", { timeout: 2500 }).then(async item => {
    await item.dismiss();
    return item.message();
  });
  await leave.click();
  expect(await dialog).toContain("unsaved");
  await expect(page).toHaveURL(/#cook\//);
  await expect(notes).toHaveValue("Sweeter than expected. Use more lemon.");

  let release: (() => void) | undefined;
  const stalled = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/media", async route => {
    await stalled;
    await route.abort().catch(() => {});
  }, { times: 1 });
  try {
    await page.getByLabel("Add cook photos").setInputFiles({ name: "onions.jpg", mimeType: "image/jpeg", buffer: image });
    await page.getByRole("button", { name: "Cancel upload" }).click();
    await expect(page.getByText(/Upload cancelled/)).toBeVisible();
    await expect(notes).toHaveValue("Sweeter than expected. Use more lemon.");
  } finally {
    release?.();
  }
  await page.getByRole("button", { name: "Save cook" }).click();
  await expect(page.getByRole("article").getByText("Sweeter than expected. Use more lemon.")).toBeVisible();
  await leave.click();
  await expect(page).toHaveURL(/#library$/);
});

test("combines an agent's late photo with browser cook notes and reviews competing edits", async ({ page, context }, info) => {
  await openBook(page);
  const base = new URL(page.url()).origin;
  const owner = { Origin: base };
  const recipe = randomUUID();
  const cook = randomUUID();
  const draft = {
    title: "Shared cook fixture", summary: "", duration: "", yield: "", ingredients: ["1 onion"],
    method: ["Cook gently."], photos: [], cover: null, source: { credit: "", note: "", photo: null },
  };
  expect((await page.request.put("/api/recipes/" + recipe, { headers: owner, data: { expectedRevision: 0, content: draft } })).ok()).toBeTruthy();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /^(Pair a cooking agent|Replace cooking token)$/ }).click();
  const headers = { Authorization: "Bearer " + await page.getByLabel("Cooking token", { exact: true }).inputValue() };
  const outside = await context.browser()!.newContext();
  try {
    const first = { recipeId: recipe, cookedOn: "2026-12-07", changes: "", notes: "Initial notes", rating: null, photos: [] };
    const path = base + "/api/cooks/" + cook;
    const saveFromAgent = (expectedRevision: number, content: object) => outside.request.put(path, { headers, data: { expectedRevision, content } });
    expect((await saveFromAgent(0, first)).ok()).toBeTruthy();
    await page.goto("/#cook/" + recipe);
    await page.getByRole("button", { name: "Edit cook" }).click();
    await page.getByLabel("How did it turn out?").fill("More lemon helped.");
    const upload = await outside.request.post(base + "/api/media", { headers, multipart: {
      image: { name: "onions.jpg", mimeType: "image/jpeg", buffer: image },
    } });
    expect(upload.ok()).toBeTruthy();
    const photo = { ...await upload.json(), alt: "Photo from the cook" };
    const agentEdit = { ...first, photos: [photo] };
    expect((await saveFromAgent(1, agentEdit)).ok()).toBeTruthy();
    await page.getByRole("button", { name: "Save cook" }).click();
    const row = page.getByRole("region", { name: "Cook history" }).getByRole("article");
    await expect(row.getByText("More lemon helped.", { exact: true })).toBeVisible({ timeout: 3500 });
    await expect(row.getByText("Photo from the cook", { exact: true })).toBeVisible();

    await page.route("**/api/media/" + photo.id, route => route.fulfill({ status: 401 }), { times: 1 });
    await page.getByRole("button", { name: "Edit cook" }).click();
    await expect(page.locator(".journal-form .photo-unavailable")).toBeVisible();
    await page.getByLabel("How did it turn out?").fill("Cook another five minutes.");
    await page.getByLabel("Caption for photo 1").fill("Onions when I turned off the stove.");
    expect((await saveFromAgent(3, { ...agentEdit, notes: "Turn the heat down sooner.",
      photos: [{ ...photo, alt: "Onions in the pan." }],
    })).ok()).toBeTruthy();
    expect((await outside.request.put(base + "/api/recipes/" + recipe, { headers, data: {
      expectedRevision: 1, content: { ...draft, summary: "The agent updated the recipe description." },
    } })).ok()).toBeTruthy();
    await context.clearCookies({ name: "cookbook_owner" });
    await page.getByRole("button", { name: "Save cook" }).click();
    await expect(page.getByRole("heading", { name: "Sign in again" })).toBeVisible();
    await signIn(page);
    await expect(page.getByLabel("How did it turn out?")).toHaveValue("Cook another five minutes.");
    const thumbnail = page.locator(".journal-form .journal-photos img");
    await expect(thumbnail).toBeVisible();
    await expect.poll(() => thumbnail.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Save cook" }).click();
    const review = page.getByRole("region", { name: "Newer cook changes" });
    await expect(review.getByText("Turn the heat down sooner.", { exact: true })).toBeVisible();
    await expect(review.getByText("Onions in the pan.", { exact: true })).toBeVisible();
    await review.getByRole("group", { name: "How did it turn out?", exact: true }).getByRole("radio", { name: /My changes/ }).check();
    await review.getByRole("group", { name: "Cook photos", exact: true }).getByRole("radio", { name: /My changes/ }).check();
    await review.getByRole("button", { name: "Combine changes" }).click();
    await page.getByRole("button", { name: "Save cook" }).click();
    await expect(row.getByText("Cook another five minutes.", { exact: true })).toBeVisible();
    await expect(row.getByText("Onions when I turned off the stove.", { exact: true })).toBeVisible();
    const final = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(final.cooks.filter((item: { recipeId: string }) => item.recipeId === recipe)).toMatchObject([
      { id: cook, revision: 5, notes: "Cook another five minutes.", photos: [{ ...photo, alt: "Onions when I turned off the stove." }] },
    ]);

    await page.getByRole("button", { name: "Log a cook" }).click();
    await page.getByLabel("How did it turn out?").fill("A different batch was still crisp.");
    let acceptedId: string | undefined;
    await page.route("**/api/cooks/*", async route => {
      const accepted = await route.fetch();
      if (accepted.ok()) acceptedId = (await accepted.json()).id;
      if (info.project.name === "phone") await route.fulfill({ status: 200, body: "Truncated response" });
      else await route.abort("connectionreset");
    }, { times: 1 });
    await page.getByRole("button", { name: "Save cook" }).click();
    await expect(page.getByText(/Connection lost|connection didn’t finish/)).toBeVisible();
    expect(acceptedId).toBeTruthy();
    expect((await outside.request.put(base + "/api/cooks/" + acceptedId, { headers, data: {
      expectedRevision: 1,
      content: { ...first, notes: "A different batch was still crisp.", photos: [{ ...photo, alt: "Second cook photo" }] },
    } })).ok()).toBeTruthy();
    await page.getByLabel("What changed?").fill("Started on a hotter pan.");
    await page.getByRole("button", { name: "Save cook" }).click();
    const recovered = row.filter({ hasText: "A different batch was still crisp." });
    await expect(recovered.getByText("Started on a hotter pan.")).toBeVisible();
    await expect(recovered.getByText("Second cook photo", { exact: true })).toBeVisible();
    const book = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(book.cooks.filter((item: { recipeId: string }) => item.recipeId === recipe)).toHaveLength(2);
  } finally { await outside.close(); }
});

test("merge concurrent fields, cancel a stalled upload, and reject improper photo references", async ({ page }) => {
  await openBook(page);
  await page.getByRole("link", { name: "Add a recipe" }).click();
  await page.getByLabel("Recipe name").fill("Merge and media fixture");
  await openIngredientsStep(page);
  await page.getByLabel("Method").fill("Original step.");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved privately.")).toBeVisible();
  const id = page.url().split("/").at(-1)!;
  await page.goto("/#edit/" + id);
  await expect(page.getByLabel("Recipe name")).toHaveValue("Merge and media fixture");
  const origin = new URL(page.url()).origin;
  const request = page.context().request;
  const book = await (await request.get(origin + "/api/book")).json();
  const original = book.recipes.find((item: { id: string }) => item.id === id);
  const put = (content: object, expectedRevision: number) => request.put(origin + "/api/recipes/" + id,
    { headers: { Origin: origin }, data: { expectedRevision, content } });
  const saved = { ...original.draft, source:{...original.draft.source, credit:"Credit from another tab"} };
  expect((await put(saved, original.revision)).status()).toBe(200);
  await page.getByLabel("Method").fill("My new step.");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const combine = page.getByRole("button", { name: "Combine changes" });
  await expect(combine).toBeEnabled();

  let release: (() => void) | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/media", async route => {
    await held;
    await route.abort().catch(() => undefined);
  }, { times: 1 });
  try {
    await attach(page, "Add photo");
    await expect(page.getByText("Uploading photo…")).toBeVisible();
    await expect(combine).toBeDisabled();
    await page.getByRole("button", { name: "Cancel upload" }).click();
    await expect(page.getByText("Upload cancelled. Your edits are still here.")).toBeVisible();
    await combine.click();
    await expect(page.getByLabel("Source credit")).toHaveValue("Credit from another tab");
    await expect(page.getByLabel("Method")).toHaveValue("My new step.");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved privately.")).toBeVisible();
  } finally { release?.(); }

  const attachment = await request.post(origin + "/api/media", { headers:{Origin:origin},
    multipart:{kind:"source",image:{name:"original.jpg",mimeType:"image/jpeg",buffer:image}} });
  expect(attachment.status()).toBe(201);
  const source = await attachment.json();
  const sourceAsCover = await put({ ...saved, photos:[source],cover:source.id }, original.revision + 2);
  expect(sourceAsCover.status()).toBe(422);
  const missing = { id:"dish-" + "c".repeat(64) + ".webp", alt:"Missing" };
  const missingCover = await put({ ...saved,photos:[missing],cover:missing.id },original.revision + 2);
  expect(missingCover.status()).toBe(422);
  expect(await missingCover.json()).toMatchObject({error:"An attached photo is missing. Reattach it before saving or approving."});
});

test("returns to search and cooking checks and recovers a stale reader preview", async ({ page }, info) => {
  const title = "Miso salmon " + info.project.name + " " + Date.now();
  await openBook(page);
  await page.getByRole("link", { name: "Add a recipe" }).click();
  await page.getByLabel("Recipe name").fill(title);
  await openIngredientsStep(page);
  await page.getByLabel("Ingredients").fill("2 fillets\n1 tablespoon miso");
  await page.getByLabel("Method").fill("Brush the fish with miso.");
  await openRecipeExtras(page);
  await attach(page, "Add photo");
  await page.getByRole("button", { name: "Save & preview" }).click();
  await page.getByRole("button", { name: "Approve this version" }).click();
  await expect(page).toHaveURL(/#read\//);
  const id = page.url().split("/").at(-1)!;
  const ingredient = page.getByRole("checkbox", { name: "2 fillets" });
  await ingredient.check();
  const navigation = page.getByRole("navigation", { name: "Cookbook navigation" });
  await navigation.getByRole("link", { name: "Reader view" }).click();
  const search = page.getByRole("searchbox");
  await search.fill(title);
  await page.getByRole("article").getByRole("link", { name: title }).click();
  await expect(ingredient).toBeChecked();
  await navigation.getByRole("link", { name: "Reader view" }).click();
  await expect(search).toHaveValue(title);
  await expect(page.getByText("1 match", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeFocused();
  await page.getByRole("article").getByRole("link", { name: title }).click();

  const origin = new URL(page.url()).origin;
  const api = page.context().request;
  const getRecipe = async () => {
    const snapshot = await (await api.get(origin + "/api/book")).json();
    return snapshot.recipes.find((recipe: {id: string}) => recipe.id === id);
  };
  const approved = await getRecipe();
  await page.getByRole("link", { name: "Edit recipe" }).click();
  await page.getByRole("button", { name: "Save & preview" }).click();
  await expect(page).toHaveURL(/#preview\//);
  expect((await getRecipe()).revision).toBe(approved.revision);

  const editedTitle = title + " with ginger";
  const edit = await api.put(origin + "/api/recipes/" + id, {
    headers: { Origin: origin },
    data: { expectedRevision: approved.revision, content: { ...approved.draft, title: editedTitle } },
  });
  expect(edit.status()).toBe(200);
  await page.getByRole("button", { name: "Approve this version" }).click();
  await page.getByRole("button", { name: "Open latest preview" }).click();
  await expect(page.getByRole("heading", { name: editedTitle })).toBeVisible();
  await page.getByRole("button", { name: "Approve this version" }).click();
  await expect(page).toHaveURL(/#read\//);
  await expect(ingredient).not.toBeChecked();
});

test("previews and saves a custom accent across reloads, then resets to a preset", async ({ page }) => {
  await openBook(page);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  const hex = page.getByRole("textbox", { name: "Hex color", exact: true });
  const picker = page.getByLabel("Accent color", { exact: true });
  const save = page.getByRole("button", { name: "Save appearance", exact: true });
  const getAccent = (selector: string) => page.locator(selector).evaluate(element =>
    getComputedStyle(element).getPropertyValue("--accent").trim());
  const originalAccent = await getAccent(".app");

  await picker.fill("#325f8a");
  await expect(hex).toHaveValue("#325f8a");
  expect(await getAccent(".theme-preview")).toBe("#325f8a");
  expect(await getAccent(".app")).toBe(originalAccent);
  await hex.fill("#nothex");
  await save.click();
  await expect(page.getByText("Enter a hex color, such as #325F8A.")).toBeVisible();
  await expect(hex).toBeFocused();
  expect(await getAccent(".theme-preview")).toBe("#325f8a");

  await hex.fill("#FFC");
  await expect(picker).toHaveValue("#ffffcc");
  await expect(page.getByText("Light shades are deepened for readable text and buttons.")).toBeVisible();
  const adjusted = await getAccent(".theme-preview");
  expect(adjusted).not.toBe("#ffffcc");
  await save.click();
  await expect(page.getByText("Cookbook appearance saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Custom", exact: true })).toBeChecked();
  await expect(hex).toHaveValue("#ffffcc");
  expect(await getAccent(".app")).toBe(adjusted);
  const a11y = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(a11y.violations).toEqual([]);

  await page.getByRole("radio", { name: "Ink blue", exact: true }).check();
  expect(await getAccent(".theme-preview")).toBe("#2f5478");
  await save.click();
  await expect(page.getByText("Cookbook appearance saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Ink blue", exact: true })).toBeChecked();
  await expect(hex).toHaveCount(0);
  expect(await getAccent(".app")).toBe("#2f5478");
});

test("turns through approved recipes and shares checks with the individual reader", async ({ page }, info) => {
  await openBook(page);
  const prefix = "Book test " + info.project.name + " " + Date.now();
  const ids: string[] = [];
  for (const label of ["Rice", "Beans", "Soup", "Private draft"]) {
    await page.getByRole("navigation", { name: "Cookbook navigation" }).getByRole("link", { name: "My recipes" }).click();
    await page.getByRole("link", { name: "Add a recipe" }).click();
    await page.getByLabel("Recipe name").fill(prefix + " " + label);
    if (label === "Private draft") {
      await page.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(page.getByText("Draft saved privately.")).toBeVisible();
      continue;
    }
    await openIngredientsStep(page);
    await page.getByLabel("Ingredients").fill("1 cup water");
    await page.getByLabel("Method").fill("Simmer with the lid on.");
    if (label === "Soup") {
      await page.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(page.getByText("Draft saved privately.")).toBeVisible();
      continue;
    }
    await openRecipeExtras(page);
    await attach(page, "Add photo");
    await page.getByRole("button", { name: "Save & preview" }).click();
    await page.getByRole("button", { name: "Approve this version" }).click();
    await expect(page).toHaveURL(/#read\//);
    ids.push(page.url().split("/").at(-1)!);
  }
  await page.getByRole("navigation", { name: "Cookbook navigation" }).getByRole("link", { name: "My recipes" }).click();
  await page.getByRole("link", { name: "Open book" }).click();
  await expect(page.getByRole("heading", { name: "Contents" })).toBeVisible();
  await expect(page.getByRole("link", { name: prefix + " Private draft" })).toHaveCount(0);
  const draftLink = page.getByRole("link", { name: prefix + " Soup Private draft" });
  await draftLink.click();
  await expect(page.getByRole("heading", { name: prefix + " Soup" })).toBeVisible();
  await expect(page.locator(".recipe-intro").getByText("Private draft", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Book contents" }).click();
  await page.getByRole("link", { name: prefix + " Beans" }).click();
  await expect(page.getByRole("heading", { name: prefix + " Beans" })).toBeVisible();
  const ingredient = page.getByRole("checkbox", { name: "1 cup water" });
  await ingredient.check();
  await page.getByRole("link", { name: "Recipe view", exact: true }).click();
  await expect(ingredient).toBeChecked();
  await page.goto("/#book/" + ids[1]);
  await expect(page.getByRole("heading", { name: prefix + " Beans" })).toBeVisible();
  const turns = page.getByRole("navigation", { name: "Turn pages" });
  await expect(turns).toBeVisible();
  await page.locator(".bound-reader").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: prefix + " Rice" })).toBeVisible();
  await turns.getByRole("link", { name: /Previous/ }).click();
  await expect(page.getByRole("heading", { name: prefix + " Beans" })).toBeVisible();
  const a11y = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(a11y.violations).toEqual([]);
});

test("previews two colors, follows system appearance, and persists an explicit mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openBook(page);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("radio", { name: "System", exact: true }).check();
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  await page.getByRole("textbox", { name: "Hex color", exact: true }).fill("#234466");
  const second = page.getByRole("textbox", { name: "Second hex color", exact: true });
  await second.fill("#d9af70");
  await expect(page.locator(".theme-preview")).toHaveAttribute("data-mode", "dark");
  await page.getByRole("button", { name: "Save appearance" }).click();
  await expect(page.getByText("Cookbook appearance saved.")).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("data-mode", "dark");
  const a11y = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(a11y.violations).toEqual([]);

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator(".app")).toHaveAttribute("data-mode", "light");
  await page.getByRole("radio", { name: "Dark", exact: true }).check();
  await expect(page.locator(".theme-preview")).toHaveAttribute("data-mode", "dark");
  await page.getByRole("button", { name: "Save appearance" }).click();
  await expect(page.getByText("Cookbook appearance saved.")).toBeVisible();
  await page.reload();
  await expect(page.locator(".app")).toHaveAttribute("data-mode", "dark");
  await expect(second).toHaveValue("#d9af70");
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await expect(page.locator(".theme-preview")).toHaveAttribute("data-mode", "light");
  await expect(page.locator(".app")).toHaveAttribute("data-mode", "dark");
  await page.getByRole("radio", { name: "System", exact: true }).check();
  await page.getByRole("radio", { name: "Ink blue", exact: true }).check();
  await page.getByRole("button", { name: "Save appearance" }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-mode", "light");
});

test("guests can read only the approved snapshot, and revoke stops text and photo access", async ({ page, browser }, info) => {
  const title = "Guest fixture " + info.project.name + " " + Date.now();
  await openBook(page);
  await page.getByRole("link", { name: "Add a recipe" }).click();
  await page.getByLabel("Recipe name").fill(title);
  await openIngredientsStep(page);
  await page.getByLabel("Ingredients").fill("2 tomatoes");
  await page.getByLabel("Method").fill("Simmer gently.");
  await openRecipeExtras(page);
  await page.getByLabel("Source credit").fill("Private family credit fixture");
  await attach(page, "Add photo");
  await attach(page, "Attach original card");
  await page.getByRole("button", { name: "Save & preview" }).click();
  await page.getByRole("button", { name: "Approve this version" }).click();
  await expect(page).toHaveURL(/#read\//);
  await page.getByText("Share recipe", { exact: true }).click();
  await page.getByRole("button", { name: "Create guest link" }).click();
  const link = page.getByLabel("Guest link");
  await expect(link).toBeVisible();
  const recipeUrl = await link.inputValue();
  const token = new URL(recipeUrl).pathname.split("/").at(-1)!;
  const guest = await browser.newContext();
  try {
    const reading = await guest.newPage();
    await reading.goto(recipeUrl);
    await expect(reading.getByRole("heading", { name: title })).toBeVisible();
    await expect(reading.getByText("Private family credit fixture")).toHaveCount(0);
    await expect(reading.getByRole("link", { name: "Edit recipe" })).toHaveCount(0);
    const image = reading.locator(".reader-hero");
    await expect(image).toBeVisible();
    await image.evaluate(node => (node as HTMLImageElement).decode());
    const guestPhoto = new URL((await image.getAttribute("src"))!, recipeUrl).href;
    const origin = new URL(recipeUrl).origin;
    const ownerBook = await (await page.request.get(origin + "/api/book")).json();
    const saved = ownerBook.recipes.find((entry: {draft: {title: string}}) => entry.draft.title === title);
    expect((await guest.request.get(origin + "/api/book")).status()).toBe(401);
    expect((await guest.request.get(origin + "/api/media/" + saved.draft.photos[0].id)).status()).toBe(401);
    expect((await guest.request.get(origin + "/api/guest/" + token + "/" + saved.draft.source.photo.id)).status()).toBe(404);
    expect((await guest.request.delete(origin + "/api/shares/" + saved.id)).status()).toBe(401);

    await page.getByRole("link", { name: "Edit recipe", exact: true }).click();
    await page.getByLabel("Recipe name").fill(title + " revised");
    await page.getByRole("button", { name: "Save & preview" }).click();
    await page.getByRole("button", { name: "Approve this version" }).click();
    await reading.reload();
    await expect(reading.getByRole("heading", { name: title, exact: true })).toBeVisible();

    await page.getByText("Share recipe", { exact: true }).click();
    await page.getByRole("button", { name: "Turn off link" }).click();
    await expect(page.getByText("Link turned off.")).toBeVisible();
    expect((await guest.request.get(guestPhoto)).status()).toBe(404);
    await reading.reload();
    await expect(reading.getByRole("heading", { name: "Share link unavailable" })).toBeVisible();

    await page.getByRole("navigation", { name: "Cookbook navigation" }).getByRole("link", { name: "Reader view" }).click();
    await page.getByRole("link", { name: "Open book", exact: true }).click();
    await page.getByText("Share book", { exact: true }).click();
    const revokeBook = page.getByRole("button", { name: "Turn off link" });
    const createBook = page.getByRole("button", { name: "Create guest link" });
    await expect(revokeBook.or(createBook)).toBeEnabled();
    if (await revokeBook.isVisible()) await revokeBook.click();
    await createBook.click();
    await expect(link).toBeVisible();
    await reading.goto(await link.inputValue());
    await reading.getByRole("link", { name: title + " revised", exact: true }).click();
    await expect(reading.getByRole("heading", { name: title + " revised", exact: true })).toBeVisible();
    await expect(reading.getByRole("link", { name: "Recipe index" })).toHaveCount(0);
    const axis = await new AxeBuilder({page:reading}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
    expect(axis.violations).toEqual([]);
    await revokeBook.click();
    await expect(page.getByText("Link turned off.")).toBeVisible();
  } finally { await guest.close(); }
});

test("a cooking agent and the browser preserve distinct cooks, original photos and editable feedback", async ({ page, browser }, info) => {
  const base = info.project.use.baseURL!;
  const title = "Weeknight ragù " + info.project.name + " " + randomUUID().slice(0, 6);
  await openBook(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Things I avoid").fill("Sweet cooking wine");
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.getByText("Cooking preferences saved.")).toBeVisible();
  const agent = page.getByRole("button", { name: /^(Pair a cooking agent|Replace cooking token)$/ });
  await agent.click();
  const tokenField = page.getByLabel("Cooking token", { exact: true });
  await expect(tokenField).toBeVisible();
  const headers = { Authorization: "Bearer " + await tokenField.inputValue() };
  const outside = await browser.newContext();
  try {
    const recipeId = randomUUID();
    const first = randomUUID();
    const second = randomUUID();
    const observation = randomUUID();
    const capture = await outside.request.post(base + "/api/agent/capture", { headers, multipart: {
      recipe: JSON.stringify({ requestId: recipeId, title, ingredients: ["250 g pasta"], method: ["Simmer the sauce."] }),
    } });
    expect(capture.status()).toBe(201);
    const upload = await outside.request.post(base + "/api/media", { headers, multipart: {
      image: { name: "sample.jpg", mimeType: "image/jpeg", buffer: image },
    } });
    expect(upload.ok()).toBeTruthy();
    const photo = { ...await upload.json(), alt: "Sunday blue serving bowl" };
    expect(photo.original).toMatch(/^source-/);
    const original = await outside.request.get(base + "/api/media/" + photo.original, { headers });
    expect(await original.body()).toEqual(image);
    const firstContent = { recipeId, cookedOn: "2026-12-01", changes: "Omitted wine", notes: "Better with stock", rating: 5, photos: [photo] };
    for (let retry = 0; retry < 2; retry++) {
      const cook = await outside.request.put(base + "/api/cooks/" + first, { headers, data: { expectedRevision: 0, content: firstContent } });
      expect(cook.ok()).toBeTruthy();
      expect((await cook.json()).revision).toBe(1);
    }
    const firstText = "Use stock instead of wine in " + title + ".";
    const correctedText = "Use unsalted chicken stock in " + title + ".";
    expect((await outside.request.put(base + "/api/observations/" + observation, { headers,
      data: { cookId: first, text: firstText } })).ok()).toBeTruthy();
    expect((await outside.request.put(base + "/api/taste", { headers, data: {} })).status()).toBe(403);
    expect((await outside.request.post(base + "/api/shares/book", { headers })).status()).toBe(403);
    await page.getByRole("link", { name: "My recipes", exact: true }).first().click();
    await page.getByRole("searchbox").fill("Sunday blue serving bowl");
    const photoResult = page.getByRole("button", { name: "View photo: Sunday blue serving bowl, " + title });
    await photoResult.click();
    const preview = page.getByRole("dialog", { name: "Sunday blue serving bowl" });
    await expect(preview.getByAltText("Sunday blue serving bowl")).toBeVisible();
    await expect(preview.getByRole("link", { name: "Open full-size photo" })).toHaveAttribute("href", "/api/media/" + photo.original);
    if (info.project.name === "desktop") {
      const axis = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(axis.violations).toEqual([]);
    }
    await page.keyboard.press("Escape");
    await expect(preview).not.toBeVisible();
    await expect(photoResult).toBeFocused();
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("link", { name: "Cook from this draft" }).click();
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByText("Better with stock")).toBeVisible();
    await page.getByRole("button", { name: "Log a cook" }).click();
    await page.getByLabel("How did it turn out?").fill("The pasta was too soft");
    await page.getByRole("button", { name: "Save cook" }).click();
    await expect(page.getByRole("article").getByText("The pasta was too soft", { exact: true })).toBeVisible();
    const freshBook = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(freshBook.cooks.filter((item: { recipeId: string }) => item.recipeId === recipeId)).toHaveLength(2);
    expect(freshBook.taste.avoids).toBe("Sweet cooking wine");
    expect(freshBook.observations).toContainEqual({ id: observation, cookId: first, text: firstText });
    await page.getByRole("link", { name: "Settings" }).click();
    const observationPath = base + "/api/observations/" + observation;
    expect((await outside.request.patch(observationPath, { headers, data: { expectedText: firstText, text: correctedText } })).status()).toBe(403);
    const observationCard = page.getByRole("article").filter({ has: page.getByText(firstText, { exact: true }) });
    await observationCard.getByText("View cook feedback", { exact: true }).click();
    await expect(observationCard.getByText("Better with stock", { exact: true })).toBeVisible();
    await observationCard.getByRole("button", { name: "Edit observation" }).click();
    await page.getByRole("textbox", { name: "Observation", exact: true }).fill(correctedText);
    await page.getByRole("button", { name: "Save observation" }).click();
    await expect(page.getByText("Observation saved.", { exact: true })).toBeVisible();
    await expect(page.getByText(correctedText, { exact: true })).toBeVisible();
    const corrected = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(corrected.observations).toContainEqual({ id: observation, cookId: first, text: correctedText });
    const ownerHeaders = { Origin: base };
    expect((await page.request.patch(observationPath, { headers: ownerHeaders,
      data: { expectedText: firstText, text: correctedText } })).status()).toBe(200);
    expect((await page.request.patch(observationPath, { headers: ownerHeaders,
      data: { expectedText: firstText, text: "A stale edit" } })).status()).toBe(409);
    await page.goto("/#cook/" + recipeId);
    const previousCook = page.getByRole("article").filter({ hasText: "Better with stock" });
    await previousCook.getByRole("button", { name: "Edit cook" }).click();
    const lateNote = "Save a spoonful of stock for " + title;
    expect((await outside.request.put(base + "/api/observations/" + randomUUID(), { headers,
      data: { cookId: first, text: lateNote } })).ok()).toBeTruthy();
    await page.getByLabel("How did it turn out?").fill("Stock overpowered the sauce.");
    await page.getByRole("button", { name: "Save cook" }).click();
    await page.getByRole("link", { name: "Review what the cookbook learned" }).click();
    const paused = page.getByRole("article").filter({ hasText: correctedText });
    await expect(paused.getByText("Stock overpowered the sauce.")).toBeVisible();
    const late = page.getByRole("article").filter({ hasText: lateNote });
    await expect(late.getByText("Note paused")).toBeVisible();
    await expect(paused).toBeFocused();
    await expect(paused.getByText("Note paused")).toBeVisible();
    const privateRead = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(privateRead).not.toHaveProperty("pendingObservations");
    expect(JSON.stringify(privateRead)).not.toContain(correctedText);
    await paused.getByRole("link", { name: title }).click();
    const editedCook = page.getByRole("region", { name: "Cook history" }).getByRole("article")
      .filter({ hasText: "Stock overpowered the sauce." });
    await expect(editedCook).toBeFocused();
    await editedCook.getByRole("link", { name: "Review what the cookbook learned" }).click();
    await late.getByRole("button", { name: "Forget note" }).click();
    await expect(late).toHaveCount(0);
    await paused.getByRole("button", { name: "Review note" }).click();
    const reviewedText = "Try water for " + title + ".";
    await page.getByRole("textbox", { name: "Observation", exact: true }).fill(reviewedText);
    await page.getByRole("button", { name: "Use this note" }).click();
    await expect(page.getByText(reviewedText, { exact: true })).toBeVisible();
    const reviewed = await (await outside.request.get(base + "/api/book", { headers })).json();
    expect(reviewed.observations).toContainEqual({ id: observation, cookId: first, text: reviewedText });
    await page.getByRole("article").filter({ has: page.getByText(reviewedText, { exact: true }) })
      .getByRole("button", { name: "Forget observation" }).click();
    await expect(page.getByText("Observation forgotten.")).toBeVisible();
    await page.getByRole("button", { name: "Revoke cooking access" }).click();
    await expect(page.getByText("Cooking token revoked.")).toBeVisible();
    expect((await outside.request.put(base + "/api/cooks/" + second, { headers,
      data: { expectedRevision: 0, content: firstContent } })).status()).toBe(401);
  } finally { await outside.close(); }
});

test("cook history records the edition opened by the reader or cooking agent", async ({ page, playwright }) => {
  await openBook(page);
  const origin = new URL(page.url()).origin;
  const headers = { Origin: origin };
  const recipeId = randomUUID();
  const recipePath = "/api/recipes/" + recipeId;
  const upload = await page.request.post("/api/media", { headers, multipart: {
    image: { name: "lemon.jpg", mimeType: "image/jpeg", buffer: image },
  } });
  expect(upload.ok()).toBe(true);
  const photo = { ...await upload.json(), alt: "Lemon" };
  const approved = {
    title: "Edition history fixture", summary: "", duration: "", yield: "", ingredients: ["One lemon"],
    method: ["Squeeze the lemon."], photos: [photo], cover: photo.id, source: { credit: "", note: "", photo: null },
  };
  expect((await page.request.put(recipePath, { headers, data: { expectedRevision: 0, content: approved } })).ok()).toBe(true);
  expect((await page.request.post(recipePath + "/approve", { headers, data: { expectedRevision: 1 } })).ok()).toBe(true);
  expect((await page.request.put(recipePath, { headers, data: {
    expectedRevision: 1, content: { ...approved, method: ["Zest, then squeeze the lemon."] },
  } })).ok()).toBe(true);

  for (const [route, notes, revision] of [["read", "Cooked the approved edition", 1], ["cook", "Cooked the draft", 2]] as const) {
    await page.goto("/#" + route + "/" + recipeId);
    await page.getByRole("button", { name: "Log a cook" }).click();
    await page.getByLabel("How did it turn out?").fill(notes);
    await page.getByRole("button", { name: "Save cook" }).click();
    await expect(page.getByRole("region", { name: "Cook history" }).getByRole("article").getByText(notes, { exact: true })).toBeVisible();
    const book = await (await page.request.get("/api/book")).json();
    expect(book.cooks).toContainEqual(expect.objectContaining({ recipeId, notes, recipeRevision: revision }));
  }

  const paired = await page.request.post("/api/agent/cooking-pair", { headers });
  expect(paired.ok()).toBe(true);
  const { token } = await paired.json();
  const agent = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { Authorization: "Bearer " + token } });
  try {
    const cookPath = "/api/cooks/" + randomUUID();
    const content = { recipeId, cookedOn: null, changes: "", notes: "Cooked with the agent", rating: null, photos: [] };
    const put = (expectedRevision: number, recipeRevision: number) => agent.put(cookPath, { data: { expectedRevision, recipeRevision, content } });
    expect((await put(0, 3)).status()).toBe(422);
    expect((await (await put(0, 1)).json()).recipeRevision).toBe(1);
    expect((await put(1, 2)).status()).toBe(409);
  } finally {
    await agent.dispose();
    await page.request.delete("/api/agent/cooking-pair", { headers });
  }
});

test("appearance previews saved recipes, original cards and unsaved settings", async ({ page, request }, info) => {
  await openBook(page);
  const headers = { Origin: new URL(page.url()).origin };
  const readSettings = async () => (await (await page.request.get("/api/book")).json()).settings;
  const savedSettings = await readSettings();
  const upload = await page.request.post("/api/media", { headers, multipart: {
    kind: "source", image: { name: "test-card.jpg", mimeType: "image/jpeg", buffer: image },
  } });
  expect(upload.status()).toBe(201);
  const original = { ...await upload.json(), alt: "Synthetic handwritten card" };
  const ingredient = "1½ cups diced pears";
  const cardId = randomUUID();
  const sparseCardId = randomUUID();
  const otherId = randomUUID();
  const titleOnlyId = randomUUID();
  const card = {
    title: "Pear Compote with Brown Butter, Toasted Hazelnuts, and a Lemon and Cardamom Syrup",
    summary: "", duration: "15 minutes", yield: "Serves 2",
    ingredients: [ingredient], method: ["1. Dice the pears.", "2. Simmer until tender."],
    photos: [], cover: null, source: { credit: "", note: "", photo: original },
  };
  const other = { ...card, title: "Baked pears", method: ["Halve the pears."], source: { ...card.source, photo: null } };
  const titleOnly = { ...other, title: "Pear ideas", duration: "", yield: "", ingredients: [], method: [] };
  const sparseCard = { ...titleOnly, title: "Tea eggs", summary: "Steep and serve.", method: ["Serve warm."], source: card.source };
  for (const [id, content] of [[cardId, card], [otherId, other], [titleOnlyId, titleOnly], [sparseCardId, sparseCard]] as const) {
    expect((await page.request.put("/api/recipes/" + id, { headers, data: { expectedRevision: 0, content } })).ok()).toBe(true);
  }

  await page.reload();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const preview = page.getByRole("complementary", { name: "Recipe appearance preview" });
  const picker = preview.getByRole("combobox", { name: "Change recipe" });
  await picker.selectOption(titleOnlyId);
  await expect(preview.getByText("Ingredients and steps haven’t been added yet.")).toBeVisible();
  await expect(preview.getByRole("checkbox")).toHaveCount(0);
  if (info.project.name === "phone") {
    await picker.selectOption(sparseCardId);
    await expect(preview.getByRole("img", { name: original.alt })).toBeVisible();
    const description = preview.getByText(sparseCard.summary, { exact: true });
    const title = await preview.getByRole("heading", { name: sparseCard.title, exact: true }).boundingBox();
    const image = await preview.getByRole("img", { name: original.alt }).boundingBox();
    expect(image!.y).toBeLessThanOrEqual(title!.y + 1);
    expect(title!.x + title!.width).toBeLessThanOrEqual(image!.x);
    const body = await description.boundingBox();
    const spacing = await description.evaluate(el => parseFloat(getComputedStyle(el).marginTop));
    expect(body!.y - (title!.y + title!.height)).toBeCloseTo(spacing, 0);
  }
  await picker.selectOption(cardId);
  await expect(preview.getByRole("heading", { name: card.title, exact: true })).toBeVisible();
  await expect(preview.locator(".proof-method")).toHaveText(/^1\s*Step 1\.\s*Dice the pears\.$/);
  const originalLink = preview.getByRole("link", { name: "Open card in a new tab" });
  const originalPath = "/api/media/" + original.id;
  await expect(originalLink).toHaveAttribute("href", originalPath);
  await expect(originalLink.getByRole("img", { name: original.alt })).toBeVisible();
  if (info.project.name === "desktop") {
    const heading = await preview.getByRole("heading", { name: card.title, exact: true }).boundingBox();
    const photo = await originalLink.getByRole("img").boundingBox();
    expect(heading).not.toBeNull();
    expect(photo).not.toBeNull();
    expect(heading!.x + heading!.width).toBeGreaterThanOrEqual(photo!.x + photo!.width - 1);
    expect(heading!.y + heading!.height).toBeLessThanOrEqual(photo!.y + 1);
  }
  expect(await (await page.request.get(originalPath)).body()).toEqual(image);
  expect((await request.get(originalPath)).status()).toBe(401);

  const check = preview.getByRole("checkbox", { name: ingredient, exact: true });
  await check.check();
  const checkedLabel = preview.locator(".proof-lines label:has(input:checked)");
  await expect(checkedLabel).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await picker.selectOption(otherId);
  await expect(preview.getByRole("heading", { name: other.title, exact: true })).toBeVisible();
  await expect(preview.locator(".proof-method")).toContainText("Halve the pears.");
  await expect(check).not.toBeChecked();
  await expect(originalLink).toHaveCount(0);

  const previewName = "Preview " + randomUUID();
  await page.getByLabel("Cookbook name").fill(previewName);
  await expect(preview.getByText(previewName, { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await page.getByRole("radio", { name: "Tomato", exact: true }).check();
  const stepNumber = preview.locator(".proof-method > [aria-hidden]");
  await expect(stepNumber).toHaveCSS("color", "rgb(163, 55, 40)");
  await page.getByRole("radio", { name: "Garden green", exact: true }).check();
  await expect(stepNumber).toHaveCSS("color", "rgb(57, 96, 70)");
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  const swatch = page.locator(".custom-swatch");
  const swatchColor = () => swatch.evaluate(el => getComputedStyle(el).backgroundImage);
  await page.getByLabel("Hex color", { exact: true }).fill("#8f4837");
  const previousSwatch = await swatchColor();
  const secondary = page.getByLabel("Second hex color", { exact: true });
  await secondary.fill("#55669a");
  await expect.poll(swatchColor).not.toBe(previousSwatch);
  await expect(swatch).toHaveCSS("background-image", /rgb\(143, 72, 55\)/);

  if (info.project.name === "phone") {
    // Start beneath the pinned page, then return to the cookbook name by keyboard.
    await secondary.focus();
    await secondary.evaluate(el => el.scrollIntoView({ block: "center" }));
    const cookbookName = page.getByLabel("Cookbook name");
    await expect(preview).toHaveAttribute("data-pin", "");
    for (let stop = 0; stop < 10 && !(await cookbookName.evaluate(el => el === document.activeElement)); stop++) {
      await page.keyboard.press("Shift+Tab");
      await expect.poll(() => preview.evaluate(sheet => {
        const focus = document.activeElement;
        if (!(focus instanceof HTMLElement) || !focus.closest("form.appearance")) return false;
        const field = (focus.closest("label") ?? focus).getBoundingClientRect();
        const sample = sheet.getBoundingClientRect();
        return field.top >= 0 && field.bottom <= window.innerHeight &&
          (sample.bottom <= field.top || sample.top >= field.bottom);
      })).toBe(true);
    }
    await expect(cookbookName).toBeFocused();
    const save = page.getByRole("button", { name: "Save appearance", exact: true });
    await save.focus();
    await page.keyboard.press("Tab");
    await expect(picker).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(check).toBeFocused();
  }
  expect(await readSettings()).toEqual(savedSettings);

  await picker.selectOption(cardId);
  await check.check();
  await page.goto("/#cook/" + cardId);
  await expect(page.getByRole("checkbox", { name: ingredient, exact: true })).not.toBeChecked();
});
