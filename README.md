# The Family Cookbook

A private, phone-first cookbook. The owner can work entirely in a browser. A paired cooking agent can look up recipes and save drafts and cook feedback into the same book.

## Use the cookbook

Open it in a Vercel account authorized for the project, then enter your cookbook key. Give the book a name and pick a theme. Add a recipe with just its name, or attach its original card, add a dish photo, and fill in the ingredients and method. **Save draft** keeps it in My recipes. **Save & preview** opens the reader version you can review before you approve it. Updating a draft leaves any previously approved copy intact. The reader view stays inside this private site. Use **Open book** to browse approved recipes as pages, or open a recipe directly from the index. In Settings, choose System, Light, or Dark and select a preset or customize the accent and the surface tint.

A source card is private, with its credit and any open questions. The reader page shows only the approved recipe fields and dish photos. Upload JPEG, PNG, WebP or AVIF. The original card stays byte-for-byte intact, up to 3.8 MB. Dish photos are resized and stripped of extra metadata for display. Select a smaller copy for unsupported formats.

## Optional draft-only capture

In **Settings**, pair an agent and copy the displayed draft token to that agent's secret store. For automated access to Vercel's protected deployment, use a separate project automation credential authorized by the owner. Keep it in the agent's secret store with the draft token. Only the draft token authorizes a cookbook write. The draft-only token can upload a source card and create private drafts. Use the Cooking agent token when an agent needs cookbook lookup and cook records.

Set `COOKBOOK_URL`, `COOKBOOK_AGENT_TOKEN`, and, when using Vercel Automation, `COOKBOOK_VERCEL_AUTOMATION_SECRET`. Use `bun --no-env-file scripts/capture.ts path/to/recipe.json path/to/source.jpg` so the agent process skips the checkout's owner environment file. You can omit the source photo for a cooking-chat draft.

The JSON needs a title and a UUID `requestId`. Keep the same request ID when retrying the same content. Optional fields are `summary`, `duration`, `yield`, `ingredients` and `method` arrays of strings, `credit`, and `reviewNote`. Confirmed details go into the recipe. Put unclear or conflicting details in `reviewNote` so you can resolve them in the editor. The returned link opens the private draft. Revoke or replace a token from Settings.

## Self-host one cookbook

Use Bun and Node.js 24. Run `bun install --frozen-lockfile`, then `bun run setup:local`. The command creates a private `.env.local` with an owner key and an external data directory, or keeps an existing configuration. Back up the data directory to keep both recipes and their image files. The file-backed server runs without Vercel or Blob credentials.

Run `bun run build`, then `bun run start --hostname 127.0.0.1 --port 3000`. Open `http://127.0.0.1:3000` on the host and use the owner key to set up the book. For access from your authorized devices, keep the app bound to loopback and place [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) in front of it with access rules for your devices. Serve is limited to the permitted tailnet. The current app also prompts for its owner key.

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

For a Vercel owner deployment with protection enabled, [guest-relay](guest-relay) is a separate, small public project. Set its server-only `COOKBOOK_PRIVATE_ORIGIN` to the protected owner's stable HTTPS origin and `COOKBOOK_RELAY_AUTOMATION_SECRET` to that project's approved Vercel Automation credential. The relay forwards only guest pages, token-scoped guest JSON and photos, and Next static assets. It accepts GET requests and never forwards browser cookies. It can run without the owner key or a Blob credential.

Set `COOKBOOK_GUEST_ORIGIN` on the owner app to the relay URL and deploy. From a fresh browser, verify an explicitly shared sample opens and that both the page and cached-photo URL fail on a new request after revocation. Confirm that the relay rejects owner pages and APIs. The public relay's environment must use its own project scope.
