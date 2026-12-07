# Private cookbook pilot

- Verify owner scope, protect production and previews, and validate denial on a sanitized deployment.
- Put one small private recipe document behind a conditional Blob store, with immutable photo keys and uncached reads of revisions. Implement auth, private media, idempotent draft capture and revision-checked saves and approvals. Prove the invariants in unit and API tests.
- Ship one warm owner UI, private reader edition, theme choice, search, manual editing, upload recovery and optional browser-managed agent pairing.
- Run Playwright and axe on the release revision. Inspect the phone and keyboard journey. Send a frozen revision and sanitized acceptance instructions to an independent reviewer in Rex.
- Deploy the approved commit and smoke-test both live creation paths and direct denied data and media requests. Document owner access, daily operations, and recovery.
