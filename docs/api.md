# Cookbook API

Send JSON with `Content-Type: application/json` unless an action says multipart. All routes are under `/api`. The owner app uses an HttpOnly session. Its write routes require a same-origin browser request. A cooking token is a bearer credential explicitly paired by the owner. On protected Vercel installations give the automation process its separately approved deployment credential.

| Route | Methods | Owner | Cooking token | Draft-only token |
| --- | --- | --- | --- | --- |
| `book` | GET | Read private drafts, approved editions, cooks, preferences, observations | Same read except paused observations | |
| `agent/capture` | POST multipart | Pair a token for capture | Save a draft | Save a draft |
| `recipes/{id}` | PUT | Save a draft | Save a draft | |
| `recipes/{id}/approve` | POST | Approve current saved revision | | |
| `media`, `media/{id}` | POST multipart, GET | Upload or retrieve private media | Same | |
| `cooks/{id}` | PUT | Add a cook or update an existing one | Same | |
| `taste` | PUT | Set explicit preferences | | |
| `observations/{id}` | PUT, PATCH, DELETE | Save, correct, or forget an observation | Save from existing cook feedback | |
| `settings` | PUT | Set name and appearance | | |
| `agent/pair`, `agent/cooking-pair` | POST, DELETE | Pair/replace or revoke the corresponding token | | |
| `shares/{id or book}` | GET, POST, DELETE | Check, create, or revoke a reader link | | |

Guest GET routes are `guest/{token}` and `guest/{token}/{photoId}`. A snapshot contains only approved reader fields and dish renditions. Revocation affects subsequent requests. Recipients can save anything they already received.

## Writes and retries

- Save a recipe as `{ expectedRevision, content }`. Content includes title, summary, duration, yield, ingredients, method, photos, cover, source, and optional `chefNotes`. Chef notes appear in the approved reader. Omit the field to preserve existing notes or send an empty string to clear them. Read an existing record before editing it. For a new record, generate a UUID and use revision 0.
- Capture accepts a `recipe` JSON field and an optional `sourcePhoto` still image. The JSON needs `requestId` and `title`. Use the same UUID and fields on a retry. Reusing the UUID for different content returns 409.
- Upload multipart `image` to `media`. Use `kind=source` for the original recipe card. The default dish upload returns its display ID and a private original ID. Cards, original bytes, and cook photos require authorized access.
- Save a cook as `{ expectedRevision, recipeRevision, content: { recipeId, cookedOn, changes, notes, rating, photos } }`. Use the recipe revision you cooked from (`published.revision` for an approved edition or `revision` for the draft). The optional `recipeRevision` must be a positive integer no greater than the latest draft revision. Omitting it on creation records the latest draft revision. Edits retain the original recipe revision and return 409 if a different one is supplied. `expectedRevision` tracks edits to the cook itself. Use an ISO date or null, and a rating from 1 to 5 or null. Photos have an ID, `alt` caption, and optional `original`. Each attempt has its own UUID. Revisions detect stale edits, and retrying the same result keeps its revision.
- Preferences accept `likes`, `avoids`, `equipment`, and `notes`. An observation accepts `cookId` and `text`. It requires source cook feedback and has its own stable UUID. The owner can correct it with `{ expectedText, text }` or forget it. The underlying cook and its feedback stay intact.
- Changing the notes, changes or rating of an existing cook moves its observations out of active use. Date and photo edits preserve them. The owner sees `pendingObservations` on the book and the updated cook’s active and pending lists in the owner-only `feedback` field on save. The cooking token receives neither pending notes nor this extra field. If a write returns 409 for a paused note, leave it for owner review.
- To resume a paused observation, read the current source cook and PATCH the observation with `{ expectedText, text, expectedCookRevision }`. Send its current cook revision, including when keeping the same text. The cook must still have feedback. DELETE forgets either an active or a paused observation.
- A 409 on a stale revision means reload before reconciling changes. A 401 on a bearer call means check the connection or request a fresh token from the owner. Keep keys and tokens in a secret store.
