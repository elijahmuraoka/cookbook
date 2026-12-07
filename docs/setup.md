# Set up your own cookbook

You need Git access to this repository, Bun, and Node.js 24 or a compatible newer version. Start from a clean checkout of the cookbook revision you want to run. The file-backed setup below uses your machine and an ordinary directory for data. Vercel and cloud storage are optional.

## Run a private cookbook locally

From the checkout root, use a shell without owner variables exported from another cookbook:

```sh
bun install --frozen-lockfile &&
bun run setup:local &&
bun run build &&
bun run start --hostname 127.0.0.1 --port 3000
```

Setup keeps the data outside the checkout in `~/cookbook-data` by default. Pass a different empty directory as an argument, for example `bun run setup:local "$HOME/family-recipes"`. Open `.env.local` in a local editor and copy the `COOKBOOK_OWNER_KEY` into your password manager. Open [the local cookbook](http://127.0.0.1:3000), sign in, name the book, and save a draft with **Add a recipe**. Reload to confirm it persisted.

If setup is interrupted, rerun the same commands. An existing valid `.env.local` keeps its key and data location. If the script reports an incomplete environment file left by an older setup, review it locally and recover any existing key and data path. If the file is empty and you have never created a cookbook in this checkout, move it aside and rerun setup. If port 3000 is already in use, choose a different port and use that same URL for any local agent. For access from other devices, place the local app behind an authenticated private HTTPS route such as Tailscale Serve.

## Connect an agent

1. In **Settings → Cooking agent**, choose **Pair a cooking agent**. Put the new token into the agent's secret store as `COOKBOOK_AGENT_TOKEN`. Set `COOKBOOK_URL` to the app URL the agent itself can reach.
2. Install the cookbook's bundled skill on that agent. For Hermes with Tomoji Toolkit, run `tomoji skills install --external "$COOKBOOK_REPO_URL" --skill family-cookbook --hermes --dry-run` with the repository URL your agent host can access. Check the selected target, then rerun the same command without `--dry-run`. Start a fresh conversation and ask for help using an ingredient already in the test draft.
3. Ask the agent to save a private sample recipe. Open **My recipes** in the browser and verify it appears once. Keep the owner key out of the agent's environment. The cooking token can read your cookbook and write drafts, photos, and cook records. Approving or sharing recipes, revoking access, and editing declared preferences use the owner session.

For a transport check before connecting the skill, run the included command with sample data. Use a shell that receives only the agent credentials from your secret store. The `--no-env-file` flag keeps Bun from loading the checkout's owner key into the agent process. The script prints the draft URL.

```sh
sample_dir="$(mktemp -d)"
node -e 'process.stdout.write(JSON.stringify({
  requestId: require("node:crypto").randomUUID(),
  title: "Setup check: Lemon toast",
  ingredients: ["Bread", "Lemon"],
  method: ["Toast the bread and finish with lemon."]
}))' > "$sample_dir/recipe.json"
bun --no-env-file scripts/capture.ts "$sample_dir/recipe.json"
```

On a protected Vercel project, also grant the agent a separate server-side Vercel Automation credential through `COOKBOOK_VERCEL_AUTOMATION_SECRET`. It gets the agent to the application, where the cooking token still controls access. If the agent returns Unauthorized, verify the configured app URL, token, and hosting gate independently. Issue a replacement token from Settings when needed.

## Deploy on your personal Vercel account

Create or select a project you control, and configure Deployment Protection for all URLs before bringing in personal data. Connect a **private** Vercel Blob store. Set the project’s production `COOKBOOK_OWNER_KEY` and `BLOB_READ_WRITE_TOKEN` through the environment settings. Use a separate store or file-backed data for staging. Record the app revision with the deployment so the tested build can be identified later.

Guest sharing is optional. Keep the production owner's app protected. For guest sharing, configure `COOKBOOK_GUEST_ORIGIN` for a separate, HTTPS guest entry point that forwards the read-only share page, guest snapshot and photo API, and required static assets. Keep the relay's authentication server-side. With sample content, confirm a signed-out guest can read the intended edition, the owner routes stay private, and turning off the link revokes access to that edition and its photos.

## Rehearse backup, restore, and rollback

The portable backup is a private directory. It includes the collection, approved editions, originals, cook history, and preference data. Re-pair any agent and create fresh share links after restoring. Keep a backup outside both the source data directory and the destination data directory.

Stop editing while taking a release backup. Use a new archive directory and restore to a new data directory:

```sh
bun scripts/backup.ts export /path/to/private-backup --disk "$HOME/cookbook-data"
bun scripts/backup.ts restore /path/to/private-backup --disk "$HOME/cookbook-restored"
```

For a Blob backup, supply the source store's token through your secret manager and use `export /path/to/private-backup --blob`. To restore to Blob, use a token for a **new** private store with `restore /path/to/private-backup --blob`. Always verify which store the token is for. Supported photo uploads preserve the original bytes. When the browser converts a large or HEIC photo, it flags the smaller copy and retains the uploaded rendition. Keep the device original if you need the full-size file. An archive is ready to restore once `manifest.json` exists and the restore command verifies its contents. It checks referenced photos by digest before writing the cookbook, stages the media, and refuses to replace a different collection.

Start a separate loopback test server against the restored data, using the existing build and owner key:

```sh
COOKBOOK_DATA_DIR="$HOME/cookbook-restored" bun run start --hostname 127.0.0.1 --port 3001
```

Open [the restored cookbook](http://127.0.0.1:3001) and check a draft, its approved reader edition, a full-size original photo, and a cook entry. Retry the restore against the same test destination. The JSON result should report `"restored": false` with the same recipe and photo counts. Keep the original store through that check.

Before upgrading a live app, take a verified backup and rehearse the upgrade against the restored test store. To roll back compatible app code on Vercel, restore the prior known deployment on the private project and verify that it can read and preserve the current data. The deployment rollback keeps the store in place. If an older build needs earlier data, restore the pre-upgrade backup into a separate private store and verify it before switching traffic.

A file-backed store coordinates concurrent app and CLI writes through a lock directory. If a machine stops mid-write and subsequent writes stay busy, stop all processes using the data directory before inspecting an orphaned cookbook/.write-lock directory. Keep the data and backup in place.
