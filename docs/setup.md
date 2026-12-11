# Set up your own cookbook

You need Git, Bun, and Node.js 24. The local setup stores your recipes and original photos in a folder on your machine. Vercel and cloud storage are optional.

```sh
git clone https://github.com/elijahmuraoka/cookbook.git
cd cookbook
```

To ask your agent to guide the setup, give it this prompt.

> Clone https://github.com/elijahmuraoka/cookbook.git and use docs/setup.md from that checkout to start my private cookbook on this computer. Tell me where to find my owner key so I can sign in myself. Help me pair your cooking token, save a sample recipe, and show me where it appears in the browser.

## Run a private cookbook locally

From the checkout root, use a shell without owner variables exported from another cookbook:

```sh
bun install --frozen-lockfile &&
bun run setup:local &&
bun run build &&
bun run start --hostname 127.0.0.1 --port 3000
```

Setup keeps the data outside the checkout in `~/cookbook-data` by default. Pass a different empty directory as an argument, for example `bun run setup:local "$HOME/family-recipes"`. Open `.env.local` in a local editor and copy the `COOKBOOK_OWNER_KEY` into your password manager. Open [the local cookbook](http://127.0.0.1:3000), sign in, name the book, and save a draft with **Add a recipe**. Reload to confirm it persisted. Each browser stays signed in for 12 hours. Signing in on a second device opens the same book. Signing out or clearing a browser’s cookies ends access on that browser. Rotating the server’s owner key ends existing owner sessions.

If setup is interrupted, rerun the same commands. An existing valid `.env.local` keeps its key and data location. If the script reports an incomplete environment file left by an older setup, review it locally and recover any existing key and data path. If the file is empty and you have never created a cookbook in this checkout, move it aside and rerun setup. If port 3000 is already in use, choose a different port and use that same URL for any local agent.

### Where the book lives

The server owns the data directory. It holds the collection in `cookbook/v1.json` and uploaded files in `cookbook/media/`. The browser and agent both use the server API. The whole collection document currently has a 1,500,000-byte limit. Photo files are stored separately. Use a persistent local disk for a single instance, and back up both parts together using the commands below. On a removable drive, choose a dedicated subfolder such as `/Volumes/Family/kitchen-data`. If the drive disconnects, the missing subfolder stops reads and writes. A mount point by itself may still exist after the drive is removed.

Loopback works on the host computer. For a phone on your tailnet, run `tailscale serve --bg http://127.0.0.1:3000` on that host, open its printed HTTPS URL on the phone, and sign in with the same owner key. The host must be awake and running the server. Check that the tailnet grants access only to the intended devices or people. A guest outside the tailnet needs a reachable guest origin. [Tailscale Serve documentation](https://tailscale.com/docs/features/tailscale-serve)

## Connect an agent

1. In **Settings → Cooking agent**, choose **Pair a cooking agent**. Put the new token into the agent's secret store as `COOKBOOK_AGENT_TOKEN`. Set `COOKBOOK_URL` to the app URL the agent itself can reach.
2. Install the cookbook's bundled skill on that agent. For Hermes with Tomoji Toolkit, first run `hermes config path` and confirm it points to the profile you want to use. Hermes needs a working native runtime for Toolkit to verify skill protection. Preview the install with `tomoji skills install --external https://github.com/elijahmuraoka/cookbook.git --skill family-cookbook --hermes --dry-run`. Use your fork's URL if applicable.
3. If Toolkit shows a Hermes managed-root plan, add its printed directory under `skills.external_dirs` in that profile's `config.yaml`. Keep the existing entries. Rerun the install command without `--dry-run` and confirm the selected skill.
4. In a fresh conversation, ask what to make with an ingredient from the draft you saved. Open the recipe link and check which saved dish or cook informed the suggestion. If your draft only has a title, the link opens its editor. Ask the agent to save a private sample recipe. Open **My recipes** in the browser and verify it appears once. Keep the owner key out of the agent's environment. The cooking token can read your cookbook and write drafts, photos, and cook records. Approving or sharing recipes, revoking access, and editing declared preferences use the owner session.

If the preview only mentions staging an external source, check that it names the intended checkout. The install can ask for confirmation. In an unattended setup, use `--yes` only after reviewing the target profile, source and skill. Confirm that the installed agent can open `family-cookbook`. A staged source alone does not confirm installation.

To test image retrieval, add a sample photo with a distinctive caption to the draft. Ask the agent to find the photo by that caption. Sign in to the owner app before opening the private photo link.

If your agent keeps giving generic meal advice, inspect its actions for a cookbook lookup. You can add “Use Family Cookbook for personal meal suggestions and questions about my past cooks” to its instructions. Hermes also supports binding a skill to a dedicated Telegram forum topic.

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

## Share approved recipes

Keep the owner app protected. Create a separate public project on the same Vercel team and set its root directory to `guest-relay`. Set `COOKBOOK_PRIVATE_ORIGIN` on the relay to the owner's HTTPS origin. Keep Secure Backend Access with OIDC Federation enabled on the relay project. In the owner project's **Deployment Protection → Trusted Sources**, add the guest project and limit its rule to production calling production.

To use the relay's short-lived project identity, leave `COOKBOOK_RELAY_AUTOMATION_SECRET` unset. An existing relay with a dedicated Vercel Automation credential can keep using that server-only setting.

Vercel can classify the first deployment in an empty project as production even when the CLI requests preview. Use an existing protected staging project for preview rehearsals. For a planned first production release, use `vercel deploy --prod --skip-domain` to stage it without assigning the production domain. Check the deployment and promote it when you're ready to serve guests.

Set `COOKBOOK_GUEST_ORIGIN` on the owner app to the relay's HTTPS origin and deploy that change. Create a link for an approved sample. In a signed-out browser, open the link and its photo. Check that the relay rejects owner paths and that the sample reflects the approved edition. Turn off the link and reload both the page and the photo. Both requests should fail.

## Rehearse backup, restore, and rollback

The portable backup is a private directory. It includes the collection, approved editions, originals, cook history, and preference data. Re-pair any agent and create fresh share links after restoring. Keep a backup outside both the source data directory and the destination data directory.

A backup requires a saved cookbook. If the directory or collection is missing, verify the source path and reconnect its disk before retrying. Stop editing while taking a release backup. Use a new archive directory and restore to a new data directory:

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
