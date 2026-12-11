# Cooking from an agent

Run the bundled client with Bun and secrets supplied by the runtime. A protected Vercel deployment also needs its server-side automation credential in `COOKBOOK_VERCEL_AUTOMATION_SECRET`. Keep it out of screenshots, messages, and files committed to Git.

| Request | Client command | Input or result |
| --- | --- | --- |
| Suggest a meal or recall a cook | `context [terms ...]` | Explicit tastes and a shortlist of recipes and relevant cook feedback. Omit terms for recent cooks and new ideas, or use ingredients, a dish name or words from the feedback. |
| Read my book | `book` | Recipes with drafts and approved versions, private editor and cooking links, cooks, explicit taste profile, observations with a supporting cook ID |
| Save a draft from a conversation or card | `capture recipe.json [original-card]` | Stable UUID `requestId`, title, optional summary, duration, yield, ingredients, method, chefNotes, credit, and reviewNote |
| Upload a finished or process photo | `photo file` | Media object. Preserve its `id` and private `original`, and add a useful `alt` caption. |
| Update a draft | `recipe UUID update.json` | `{ expectedRevision, content }`. Copy the current draft and change only the intended fields. |
| Record or update a cook | `cook UUID cook.json` | `{ expectedRevision, recipeRevision, content: { recipeId, cookedOn, changes, notes, rating, photos } }`. Set `expectedRevision` to 0 for a new cook. Pass the recipe revision used (approved `published.revision` or draft `revision`). Omitting it defaults to the latest draft on creation and preserves the original on edits. Use an ISO date or null. Rating is 1–5 or null. |
| Remember feedback | `observation UUID observation.json` | `{ cookId, text }`. Use an existing cook with confirmed feedback. |

Use `bun --no-env-file scripts/cookbook.ts` from the installed skill root. These commands call the same private app the owner sees. A book entry has a `recipeUrl` for editing. Its `cookUrl` opens the approved edition or a draft with both ingredients and method. Sparse drafts provide the editor link. A saved cook also returns a `cookUrl` for the private view with its history. All links require owner access.

The `context` command reads the same private book as the owner and selects matches locally. Pass a few meaningful words, for example `context lentils lemon`. Check which edition the result describes before linking it. Up to three matches include the edition, revision, link, ingredient excerpts, and supporting cook IDs. Counts indicate additional results, cooks and observations. Try another term if a remembered dish is missing.

For an open question, `selection: recent` puts recently cooked recipes first and leaves one place for a newly edited idea without a cook log when available. With search terms, the closer text match wins. Cook history breaks ties. The client orders cooks by cooking date, falling back to the log edit date for undated cooks. A missing cooking date stays unknown. Read the feedback before recommending a repeat.

The first match includes its ingredients in recipe order, method, summary and any chef notes when these fields fit within 5 KiB of JSON. With `detailsTruncated: false`, use those fields directly. Empty lists mean the draft itself is missing information. A cook’s own `detailsTruncated` flag refers to its notes and changes. Evidence excerpts only explain the match.

For omitted directions you need, select the recipe ID from the `book` response and use `published.content` for the approved edition or `draft` for the draft. For example, with jq installed, set `recipe_id` to the result ID and run `bun --no-env-file scripts/cookbook.ts book | jq --arg id "$recipe_id" '.recipes[] | select(.id == $id)'`.

Reload the book before updating an existing recipe or cook. A legacy draft-only token supports capture. Use an explicitly paired cooking token for lookup and later cooking records. The browser owns preferences, approval, and sharing. For first-time setup and endpoint details, use the cookbook repository’s setup guide.
