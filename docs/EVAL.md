# Assessment QA: evaluation

**What is checked:** after Smartcat translates a quiz (EN→RU), does each test item still work as a test?
- Is the keyed answer still correct?
- Did another option become correct too?
- Does the translation give the answer away?
- Is the original itself wrong?

Built-in translation QA does not look at question + options + key as one unit.
On Test A it raised **368 warnings and found none of the test problems below**.

## Data

| | Test A: real quiz | Test B: larger set |
|---|---|---|
| Questions | 116 real exam questions (OSHA, cybersecurity) | 200 questions written with AI (GDPR, safety, fire, infosec) |
| Translation | Smartcat AI, no edits | Smartcat AI, no edits |
| Labels | 7 translation flaws, 2 source errors, 101 clean | 11 translation flaws, 178 clean, 11 ambiguous (not scored) |
| Status | final (one annotator + owner review) | **preliminary**: one annotator, review pending |

All labels were made before any model saw the data. Test B was **not used** to design the rule below, so it is the held-out check.

## Results

Recall = translation flaws caught. False alarms = clean questions flagged.

| System | Test A recall | Test A false alarms | Test B recall | Test B false alarms | Latency / question | Cost / 1000 questions |
|---|---|---|---|---|---|---|
| Rule only (no AI) | 6/7 | 1% | 6/11 | 12% | ~0 ms | $0 |
| GPT OSS 120B | 4/7 | 2% | 4/11 | 1%* | 1.2 s | $0.68 |
| GPT OSS 120B + rule | 6/7 | 3% | 6/11 | 12% | 1.2 s | $0.68 |
| Claude Haiku 5.5 | 3/7 | 4% | 7/11 | 11% | 3.2 s | $0.46 |
| **Claude Haiku 5.5 + rule** (demo) | **7/7** | 5% | **8/11** | 20% | 3.2 s | $0.46 |
| Qwen 3.8 27B + rule | 7/7 | 2% | 6/11 | 13% | 0.6 s | $1.06 |
| GLM 5.3 | 5/7 | 1% | — | — | 20 s** | $15.76 |
| DeepSeek V4.1 Flash | 2/7 | 0% | — | — | 0.8 s | $0.39 |

**Source errors in Test A:**
- q06 (a wrong key about hepatitis A): only Claude Haiku and Kimi found it.
- q20 ("Neither A and B"): only GPT OSS found it.

\* On Test B, GPT OSS and Qwen saw clean questions in batches, Haiku saw them one by one. The batch false-alarm rate may be lower for that reason; do not compare it directly.
\** Free routes (GLM, Kimi, Gemini) measure the free queue, not the model. Gemini and Kimi runs were incomplete because of provider overload.

Prices are list prices per token, even where the run itself was free. The whole eval cost **$0.17** in paid API calls.

## What the numbers say

1. **No single model is enough.** Every model misses something different: GLM misses q06, Haiku misses q01, GPT OSS misses both.
2. **Rules beat models on the most common failure.** In the most common failure, the translation adds a gloss or a term to the question that only the correct option shares, e.g. "(OSHA)" or "(исправление)". A word-match rule catches this for $0, in ~0 ms, the same way every run.
3. **The rule overfits.** It caught 6/7 on the data it was designed on, but only 6/11 with 12% false alarms on held-out data. So in the product it is a yellow **hint**, not a verdict. The editor decides.
4. **Models are not deterministic.** Two full runs of the same 20-question quiz with Haiku flagged slightly different items, e.g. q20 once out of two. Demo claims are about candidates for review, not guarantees.

## Cost and latency trade-off

| Option | Pros | Cons |
|---|---|---|
| GLM 5.3 | best model-only recall | ~20× the cost of GPT OSS, 20 s per question on the free route |
| GPT OSS 120B | fastest and cheapest, fewest false alarms | misses q01 and q06 |
| **Chosen: Claude Haiku 5.5 + the free rule** | best recall on both tests; finds source errors; one full quiz costs about **one cent** | noisier: false alarms take one glance each from the editor, a miss costs a broken exam |

The noise is acceptable because a false alarm costs one glance and a miss costs a broken exam.
Speed comes from running all questions in parallel, not from a smaller model: **20 questions in about 15 s for about $0.01**.
The slowest single response sets the time.

## Next

1. Second annotator for Test B.
2. Recall on "two correct answers" (OSHA q16, missed by most models).
3. Track false alarms per editor decision, to tune rule thresholds on real feedback.
