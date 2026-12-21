# Quiz check for SCORM Studio

A prototype that checks whether a translated quiz still works as a test after AI translation in Smartcat, and suggests fixes in one click. Independent prototype, not a Smartcat product.

## The problem

The SCORM Studio help page says it cannot check course logic, for example whether a translated question still matches its answers, and suggests clicking through the translated course in preview. On a big course in several languages that is hours of manual work, and things get missed.

A translation can read well and still break the test:
- an option loses its meaning (a term becomes an everyday word)
- the translation gives away the right answer (the question and the key share a word the original doesn't)
- two options start to mean the same thing
- the same term is translated differently in the question, options and feedback
- the original course itself has a mistake, and the translation carries it over

## What it does

1. Upload the original SCORM course (.zip) and the SCORM export translated by Smartcat.
2. The check reads every question together with its options, answer key and feedback, in both languages. Deterministic rules run first, then LLM steps: a finder (Claude Haiku 5.5) and a judge (GPT-5 mini) that decides what is serious, plus Gemini Flash-Lite for cheap checks.
3. The report lists flagged questions, most severe first, with an explanation (EN or RU) and a suggested fix. The editor accepts or dismisses each one. Nothing changes without a human decision.
4. Export gives the translated SCORM package with the accepted fixes applied.

## Test course

`examples/` has the course used in the demo: 121 real Knowledge Review questions from 20 free FEMA Emergency Management Institute courses (https://training.fema.gov/is/), put into one Articulate Rise SCORM course, and its Russian translation made by Smartcat AI.

Sources: IS-10.a, IS-11.a, IS-26, IS-66, IS-75, IS-102.c, IS-111.a, IS-120.c, IS-201, IS-230.e, IS-235.c, IS-240.c, IS-241.c, IS-244.b, IS-284.a, IS-315.a, IS-366.a, IS-706, IS-2200, IS-2900.a (https://emilms.fema.gov/is_0011a/ etc.).

Evals are in progress.

## Run it locally

Node 22, no packages to install.

```bash
node demo-server.mjs        # http://localhost:8787/scorm.html
```

- The FEMA report opens without any keys. Start from a clean project with `/scorm.html?r=new`.
- Checking an uploaded course needs keys in `~/smartcat-quiz-qa/.env` (or `DEMO_ENV_FILE`): `GEMINI_API_KEY_1` for the free stages and `OPENROUTER_PAID_API_KEY_1` for Haiku and the judge. Paid stages are off by default; set `SCORM_PAID_CAP_USD` (for example `0.5`) to allow them. Keys stay on your machine.

## Code map

- `scorm-demo/` SCORM extraction, rules, check pipeline, export, API routes
- `lib/` LLM steps: finder prompt (`card-check.mjs`), judge (`judge.mjs`), report assembly
- `site/scorm.html`, `site/assets/scorm.js` the SCORM Studio UI
- `site/index.html` an earlier version of the prototype for quizzes in Excel
