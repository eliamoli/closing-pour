# Verification — 20 September 2026

## Passed locally

* Production build: Next.js 16.3.5; TypeScript compilation passed.
* 24 automated tests passed (Node test runner), including Validation Lab additions.
* Actual PostgreSQL migration executed in PGlite. Tenant reads/writes, owner/staff distinctions, revoked membership, composite foreign keys, immutable measurements/audit, duplicate saves and conflicting retries checked.
* Validation Lab migration 0002 executed in PGlite. Owner-only reads (including audit JSON), manager/staff/other-organization denial, cross-organization foreign keys, immutable ground truth/reviews, timing validation and absence of operational measurements verified.
* Validation metrics tested: exact SKU versus wrong size, top-3 deduplication, gram/kg/mass-oz tolerance, failure denominators, interpolated percentiles, missing timing exclusion, reviewer disagreements, unique-photo coverage, disabled auto-save and empty-report honesty. Near-black and low-detail preflight uses generated test images only.
* Vision-contract validation: unknown IDs, 750 mL/1 L conflict, invalid weights/confidences, uncertain reads, unit conversion, provider refusal/malformed output/timeout/rate-limit fixtures.
* Image-validation tests: invalid content, MIME spoofing, unsupported types, oversized/tiny images, preserved source bytes.
* Dependency audit: `pnpm audit --prod` reports no known vulnerabilities after upgrading Sharp to 0.35.4. This is an advisory check, not a security guarantee.
* Browser inspection: setup/empty states, count/catalog/history navigation, phone-sized viewport (390 × 844 requested) and desktop (1440 × 1000). Phone document width matched scroll width: no horizontal overflow. No browser warning/error logs observed during these checks.
* Validation Lab unauthenticated access screen checked at phone size: 390 px document and scroll width, no observed browser errors. Authenticated capture/review/dashboard browser execution is not verified without pilot credentials.

## Not established

* Live photo → provider → database → signed original-photo retrieval. No Supabase or OpenAI credentials were supplied.
* Hardware camera permission/capture behavior on actual iPhone/Android devices.
* Recognition accuracy, dark/glare/blur resilience or 3–5 second cycle time. No real bottle-and-scale images were supplied.
* Hosted Supabase JWT/Storage isolation. PostgreSQL rules were exercised locally; hosted integration remains required.
* Production deployment, recovery/backup, retention, account invitation and operations readiness.

**P0 experimental gate remains open. Do not advance to P1 based on these automated results alone.** See `evaluation/PROTOCOL.md` for the real-world test and `README.md` for setup.
