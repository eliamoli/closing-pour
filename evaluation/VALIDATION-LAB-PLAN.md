# Real-world measurement validation plan

Status: tooling implemented; no field captures collected or accuracy established.

## Access and setup

Apply `supabase/migrations/0002_validation_lab.sql` after 0001 in the pilot Supabase project. It creates separate `validation_sessions`, `validation_trials` and a private `validation-photos` bucket. Only the existing **owner** role has lab access; this is the app's admin-equivalent role. Managers/staff cannot read lab records. No operational measurements or inventory events are created.

Configure the existing Supabase and vision environment variables. Sign in as an owner, open **Validation Lab**, create a session and freeze a representative candidate set. Include all confusing variants, not just the expected bottle. Maximum 80 candidates per session keeps prompts bounded. For a larger catalog, choose an actual bar-area/shelf set before any ground truth is entered; record that scope in the session name. Do not narrow per photo using the expected answer. This scope is an experimental condition, not a claim about whole-catalog performance. Future narrowing could use separately evaluated label/barcode retrieval, but never ground-truth-assisted filtering.

Session settings: ±2 g tolerance by default; high-confidence threshold .98; medium .80; full-workflow median target 5 seconds; optional nearly-black-photo rejection. Settings and candidate snapshots are immutable. Create a new named session to compare changed thresholds, candidates, prompts or models. Do not pool materially different model runs when interpreting accuracy.

## 20 products × 5 captures = minimum 100 fresh photos

Use actual stocked products. These are selection slots, **not fabricated catalog items or results**:

| Slots | Category | Required selection |
|---|---|---|
| 01–04 | Vodka | One brand in 750 mL and 1 L; two similar variants |
| 05–07 | Gin | Three actual SKUs, including two same-brand variants |
| 08–10 | Rum | Clear, dark-glass and/or opaque packaging; similar labels where available |
| 11–13 | Tequila | Similar blanco/reposado variants plus a different shape |
| 14–16 | Whiskey | One 750 mL/1 L pair and another same-brand product if available |
| 17–18 | Liqueur | At least one opaque or visually distinctive bottle |
| 19–20 | Wine | Similar label variants; dark glass and clear glass where possible |

Replace unavailable examples with real SKUs while retaining deliberate similarity, size pairs, category diversity and all three glass types. Record bottle shape separately: round, square, tall/narrow, short/wide or other.

Each SKU gets five independent fresh captures. Change bottle position and take a new photo; repeating an identical file is flagged and cannot count toward minimum photo coverage.

| Repeat | Conditions | Device/orientation | Units and scales |
|---|---|---|---|
| 1 | Bright room, fully visible label/scale | iPhone portrait | Scale A, grams |
| 2 | Normal bar lighting | Android portrait | Scale B, grams |
| 3 | Normal bar lighting, same-brand/size variants deliberately adjacent in the catalog | Alternate phone, landscape | Rotate scale C; use kg for 10 SKUs and mass oz for 10 |
| 4 | Rotate direct glare, backlighting, very dark bar or partially obscured label | Rotate phone/tablet if available | Rotate A/B/C |
| 5 | Rotate angled scale, slight blur, bottle covering part of display | Alternate orientation | Rotate A/B/C and supported mass units |

Three operators should each perform a share of normal and stress captures. The signed-in tester is recorded automatically. Operators need authorized owner accounts for this controlled lab; this does not grant production staff extra privileges. Log scale model and lighting notes. Select every applicable condition before capture. Use at least three ordinary scale models where available, and note any deviation in the final report.

## Per-capture procedure

1. Open camera and verify the empty scale reads zero. Place the bottle and independently record product, size, actual displayed number and **mass** unit. Enter these as ground truth. Expected answers are not sent to AI.
2. Select conditions, bottle shape/glass, scale model, whether the scale's digits are visible, and optional notes.
3. Lock ground truth and start the trial. Reposition/aim for the capture. Setup/ground-truth entry is outside the measured cycle; positioning begins at Start trial.
4. Capture once. The app stores the original in the private validation bucket. Quality rejection, unreadability and provider failure remain in the dataset.
5. Mark product correct/incorrect, weight correct/incorrect, and whether correction was needed. Add structured failure reasons and explanatory notes. Do not change ground truth after seeing AI output. A ground-truth mistake must be annotated and a new trial collected; the original remains visible.
6. Save review and prepare for the next bottle. Failed final-timing writes require explicit retry; otherwise their sample is missing, not zero. Review the pending list for interrupted requests.

