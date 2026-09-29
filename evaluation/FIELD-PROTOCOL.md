# Field validation only — operating protocol

This protocol supersedes earlier field-plan timing and acceptance guidance. No invoices, POS, recipes, reconciliation, inventory dashboards, reorder or variance work is authorized. Full auto-save remains off. No application code was changed in preparing this protocol.

## Readiness gate

Before collecting scored data: configure Supabase and the vision provider, apply migrations 0001 and 0002, provision an owner in a dedicated pilot organization, populate actual stocked SKUs, and open the pilot over HTTPS on the test phone. Verify one real photo can be captured, recognized, reviewed, saved and retrieved with its source photo. Verify a second organization's account cannot retrieve that photo. Label setup/training captures separately; preserve them, but exclude them from the predeclared field batch.

Required people/equipment: a bar operator, an observer/timekeeper, an ordinary phone or tablet, ordinary scale, and 20 actual SKUs. Prefer two phone types and multiple scales/operators, but record what is actually available. Do not share owner credentials or grant production staff owner access merely to test; use supervised pilot access. No consumption of alcohol is required.

## Freeze the batch before starting

Record batch ID, date, bar area, operator, observer, phone/browser, scale model/resolution, network, model identifier, prompt version, frozen candidate list, ±2 g initial tolerance and confidence thresholds. For scales unable to resolve 2 g, identify this mismatch before collection instead of silently relaxing tolerance afterward.

Select 20 stocked SKUs: 4 vodka, 3 gin, 3 rum, 3 tequila, 3 whiskey, 2 liqueur and 2 wine where available. Include same-brand size pairs (750 mL/1 L), different expressions, visually similar labels, clear/dark/opaque bottles, reflective labels and unusual shapes. Record substitutions. Include confusing variants in the fixed candidate catalog even when they are not that capture's expected answer. Never narrow the catalog using ground truth.

## Capture schedule

Minimum: 20 SKUs × 5 independently completed measurement cycles, at least 100 fresh photos. Retakes are additional attempts, not substitutes for the five scheduled cycles. Prefer 150–200 photos/cycles if feasible; do not stop early because results look good.

| Scheduled cycle per SKU | Condition |
|---|---|
| 1 | Daytime / bright lighting |
| 2 | Normal working-bar lighting |
| 3 | Actual closing-time lighting and normal handheld movement |
| 4 | Rotate low light, glare, reflections, backlighting and reflective-label difficulty |
| 5 | Rotate angled display, bottle partly obscuring display, imperfect framing and label occlusion |

Allocate stress conditions across the 20 SKUs before testing. Record the condition actually observed, not just the planned condition. Every important condition needs repeated examples, not a single illustrative photo. Keep both successes and failures.

Balance phones/scales/operators across conditions; do not make all bright photos iPhone and all dark photos Android. Randomize SKU order within rounds. Prefer a representative run of consecutive bottles during closing, without artificially improving the normal work area. Use mass g, kg and oz where the scales support them; never treat fluid oz as mass oz.

The first 100 scheduled cycles form the frozen baseline. An optional additional 50–100 cycles should expand closing-time coverage and sparse conditions. Keep their batch identity distinct and report baseline and expanded results separately.

## Independent ground truth

The observer verifies exact product, brand, expression, bottle size and the true displayed weight/unit before revealing the AI result. Enter truth in Validation Lab; the model receives only the frozen candidate catalog and photo. Ensure the bottle contents/scale reading do not change between ground-truth recording and capture. A wrong ground-truth entry remains flagged USER_ERROR in the source dataset; any sensitivity analysis excluding it must show both original and adjusted results and explain the exclusion.

## Timing: the primary KPI

Use an observer stopwatch with laps, or a consented recording that shows the task and can be reviewed. Do not rely solely on the current Lab `workflow_ms`: it can end before final timing persistence/refresh finishes, and it includes validation annotations. Never call that an independently verified operational cycle.

Record elapsed timestamps on one clock:

| Marker | Observable event |
|---|---|
| t0 | Operator begins the bottle measurement: reaches for/positions the bottle, with camera ready |
| t1 | Bottle is positioned and scale stable |
| t2 | Shutter pressed |
| t3 | Confirmation result is visible |
| t4 | Correct result is successfully saved AND the camera/next action is enabled for the next bottle |

Positioning = t1−t0. Aiming/capture = t2−t1. Capture-to-result = t3−t2. Confirmation/correction/save = t4−t3. **Total cycle = t4−t0.** Retakes and corrections remain inside the same cycle; do not restart its timer. For a complete failure, record time until abandonment separately; it has no successful-cycle time. Report unsuccessful-cycle counts and time spent, rather than dropping failures from the interpretation.

Copy upload, AI processing and server timings from the Lab separately. These are overlapping diagnostic spans, not numbers to sum into total cycle time. Do not subtract unsynchronized browser/server clocks. Missing timings are unknown, not zero.

Ground-truth setup is performed independently before the timed operational task. Report any validation-only annotation time separately. Do not quietly subtract it from the headline measured cycle. If Lab annotations materially alter the task, run a separately labelled usability/timing block on the existing measurement screen in the dedicated pilot organization, with observer-recorded truth and trial IDs. Those pilot measurements must not be mixed with a real establishment's operational history. Report Lab cycle timing and operational-screen timing separately.

## Retakes and correction tracking

