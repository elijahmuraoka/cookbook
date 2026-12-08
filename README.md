# The Family Cookbook

Keep family recipes, handwritten cards, and the notes you make after dinner in your own private cookbook. You can do it all in the browser. Pair a cooking agent if you want to send a photo from a conversation or ask what to cook next.

## Start your own book

Install Git, Bun, and Node.js 24, then run:

```sh
git clone https://github.com/elijahmuraoka/cookbook.git
cd cookbook
bun install --frozen-lockfile &&
bun run setup:local &&
bun run build &&
bun run start --hostname 127.0.0.1 --port 3000
```

Open [your cookbook](http://127.0.0.1:3000). Copy the generated owner key from the checkout’s private `.env.local` file into the sign-in field. Name your book and save your first recipe. The key stays on your host and belongs in your password manager.

Your server stores recipes and photos in `~/cookbook-data` by default. Closing a browser or updating the checkout keeps that folder intact. Every device and paired agent using the same server sees the same book. A local install needs no cloud account, database service, or subscription. For access from your phone, a different data directory, agent pairing, and recovery, follow the [setup guide](docs/setup.md).

## Save a recipe and cook from it

- Start with a title. Save the draft immediately, or continue through servings, ingredients and method, and optional chef notes. A private source card can preserve the handwriting and credit alongside the recipe.
- Preview and approve the edition you want to cook from. Open it by name or drag the page edge in **Open book**. Editing the draft preserves the last approved edition.
- Choose **Log a cook** to remember how it went, what changed, and any photos. Another cook gets its own entry. Pair a cooking agent to use that history alongside the preferences you set in Settings.
- Share an approved snapshot when you want someone else to read it. The [sharing guide](docs/setup.md#share-approved-recipes) explains how to enable guest links and revoke them.

## Optional draft-only capture

In **Settings**, pair an agent and copy the displayed draft token to that agent's secret store. For automated access to Vercel's protected deployment, use a separate project automation credential authorized by the owner. Keep it in the agent's secret store with the draft token. Only the draft token authorizes a cookbook write. The draft-only token can upload a source card and create private drafts. Use the Cooking agent token when an agent needs cookbook lookup and cook records.

Set `COOKBOOK_URL`, `COOKBOOK_AGENT_TOKEN`, and, when using Vercel Automation, `COOKBOOK_VERCEL_AUTOMATION_SECRET`. Use `bun --no-env-file scripts/capture.ts path/to/recipe.json path/to/source.jpg` so the agent process skips the checkout's owner environment file. You can omit the source photo for a cooking-chat draft.

The JSON needs a title and a UUID `requestId`. Keep the same request ID when retrying the same content. Optional fields are `summary`, `duration`, `yield`, `ingredients` and `method` arrays of strings, `credit`, and `reviewNote`. Confirmed details go into the recipe. Put unclear or conflicting details in `reviewNote` so you can resolve them in the editor. The returned link opens the private draft. Revoke or replace a token from Settings.

## Development and Vercel

For development, run `bun run dev` with the local `COOKBOOK_OWNER_KEY` and `COOKBOOK_DATA_DIR`. Run `bun run typecheck`, `bun test` and the Playwright suite against that isolated local server. Tests use the documented synthetic development key and only generated fixtures. Set `COOKBOOK_TEST_URL` to override the default loopback URL. Set `COOKBOOK_CHROMIUM_PATH` when using an existing Chromium binary.

Production uses a private Vercel Blob store and a protected Vercel project. Enable Vercel Authentication on all deployment URLs before uploading content. Connect Blob for the production environment and store the owner key as a production secret. Keep these settings in Vercel. Deploy a clean verified commit with its revision in deployment metadata. If an application release needs a rollback, promote the preceding compatible deployment. The cookbook data continues to live in the same store. Its state document is versioned internally and photos have immutable content IDs. A front-end rollback does not roll back stored recipes. If the owner key is lost, rotate it through the verified project and redeploy. Rotation ends existing app sessions. Keep the key and the agent credential out of source control.


## Optional guest links

Set `COOKBOOK_GUEST_ORIGIN` to the HTTPS origin guests can reach. For localhost tests, set it to the local HTTP origin. Without this setting, the owner interface and guest routes keep sharing disabled.

If your main URL is protected, expose just the guest page, guest API, and their static assets at a dedicated origin. Forward `/share/:token`, `/api/guest/:token`, `/api/guest/:token/:photo`, and `/_next/static/*` to this app. Keep the owner routes behind their existing protections. If a private upstream requires a credential, the reverse proxy provides it server-side. Verify signed-out requests to the book and editor APIs still fail before sharing anything.

Use **Share recipe** on the approved reader or **Share book** on the book cover. Each link shows a snapshot of the approved version at creation and expires after 30 days. **Turn off link** ends future access to the snapshot and its photos. You can create a new link to share later changes.

## Cook history and taste

Open a saved recipe and choose **Log a cook**. Keep each attempt in its own entry with changes, a rating, and photos. If you edit a cook while an agent adds a photo, saving keeps both changes. If you both edit the same field, the editor shows both versions and asks which to keep. Search can find a draft by its cook notes or photo captions. Settings lets you set likes, avoids, equipment, and your own cooking notes. Open a learned observation’s cook feedback to see its source, then edit or forget the observation. The approved recipe content and guest links omit cook history and original images.

Pair **Cooking agent** in Settings for recipe lookup and cook feedback. The bundled [Family Cookbook skill](skills/family-cookbook/SKILL.md) includes its own client. The [first-time setup guide](docs/setup.md) covers local setup, deployment, connecting Toolkit, and backup and restore. The [API reference](docs/api.md) lists owner, cooking-agent, and guest permissions.

## Private collection import

`bun scripts/import-library.ts manifest.json` validates the entire source bundle and previews the import against the configured store. Pass `--apply` to save it. The optional `--approve-ready` flag places complete recipes with a dish cover in the private reader. Review the dry run first and take a private backup of an existing store. Import bundles and originals belong outside Git. Existing matching records are preserved, and a retry uses the same recipe and cook IDs.

## Guest relay

For a protected Vercel owner deployment, use [guest-relay](guest-relay) as a separate public project. Its [setup guide](docs/setup.md#share-approved-recipes) shows how to authorize its short-lived project identity. The relay serves guest pages, token-scoped guest data and photos, and Next static assets. It needs no owner key or Blob credential.

Set `COOKBOOK_GUEST_ORIGIN` on the owner app to the relay URL and deploy. From a fresh browser, verify an explicitly shared sample opens and that both the page and cached-photo URL fail on a new request after revocation. Confirm that the relay rejects owner pages and APIs. The public relay's environment must use its own project scope.
