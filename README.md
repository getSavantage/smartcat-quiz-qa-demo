# Assessment QA Editor

Independent Smartcat-inspired prototype. Not a Smartcat product or integration.

Open `site/index.html` in a current desktop browser. The sample mode has seven actual QA examples; publish those excerpts only if you have the rights and approval to do so. In **Open files**, select an English XLSX, its Russian Smartcat XLSX export, and an answer-key JSON. The bundled example files are synthetic.

## Supported import

- One simple XLSX worksheet per file; 1–100 questions; maximum 4 MiB per input. English headers must be `id, question, option_a, option_b, option_c, option_d`, optionally `feedback` at the end. Target captions can be translated, but column and row order must match. Text cells only. For questions with two options, leave C and D blank.
- IDs are 1–32 ASCII letters/digits with optional dot, underscore or hyphen; start with a letter/digit. IDs are case-sensitive and must be unique. The two sheets must contain the same ordered IDs. Answer-key order may differ; its ID set must be identical.
- Key shape: `{"questions":[{"id":"q01","correct_option":"b"}]}`. Only ID and answer letter are used; other metadata is ignored.
- Unsupported: XLS, XLSM, macros, encrypted or ZIP64 archives, external/hyperlink relationships, formulas, multiple sheets, merged cells, validations, images and other non-flat workbook features. The browser must support ZIP raw deflate via DecompressionStream. Output is JSON, not a patched/reimportable XLSX.
- The page uses browser memory only and no remote services. The original files remain untouched. Only explicitly accepted target fields go into the edit list, and the full output retains other fields and the key. Save the JSON before refreshing or opening a different dataset.

## Deployment

Import an authorized GitHub repository in Netlify. No build command or environment variables; `site` is the publish directory. Private GitHub does not make the Netlify URL private. **Run check** is disabled for uploads: no provider is configured and no autosave, auth or Supabase calls are made. Supabase schema is a separate handoff. Connect a future private session-saving action only with authenticated access, consent and server authorization; never send raw files or add a browser service-role key. The static site does not need Supabase to open local files. Inter and Roboto are bundled locally with SIL OFL notices embedded.