Use a cycle ID such as B1-C001 and an attempt number beginning at 1. Every new photo gets a new Lab trial ID. In notes, record `cycle=B1-C001; attempt=2; previous_trial=<id>` for a retake. Preserve the failed original. A retry that retrieves the same already-uploaded photo is a network retry, not a new photograph.

Retake rate = cycles needing at least one additional photo / all started cycles. Also report extra photo count and attempts per cycle. Manual correction rate = cycles needing a product or weight change / cycles with an observed review decision; give the missing-review count. The Lab's correction-required checkbox alone does not prove an actual edit happened. The observer records product changed, weight changed, neither, or abandoned in the worksheet.

Calculate initial AI joint correctness (exact SKU and acceptable weight on the first attempt) and the percentage of confirmations that changed anything. Break both out for high-, medium- and low-confidence cohorts. No full auto-save can be enabled based on this protocol. Prepare a future fast-mode proposal only if measured high-confidence results support one.

## Failure taxonomy

Multiple causes can apply to one attempt. Assign one primary cause after review and retain all contributing tags. Counts of contributing tags need not sum to the number of failed attempts. USER_ERROR must not become a catch-all for model errors.

| Field-report category | Existing Lab recording / interpretation |
|---|---|
| WRONG_SKU | WRONG_PRODUCT or PRODUCT_NOT_RECOGNIZED; retain distinction in notes |
| WRONG_SIZE | WRONG_SIZE; compare extracted size independently |
| WRONG_BRAND | OTHER plus `WRONG_BRAND` in review notes; compare catalog brand |
| WEIGHT_NOT_READ | WEIGHT_NOT_READ |
| WRONG_WEIGHT | WRONG_WEIGHT |
| LOW_CONFIDENCE | LOW_CONFIDENCE; friction signal, not necessarily incorrect |
| PHOTO_TOO_DARK | BAD_LIGHTING with darkness confirmed in notes |
| GLARE | GLARE |
| BLUR | BLURRED_IMAGE |
| SCALE_OBSCURED | SCALE_NOT_VISIBLE |
| LABEL_OBSCURED | OTHER plus `LABEL_OBSCURED` in notes; preserve model issue |
| NETWORK_FAILURE | NETWORK_FAILURE |
| AI_PROVIDER_FAILURE | PROVIDER_FAILURE |
| USER_ERROR | OTHER plus `USER_ERROR` and an explanation |
| OTHER | OTHER with a specific explanation |

The worksheet uses the requested field taxonomy directly. Do not rename or rewrite stored historical Lab values to force a match.

## Analysis and targets

Show denominators, missing data, first-attempt and eventual-cycle outcomes, and all-conditions plus normal/closing/stress breakdowns. Do not silently substitute a favorable lighting subset for the complete field batch.

| Metric | Definition | Initial target |
|---|---|---|
| Exact SKU | Correct ID and extracted size / all first attempts | ≥95% |
| Brand | Predicted catalog brand correct / all first attempts; unmatched ID is incorrect/unknown | Report |
| Bottle size | Extracted size correct / all first attempts; null is incorrect | ≥98% |
| Top-3 | True SKU in top-1 plus distinct ranked alternatives up to 3 / first attempts | Report |
| Weight-read success | Finite valid mass output / first attempts with display independently marked visible | ≥98% |
| Weight accuracy | Error within tolerance / readable first-attempt outputs | ≥98% |
| Manual correction | Cycles needing an actual edit / cycles with observed review decision | Ideally <10% |
| Retakes | Cycles with >1 photo / all started cycles | Report |
| Complete failure | Cycles abandoned without a valid saved measurement / all started cycles | Report |
| AI entirely correct | Exact SKU AND acceptable weight / all first attempts | Report overall and high-confidence |
| Confirmation changed anything | Cycles with product/weight edits / observed confirmations | Report |
| Total successful cycle time | Observer t4−t0 including retries/corrections | Median ≤5 s |

For total time and every available timing stage, report sample count, **mean, median, p90 and p95**. Use the same interpolated quantile convention across batches: sort times; index=(n−1)q, interpolate neighboring values. Mean=sum/n. Always show failed/untimed cycles alongside successful-time statistics. Agree an operational p95 ceiling with the bar before interpreting results; none is currently established.

Rank worst-performing SKUs and lighting conditions with numerator/denominator, not percentages alone. Review source images and observer notes for repeated aiming, glare workarounds, hesitation, correction difficulty, camera readiness delays and operator fatigue. These findings need actual observations; do not invent usability issues from the design.

## Retest and decision

After the baseline 100 cycles: inspect failure counts, source photos, time breakdowns and operator feedback. Choose only the highest-impact evidenced causes. Label and document each change. Run another matched batch with the same SKU/condition mix and comparable devices/operators, using new photos. Preserve baseline; compare before/after percentages and time distributions with denominators. Do not compare a stress-heavy baseline with an ideal-light retest as if they were equivalent.

The final measured report must recommend exactly one outcome after evidence review:

* **A. CORE WORKFLOW VALIDATED:** representative targets and operator usability supported; recommend considering the inventory-state engine, but do not proceed automatically.
* **B. CORE WORKFLOW USABLE WITH FIXES:** specific limited issues with an evidence-based fix list and matched retest.
* **C. CORE WORKFLOW NOT RELIABLE ENOUGH:** material unresolved recognition, weight, timing or usability failures explained before more product development.

**No field data means no A/B/C determination.** It is a collection blocker, not evidence of product failure. Until the data exists, report “field evaluation pending,” keep auto-save off and do not advance phases.
