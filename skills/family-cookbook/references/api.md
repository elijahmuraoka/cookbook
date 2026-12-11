# Cooking from an agent

Run the bundled client with Bun and secrets supplied by the runtime. A protected Vercel deployment also needs its server-side automation credential in `COOKBOOK_VERCEL_AUTOMATION_SECRET`. Keep it out of screenshots, messages, and files committed to Git.

| Request | Client command | Input or result |
| --- | --- | --- |
| Suggest a meal or recall a cook | `context [terms ...]` | Explicit tastes and a shortlist of recipes and relevant cook feedback. Omit terms for recent cooks and new ideas, or use ingredients, a dish name or words from the feedback. |
| Find saved images | `find-photos [--page N] [terms ...]` | Private photo and editor links for matching dish photos, cards, references and logged cooks. |
| Read my book | `book` | Recipes with drafts and approved versions, private editor and cooking links, cooks, explicit taste profile, observations with a supporting cook ID |
| Save a draft from a conversation or card | `capture recipe.json [original-card]` | Stable UUID `requestId`, title, optional summary, duration, yield, ingredients, method, chefNotes, credit, and reviewNote |
| Upload a finished or process photo | `photo file` | Media object. Preserve its `id` and private `original`, and add a useful `alt` caption. |
| Update a draft | `recipe UUID update.json` | `{ expectedRevision, content }`. Copy the current draft and change only the intended fields. |
| Record or update a cook | `cook UUID cook.json` | `{ expectedRevision, recipeRevision, content: { recipeId, cookedOn, changes, notes, rating, photos } }`. Set `expectedRevision` to 0 for a new cook. Pass the recipe revision used (approved `published.revision` or draft `revision`). Omitting it defaults to the latest draft on creation and preserves the original on edits. Use an ISO date or null. Rating is 1–5 or null. |
| Remember feedback | `observation UUID observation.json` | `{ cookId, text }`. Use an existing cook with confirmed feedback. |

Use `bun --no-env-file scripts/cookbook.ts` from the installed skill root. These commands call the same private app the owner sees. A book entry has a `recipeUrl` for editing. Its `cookUrl` opens the approved edition or a draft with both ingredients and method. Sparse drafts provide the editor link. All links require owner access.

Use `historyUrl` to open one attempt in Cook history. It appears on each cook in `context` and `book`, on the result of saving a cook, and on photo matches from a cook. Older readers open the recipe editor without scrolling to the attempt. Use `cookUrl` to start cooking again. Links are client output only. Leave them out of update payloads.

The `context` command reads the same private book as the owner and selects matches locally. Pass a few meaningful words, for example `context lentils lemon`. Check which edition the result describes before linking it. Up to three matches include the edition, revision, link, ingredient excerpts, and supporting cook IDs. Counts indicate additional results, cooks and observations. Try another term if a remembered dish is missing.

For an open question, `selection: recent` puts recently cooked recipes first and leaves one place for a newly edited idea without a cook log when available. With search terms, the closer text match wins. Cook history breaks ties. Dish names show recent attempts first. Extra clues such as “too salty” can bring an older attempt to the top. For the latest attempt, search by dish name alone. The client breaks ties by cooking date, falling back to the log edit date for undated cooks. A missing cooking date stays unknown. Read the feedback before recommending a repeat.

The first match includes its ingredients in recipe order, method, summary and any chef notes when these fields fit within 5 KiB of JSON. With `detailsTruncated: false`, use those fields directly. Empty lists mean the draft itself is missing information. A cook’s own `detailsTruncated` flag refers to its notes and changes. Evidence excerpts only explain the match.

For omitted directions you need, select the recipe ID from the `book` response and use `published.content` for the approved edition or `draft` for the draft. For example, with jq installed, set `recipe_id` to the result ID and run `bun --no-env-file scripts/cookbook.ts book | jq --arg id "$recipe_id" '.recipes[] | select(.id == $id)'`.

Reload the book before updating an existing recipe or cook. A legacy draft-only token supports capture. Use an explicitly paired cooking token for lookup and later cooking records. The browser owns preferences, approval, and sharing. For first-time setup and endpoint details, use the cookbook repository’s setup guide.

## Finding an image

`find-photos` is a read-only lookup. The separate `photo file` command uploads an image. Search uses the same private book as **My recipes**. Try `find-photos plum`, `find-photos original card`, or `find-photos cook 2026-04-02`. All words must match the same attachment. Search accepts accent-free text, straight or curly apostrophes, caption fragments and some English word forms, including “browning” for “browned” and “berries” for “berry”. If nothing matches, try fewer words. Both search commands already return JSON. A title can match every photo of the dish. Cards and references also match source credit. Cook photos can match a cook date, changes or notes. The lookup reads metadata only and returns up to eight matches with an omitted count. When `nextPage` is present, repeat the terms on that page, for example `find-photos --page 2 plum`. A null value marks the last page. Each page reads the current book, so restart the search if photos change. A photo used as both a cover and a cook photo appears once per recipe.

Open `recipeUrl` to sign in to the owner app first, then use `photoUrl` in that browser. A dish photo opens its display copy. A source card or reference may be the actual original. These links require owner access and never create a guest share. Keep them private.
