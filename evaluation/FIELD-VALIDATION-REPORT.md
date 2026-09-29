# Field-validation report — collection pending

## Current evidence

The running local app's status endpoint was checked for this report. Authentication, private storage and vision configuration each report **false**. No field dataset has been supplied in this task. No real photos have been analyzed for this field phase. This does not establish whether field data exists elsewhere.

The protocol and blank worksheet are ready. No product code or additional product features were added in this phase.

| Required result | Current result |
|---|---|
| Total field captures available for analysis | 0 |
| Distinct field-tested SKUs | 0 |
| Exact SKU accuracy | Not measured |
| Brand accuracy | Not measured |
| Bottle-size accuracy | Not measured |
| Top-3 candidate accuracy | Not measured |
| Weight-read success, visible displays | Not measured |
| Weight accuracy within tolerance | Not measured |
| Actual manual correction rate | Not measured |
| Retake rate | Not measured |
| Complete failure rate | Not measured |
| Failure distribution | No observations |
| Mean / median / p90 / p95 total cycle time | Not measured |
| AI entirely correct / confirmation changed anything | Not measured |
| Worst-performing SKUs | No observations |
| Worst-performing lighting conditions | No observations |
| Major usability issues | No field observations |

## Measurement limitations found before collection

The current Lab report does not supply all requested field metrics: separate brand/size accuracy, retake grouping, complete-cycle abandonment, mean/p90 timing and actual correction changes require raw records and the observer worksheet. Its combined failure rate is not synonymous with complete failure after retakes.

The Lab's stored workflow timer may end before final timing-write/refresh work finishes and includes validation annotations. It cannot alone establish the true saved-and-ready bottleneck. The observer protocol measures from beginning the bottle task through a confirmed valid save and readiness for the next bottle, retaining retakes and corrections inside the same cycle. These are known measurement limitations, not measured product performance failures.

## Recommended actions now

1. Confirm pilot service/account setup and the availability of an operator, observer, phone, ordinary scale and 20 real stocked SKUs.
2. Configure the pilot, apply existing migrations and verify one real end-to-end capture and private-photo retrieval.
3. Execute `FIELD-PROTOCOL.md`, recording `FIELD-WORKSHEET.md` alongside Lab records. Minimum 100 scheduled cycles/100 fresh photos; prefer 150–200 if practical.
4. Analyze the frozen first batch before changing anything. Fix only evidenced high-impact causes and run a matched retest.

## Outcome recommendation

**Field evaluation pending — insufficient evidence to choose A, B or C.** Selecting C now would incorrectly present missing data as demonstrated unreliability; selecting A or B would invent success/usability evidence.

After real data is reviewed, this report will recommend A (validated), B (usable with fixes) or C (not reliable enough), with measured supporting results. No automatic progression to the inventory-state engine. Full auto-save remains disabled.
