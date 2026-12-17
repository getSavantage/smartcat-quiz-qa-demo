# Assessment QA Editor

Independent Smartcat-inspired prototype. Not a Smartcat product or integration.

Run `node render.cjs` and open `publish/index.html` in a current desktop browser. The sample mode has seven actual QA examples; publish those excerpts only if you have the rights and approval to do so. In **Open files**, select an English XLSX, its Russian Smartcat XLSX export, and an answer-key JSON. The bundled example files are synthetic.

## Supported import

- One simple XLSX worksheet per file; 1–100 questions; maximum 4 MiB per input. English headers must be `id, question, option_a, option_b, option_c, option_d`, optionally `feedback` at the end. Target captions can be translated, but column and row order must match. Text cells only. For questions with two options, leave C and D blank.
- IDs are 1–32 ASCII letters/digits with optional dot, underscore or hyphen; start with a letter/digit. IDs are case-sensitive and must be unique. The two sheets must contain the same ordered IDs. Answer-key order may differ; its ID set must be identical.
- Key shape: `{"questions":[{"id":"q01","correct_option":"b"}]}`. Only ID and answer letter are used; other metadata is ignored.
- Unsupported: XLS, XLSM, macros, encrypted or ZIP64 archives, external/hyperlink relationships, formulas, multiple sheets, merged cells, validations, images and other non-flat workbook features. The browser must support ZIP raw deflate via DecompressionStream. Output is JSON, not a patched/reimportable XLSX.
- The page uses browser memory only and no remote services. The original files remain untouched. Only explicitly accepted target fields go into the edit list, and the full output retains other fields and the key. Save the JSON before refreshing or opening a different dataset.

## Private workspace (optional)

Guest mode has no sign-in prompt and never contacts Supabase. An owner may set the Netlify **build** environment value `QA_SUPABASE_PUBLISHABLE_KEY` to the dedicated QA project's browser-publishable key (must start `sb_publishable_`). Do not put it in a repository, and never configure a service-role/secret key. The only permitted connection is the separately verified project origin hardcoded in this package. If omitted, the build CSP disables all connections and the workspace panel reports that it is unavailable. The publishable key is designed to appear in the configured client bundle; authorization comes from authenticated Supabase owner-only RLS, not hiding the public key. Set no wildcard redirect or public registration.

A workspace owner separately provisions approved users a **dedicated QA application account/password**. Dashboard/admin credentials are not supported. The page implements no signup, magic-link or invite sending. On explicit password sign-in, Supabase issues an access token only used in memory. No password, access token or refresh token is written to Web storage, logs or cookies. Reloading, navigation, sign-out or token expiry clears the local token; sign-out is local and does not revoke already-issued access tokens at Supabase. Use the account owner's Supabase controls to revoke access, if needed.

An invited account can explicitly list/open/delete its own snapshots. Saving takes 20–100 rows and up to 512 KiB of decoded quiz text: source, target as last approved, answer letters and any feedback. It does NOT save raw files, comments/evidence, model results or unapproved edits. A stored snapshot is immutable and opening treats its saved target as the current translation; a new save creates a new snapshot. Deletion is permanent and does not change files on your computer. **Run check** still requires a separately approved, configured model adapter.

## Deployment

`node render.cjs` builds the offline or opted-in variant into `publish/`; Netlify uses the included configuration. Keep public registration and anonymous access disabled in the dedicated Supabase project. The only public sample data is the seven-example set, whose publication must be approved. Before enabling real participant access, verify signed-in owner and second-owner isolation on the deployed app. Mock tests alone do not prove authentication or production persistence.

## Netlify live-check candidate (off by default)

This candidate is a separate Preview branch; don't replace production before reviewer approval. Follow the [Netlify Functions .mjs documentation](https://docs.netlify.com/build/functions/get-started/) and [function runtime environment guidance](https://docs.netlify.com/build/functions/environment-variables/). No packages or client SDK required. Run offline tests with `node --test tests/live.test.mjs`, `node render.cjs && node tests/editor.cjs`. The no-config browser build uses `connect-src 'none'`. The optional invited workspace retains owner-only sessions, and the guest can still use offline import/export without login or network.

