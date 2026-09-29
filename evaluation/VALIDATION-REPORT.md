# Real-world measurement validation — current report

Status: **NOT YET MEASURED**.

The dedicated Validation Lab has been implemented. No real-world bottle-and-scale photographs have been supplied or collected in this workspace. Supabase authentication/storage and the vision provider remain unconfigured. Automated fixtures do not constitute field evidence.

| Requested result | Current evidence |
|---|---|
| Real-world photos | 0 collected in this workspace |
| 20 products × 5 captures | Not started |
| Exact SKU accuracy | Not measured |
| Top-3 candidate accuracy | Not measured |
| Weight-read success | Not measured |
| Weight accuracy within ±2 g | Not measured |
| Median/p95 response time | Not measured |
| Full 3–5 second workflow | Not established |
| Manual correction burden | Not measured |
| Worst-performing products | No data |
| Decision | Do not advance to reconciliation; do not enable auto-save |

The next action is to configure the pilot, apply migration 0002, create an owner-only validation session and execute `VALIDATION-LAB-PLAN.md`. Each populated session can generate its own measured report from the Lab. That report includes failed captures, sample counts and pending/missing data.

This document is an honest baseline report, not a successful validation result.

Engineering checks: production build and TypeScript compilation pass; all 24 automated tests pass. PostgreSQL tests cover owner-only lab/audit access, immutable truth/review records and no operational measurement writes. These checks validate implementation behavior under test fixtures, not physical recognition accuracy. The unauthenticated phone-sized Lab screen renders without horizontal overflow; the authenticated camera/review flow still needs live pilot verification.
