# Develop the cookbook

The browser and the bundled cooking skill talk to the same HTTP API. Each installation serves one household. The public repository contains the application, the skill, and synthetic tests. A running installation owns its recipes, photos, and credentials.

## Follow a recipe from capture to sharing

1. The guided editor or agent client saves a private draft. `lib/api.ts` checks the caller and validates the request. `lib/model.ts` defines the draft, revision, and approved reader edition. An agent can retry the same capture with the same request ID.
2. When two edits arrive, the server checks the expected revision. The browser uses `lib/reconcile.ts` to keep independent changes and ask the owner about overlapping edits.
3. Approval freezes the reader edition. A later edit updates the draft. A cook entry records what happened on a particular date and references the recipe revision used. Explicit taste settings and observations from individual cooks live in `lib/journal.ts`.
4. `lib/sharing.ts` creates a time-limited snapshot of an approved recipe or book. The guest API serves the media referenced by that snapshot. Source cards and cook history belong to the owner. On Vercel the optional `guest-relay/` forwards the guest routes to the protected app.

The [API reference](api.md) documents permissions and request shapes. The [cooking skill](../skills/family-cookbook/SKILL.md) describes how an agent should use them.

## Store and restore the book

`lib/store.ts` uses a JSON collection and separate content-addressed media files. On a local host, an external data directory survives checkout and application updates. Conditional revision checks, a directory lock, and a rename protect concurrent local edits. On Vercel, the same operations use private Blob storage and conditional writes. Both support the [portable backup and restore workflow](setup.md#rehearse-backup-restore-and-rollback).

This release supports up to 500 recipes and a 1,500,000-byte collection document. Media bytes live outside that document. New optional fields must work with older saved recipes, the editor, agent capture, reader projection, and portable backups. Extend the existing store interface if a new deployment needs a different storage engine.

## Exercise the browser and agent

Use Node.js 24 and Bun in a clean checkout. Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test`, and `bun run build`. For the browser suite, start the built server on loopback with a new disposable store. This key is a public test fixture.

```sh
test_store="$(mktemp -d)"
COOKBOOK_DATA_DIR="$test_store" \
COOKBOOK_OWNER_KEY=local-test-key-for-cookbook-review-only \
COOKBOOK_GUEST_ORIGIN=http://127.0.0.1:3416 \
bun run start --hostname 127.0.0.1 --port 3416
```

In a second terminal in the checkout, run the following commands. If Chromium is already installed, set `COOKBOOK_CHROMIUM_PATH` to its executable and skip the browser installation.

```sh
bunx playwright install chromium
COOKBOOK_TEST_URL=http://127.0.0.1:3416 bun run test:browser
```

The browser suite uses synthetic recipes, desktop Chrome, and an emulated phone viewport. It covers guided capture, page dragging, reduced motion, stale edits, pairing, photo access, and share revocation. Stop the test server when the run finishes. For a first-user check, follow the [setup guide](setup.md) in a separate installation, pair an agent, then open the saved recipe in a fresh browser.