Before configuring a preview, review the SQL in `supabase/003_live_check_budget.sql`. Apply only to the dedicated QA project `htpcjdwaqzeegftujqdm` and only with explicit approval. It adds a fail-closed atomic claim gate, fixed 12 manual checks per invited allowlisted user per UTC day and four seconds between claims. The endpoint consumes a claim before a provider call, including a failed call. A claim allows bounded HTTP retries/fallback inside that single check, not a batch. Do not run `004_verify_live_budget_local.sql` against a shared DB. No SQL changes are made by the application bundle or the build script. If the approved migration is missing, providers are never called.

| Deploy context | Variable | Purpose |
|---|---|---|
| Builds and Functions, Preview only | `QA_SUPABASE_PUBLISHABLE_KEY` | Dedicated project key, starts `sb_publishable_`. Not a service-role key. Only this intentionally public key is embedded in the frontend. |
| Builds, Preview only | `QA_DASHBOARD_LIVE_PREVIEW=true` | Allows same-origin calls to the Netlify function. Without it, the live UI stops without requests. |
| Functions only, Preview only | `QA_LIVE_ENABLED=true`, `QA_LIVE_ALLOWED_USER_IDS` | Server kill switch and comma-separated pre-approved dedicated QA auth UUIDs. The server checks Supabase's user endpoint and permits nonanonymous authenticated users in this list only. No signup/invite from the app. |
| Functions only, Preview only | `QA_CONFIRMED_FREE_MODELS` | CSV of exact route IDs independently confirmed free for this project/access level. Empty means no free routes. Never assume an API key provides a free entitlement. |
| Functions only, Preview only | `QA_ALLOW_PAID_DEEPSEEK=true` | Leave unset for a free-only preview. Paid DeepSeek requires server permission plus the user's explicit per-check consent, and is never included in Auto. |
| Functions only, Preview only | each `*_API_KEY_1` / `*_API_KEY_2` | `GEMINI_API_KEY`, `GROQ_GPT_OSS_API_KEY`, `GROQ_QWEN_API_KEY`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `DEEPSEEK_API_KEY`, with suffix `_1` / `_2`. Provider keys never belong in a local .env, browser config, repository, logs or build scope. |

Sign in with the dedicated invited QA app account, not any dashboard/admin password. Use **Live check** beside the existing Workspace; choose Auto or a fixed model and press **Run Live Check** on the currently selected question. It sends that question’s EN/RU text, choices, correct-answer marker and feedback only. Do not use data you aren't authorized to share with the selected providers. It does not send raw Excel, the answer-key file, an entire quiz, data to Supabase as part of the model request, or edit a translation. Supabase receives only JWT identity verification and the rate claim in this flow. Nothing goes to a model until explicit Run. The model result is ephemeral and shows requested model, used API route and any fallback; a provider's internal model build is not independently verified.

Manual mode never changes models. Auto only uses independently confirmed free routes; different Groq models are not tried into the same origin's 429 limit. Legitimately alternate credentials only on a known invalid/revoked key-specific 401, never for rate limits, account sharing, free quotas, 403 or billing. Retry-After is honored; long windows skip retrying that route rather than sending early. The function uses fixed provider hosts, passes no client-supplied headers or prompts, follows no redirects, caps body/response size and returns sanitized outcome/timing telemetry only. No raw provider bodies, workbook content or secrets are logged. The paid direct route `deepseek-flash` corresponds to [DeepSeek V4.1 Flash 1214](https://api-docs.deepseek.com/updates/) and is never part of free routes.

Before opening to an invited reviewer, exercise unauthenticated denial, a single approved test question and a manually selected provider in Deploy Preview using the actual invited account. Do not test paid models without paid approval. Migration, real account authorization, provider access, UI render and preview deploy are not verified by mocks.

### Optional language direction

The current editor remains English → Russian and omits optional `source_language` and `target_language`. Custom hosted callers may pass allowlisted BCP 47 tags (for example `fr-CA` and `es-MX`). Tags are looked up in a fixed map before interpolation into the checker; free-text language instructions, unknown tags and locale extensions are rejected. This only changes the live question payload, not the current English/Russian import layout.

The **12 checks per UTC day** cap is for per-user interactive live use only. It does not complete or replace the separately controlled 18-question × model benchmark. No benchmark coverage or timing is inferred from interactive checks; the controlled benchmark requires owner approval, verified provider access and its frozen cohort.
