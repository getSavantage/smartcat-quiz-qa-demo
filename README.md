# Assessment QA for translated quizzes

A working prototype that checks whether a quiz still works **as a test** after machine translation (EN→RU via Smartcat). It is an independent prototype, not a Smartcat product or integration.

## The problem

Smartcat translates e-learning and compliance courses at scale. Smartcat's own SCORM Studio documentation says it *cannot check course logic*, for example whether a translated question still matches its answers.

A fluent translation can still break an exam:
- **Giveaways.** The translator adds a helpful gloss to the question, e.g. "(OSHA)" or "(исправление)", and only the correct option repeats it. Test takers can pass by matching words.
- **Two correct answers.** Two options become synonyms in the translation.
- **Broken originals.** The source question itself is wrong, and the translation faithfully copies the mistake.

On a real 116-question quiz translated by Smartcat AI, the built-in QA raised **368 warnings and caught none of these**.

## What the prototype does

The workflow takes a few minutes:
1. Upload the original XLSX, the Smartcat RU export and the answer key.
2. A **deterministic rule runs instantly**, in the browser, with no AI. It highlights words that the translated question shares only with the correct option, when the original has no such match.
3. **Check all questions.** Every question goes to an LLM in parallel. A 20-question quiz takes about 15 s and about $0.01 with Claude Haiku 5.5. The LLM checks meaning: is the key still right, did a second option become right, is the original wrong.
4. The editor sees only the flagged questions, with an explanation and a suggested minimal fix. They accept or reject each one. **Nothing is changed without a human decision.** The export is JSON with the approved edits.

## Evaluation

Two test sets, labeled before any model saw them. There are seven models, a rule, and combinations of the two. Recall, false alarms, latency and cost per 1000 questions are in **[docs/EVAL.md](docs/EVAL.md)**.

Short version:
- Haiku + rule catches 7/7 translation flaws on the real quiz, with 5% false alarms, at about $0.46 per 1000 questions.
- On the held-out set, the rule generalizes only partly. That is why it is a hint, not a verdict.

## Run it locally

Requires Node 22 and no packages.

```bash
node demo-server.mjs          # http://localhost:8787
```

The demo server reads provider keys from `~/smartcat-quiz-qa/.env`, or from `DEMO_ENV_FILE`. Keys stay on your machine. It serves the real dashboard and the real live-check handler (`lib/live.mjs`), without accounts.

Sample files to upload: `site/examples/`.

Without the server, `node render.cjs` builds an offline page in `publish/`. It has seven worked examples and import/review/export, and makes no network calls.

## Layout

| Path | What |
|---|---|
| `site/index.template.html` | Editor UI: import, rule, review, export |
| `lib/live.mjs` | Live-check handler: prompt, validation, provider routing |
| `lib/protocol.mjs` | Checker prompt and response schema |
| `demo-server.mjs` | Local server for demos |
| `tests/` | `node --test tests/*.test.mjs` |
| `docs/EVAL.md` | Evaluation |
| `docs/internal/` | Deployment and rollout notes (Netlify, Supabase, provider gating) |