Photographs with visible fluid-oz mode are not mass-oz readings. For additional negative controls, use a separate session, record a trusted reference mass in grams and note the fluid-oz display; the model should abstain on the unsupported unit. Do not mix these deliberate negative controls into the normal-conditions acceptance cohort.

## Metric definitions and interpretation

* **Exact SKU:** selected ID AND independently extracted size agree with locked ground truth. Same brand/wrong size is a separate count. Failures and abstentions are incorrect, not removed.
* **Top-3:** the top-1 ID followed by distinct ranked alternatives, truncated to three. This measures candidate coverage, not successful automatic identification.
* **Weight-read success:** a finite mass reading among completed captures marked display-visible before inference. Provider failures count as missed reads.
* **Weight accuracy:** absolute error ≤ session tolerance among readable mass outputs. Unsupported unit/null output is unreadable, not 0 g.
* **Weight error:** |AI grams − true grams|, percentage relative to positive true grams. Display per trial; report median absolute error.
* **Correction rate:** explicit tester correction-required flags divided by reviewed trials. Show review coverage; missing reviews cannot imply no correction.
* **Failure rate:** failed processing, incorrect SKU, out-of-tolerance/unreadable weight, tester incorrect judgment, or recorded network failure among completed trials. Low confidence alone is a friction signal, not proof of a wrong reading.
* **Latency:** sample count, median and interpolated p95 for each stage. Pending trials and missing client timings remain visible. Server elapsed is measured up to final persistence, so the final database write is included in browser response time but not server-total. Browser upload-completion duration is approximate and does not isolate one-way network latency. The full lab workflow includes reviewer annotations and is therefore not identical to a future single-tap production workflow.
* **Conditions:** normal cohort includes bright/normal lighting plus variant tags, excluding stress conditions. Lighting group counts can overlap because a photo may have multiple conditions.

The simple image preflight computes luminance and a low-resolution edge/detail measure. Only nearly black images are optionally blocked. Blur/low-detail is advisory: a plain background or bottle can look low-detail without being blurred. Scale visibility cannot be reliably inferred by this cheap check; it remains tester-labelled and AI-reported. Keep blocked images to evaluate false rejections.

## Exit review

Initial targets: ≥95% exact SKU under normal operating conditions; ≥98% weight-read success on visible displays; ≥98% within tolerance on readable outputs. Use the full timing distribution and manual correction rate to assess whether repeated closing counts are acceptable. The configured median target defaults to 5 seconds; it is an experimental target, not a pass claim.

Minimum collection is 20 SKUs with at least five unique photos each and 100 unique photos overall. It is only a minimum: 100 photos cannot establish a rare error rate with high confidence. Reserve held-out captures before changing prompts/thresholds, repeat failed condition groups and expand collection when needed. Do not remove difficult photographs to raise headline metrics.

Download the session report. Inspect worst-performing products and breakdowns by category, shape, glass, condition, scale and orientation. Investigate:

| Evidence | Hypothesis to test next |
|---|---|
| Obscured digits, blur, angle errors | Framing instructions, scale placement, camera focus |
| Glare/darkness-specific errors | Lighting and display exposure |
| Same-brand size mistakes | Label/size visibility, candidate set, prompt |
| Clear source but wrong digits | Prompt/provider/model comparison on held-out data |
| Upload delays | Network/image payload; measure before optimizing |
| AI delays | Model/provider latency; compare accuracy trade-offs |
| Long review time | UI friction; test a faster explicit-confirmation interaction |

These are investigative hypotheses, not causal conclusions. Review high-confidence mistakes separately before any proposal to auto-save. **Auto-save stays disabled; inventory reconciliation stays out of scope until the owner reviews the actual data.**
