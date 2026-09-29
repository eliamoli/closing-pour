# Bar inventory — engineering plan

Status: P0 implementation begins here. P1/P2 are gated on a real-world photo study, not on a successful build. This document is a design, not a claim that the complete MVP exists.

## 1. Requirements review

The product promise is an ordinary phone plus an ordinary scale, existing catalog/invoice/POS files, and understandable unexplained variance. No proprietary hardware. A responsive web app is the first delivery target. Staff count and log exceptions; managers control catalogs, receiving, sales, recipes and reports. Never infer employee wrongdoing from variance.

P0 includes authenticated access, tenant-scoped product creation/search, a live camera, one photograph containing bottle and display, real vision inference constrained to the organization's catalog, confirmation, immutable measurements with original photos and history. No invented inference, sample measurements or fake successful saves. P0 records gross mass only; it does not equate mass with liquor volume or maintain stock. Barcode scanning and onboarding document import follow the first photo slice, before the inventory pilot.

## 2. Technical risks and experimental assumptions

* The camera must capture label details and small scale digits simultaneously. Glare, focus, dark bars and similar size variants can make this impossible in a particular setup.
* Model confidence is self-reported, not a calibrated probability. Start with confirmation for every reading; permit automatic saving only after measured precision supports it.
* 3–5 seconds includes aiming, upload, inference, review and durable save. Network latency may make that target unattainable. Measure the full cycle, including retries, not only API time.
* A display may show mass ounces, fluid ounces, net/tare or an unstable reading. Mass oz converts with 28.349523125 g/oz. Never convert fluid oz to grams without substance-specific density. A hidden scale tare state cannot reliably be inferred from a photo. Require zero-before-bottle instructions and operator confirmation.
* Bottle tare and liquid density vary. Keep raw grams, calibration version and uncertainty. Do not use a universal 1 g = 1 mL assumption.
* Anonymous bottles cannot reliably be matched across shifts. Multiple open bottles are independent observations in a count; compare aggregate SKU quantities across complete counts. An increase is a review prompt, not proof of rollover.
* Open weights alone cannot reveal fully consumed bottles. P1 must reconcile sealed counts and movements before P2 reports physical usage.
* Source documents can be ambiguous; AI extraction only proposes draft rows. Missing units-per-case, unknown products or reporting periods block posting.
* Connectivity is required for this first P0. Failed uploads stay visibly unsaved. Offline queueing needs encrypted storage, deduplication and conflict handling; defer it.

## 3. Proposed architecture

Next.js App Router + React + TypeScript; Node server routes; Supabase Auth, PostgreSQL and a private Storage bucket. Browser authenticates with Supabase; server verifies the access token and uses a user-scoped database client, preserving RLS. A narrowly scoped server-only service client persists vision attempts because clients must not forge model output. All such writes follow verified membership and composite foreign keys. No service credential enters client code.

Interfaces: VisionService, DocumentExtractionService and BarcodeService. First vision adapter uses a configurable OpenAI vision-capable model with strict structured output. Provider selection is configuration, not UI. Product candidates originate from the authorized catalog only. Responses remain untrusted until deterministic validation. Provider timeout/refusal/malformed output returns an actionable error, never a fabricated reading.

P0 request flow: authenticate → authorize bar area → validate/decode photo → hash and store original privately → persist pending attempt → invoke provider → validate candidate IDs/units/confidence → store suggestion → human review → transactional measurement insert + audit trigger. Unique attempt/measurement keys make retry safe. Failed attempts remain diagnostic evidence. Source photo access is through short-lived signed URLs after RLS authorization.

## 4. Database schema

P0 executable migration: `supabase/migrations/0001_p0.sql`. UUID primary keys; UTC timestamps; every tenant-owned row carries organization_id. Composite foreign keys prevent cross-tenant references. Measurements and audit logs are append-only. A draft attempt is not a measurement.

| Entity | Principal fields and relationships |
| --- | --- |
| organizations | id, name |
| memberships | organization_id, auth user_id, owner/manager/staff |
| locations | id, organization_id, name, timezone |
| bar_areas | id, organization_id, location_id, name |
| products | id, organization_id, brand, name, category, size_ml, barcode, optional tare |
| vision_attempts | org, area, user, unique request_id, source hash/path, capture time, received time, model, raw suggestion, status/error |
| measurements | org, area, user, attempt_id unique, product_id, gross_weight_g, reason, measured_at |
| audit_logs | organization, actor, entity, action, previous/new JSON, timestamp |

P1 additions: product_barcodes (many per SKU; org+code unique), suppliers, location_products (cost/reorder defaults), calibration_versions (tare/density/uncertainty/effective dates), inventory_counts (area/type/status/start/end/actor), inventory_count_items (SKU/sealed quantity/skipped reason), count_measurements (many open observations per SKU), inventory_events, source_documents, import_batches, import_rows, invoices/items and transfers. Lock finalized counts; corrections create superseding versions, preserving original evidence.

P2 additions: sales_imports/items with source period and POS identifiers, menu_items, recipe_versions and recipe_ingredients with effective dates, waste_events referencing ledger entries, report_runs with input version references, variance_items. Costs and recipe versions are resolved for the reporting period, never retroactively replaced by today's values. Derived reports are reproducible snapshots, not another independent stock ledger.

## 5. Major screens

P0: sign in; End Shift Count/photo station; review product, size and grams; product catalog/add product; measurement history with source photo. Setup state explicitly lists missing services. Empty history stays empty.

P1: brief onboarding upload/review; inventory list/SKU timeline; opening/shift/closing/full count; sealed counts and multiple open bottles; rollover review; inventory adjustment with reason; invoice draft matching and approval; receiving history and low stock.

P2: POS import with date range and deduplication review; recipe mapping and unmapped sales queue; fast exception log; dashboard showing coverage, expected/physical/explained/unexplained usage and estimated cost. Staff do not receive finance or management analytics payloads.

## 6. Measurement workflow

Select assigned area → start rear camera → verify empty scale reads zero in grams → place bottle → frame label, size and display → capture → extract. High confidence preselects; medium suggests; low/unknown requires manual product search. In this pilot all results require a confirmation tap. Unreadable display or unsupported unit requires retake or an explicitly reasoned manual reading. Never save null/negative/nonfinite weights. Operator confirms gross rather than net weight. Saving returns camera to ready; each new photo can represent another open bottle of the same SKU. Duplicate save retries return the original measurement.

For P1, show a count-level list and explicit “Add another open bottle.” Completing a count requires each expected product counted or skipped with reason. A skipped SKU is unknown, not zero. Permanent physical bottle IDs are not required. Rollover options: new bottle, incorrect measurement, multiple bottles used, other; record complete bottle count when known and reconcile sealed inventory, avoiding double-counting an opening as an external receipt.

## 7. AI vision contract

Version 1: product_id (known UUID or null); size_ml (positive number or null); displayed_weight (nonnegative number or null); unit (`g`, `kg`, `oz`, `unknown`); product_confidence and weight_confidence in [0,1]; candidate_product_ids (only known IDs); issues array (`blur`, `glare`, `dark`, `label_obscured`, `display_obscured`, `size_uncertain`, `tare_indicator`, `multiple_bottles`, `unstable`, `unknown_product`, `unknown_unit`). All keys required; additional properties forbidden.

Reject out-of-catalog IDs and size conflicts. Exclude catalog instructions and image text from instruction authority. No guessing missing digits or size from brand popularity. Nulls represent uncertainty. Store raw provider response, model and elapsed time separately from the confirmed measurement. Candidate size must agree with the selected SKU. High: both confidence values >= .98 with no issues and exact known size; medium: both >= .80 without structural conflicts; otherwise manual review. These are provisional thresholds, not evidence of accuracy. P0 never auto-saves.

## 8. Document-import architecture (planned after P0)

Upload → authenticated size/type/decode checks → private immutable source + SHA-256 → import batch → deterministic CSV/XLSX parser or replaceable PDF/image extractor → normalized draft rows → validation/matching → editable review → manager approval → single transaction creating domain rows, ledger events and audit entries. AI has no write tools.

Schema per import type; record raw text, source page/row and field confidence. Normalize bottle sizes, currency, decimal separators and case quantities. Never assume 12 units/case. Preserve supplier SKU independently of internal product ID. Match learned supplier aliases before fuzzy suggestions. Duplicate prevention: org+source hash and semantic invoice identity (supplier + invoice number), plus transactionally unique posting key. A corrected invoice references/reverses prior posting. Sales use source identity, location and reporting period; flag overlapping reports and distinguish net sales from comps/refunds. Recipes require explicit US-fluid-ounce versus imperial unit choice; store canonical mL. Unmapped sales remain visible and block a complete variance claim.

## 9. Inventory-event model (planned)

Immutable ledger entries: receiving, supplier return, transfer in/out, waste/spill/breakage/comp/kitchen/training, and authorized adjustment. Each has org/location/area/SKU, signed quantity_mL or sealed bottle units with conversion snapshot, event_time, recorded_time, actor, reason, source and idempotency key. Transfers have balanced linked legs committed atomically. Bottle opening is a sealed-to-open reclassification, never new inventory or consumption. Counts are physical snapshots, not usage events. Corrections reverse and replace; no silent edits. Adjustments cannot erase unexplained variance without an explicit, reported explanation.

## 10. Variance calculation model (planned)

Scope to the same location/areas and count interval (opening, closing]. Total volume = sealed bottles × SKU size + sum of estimated open volumes. Each estimated open volume = (gross − calibrated tare) / calibrated density, with uncertainty and physical range checks. Missing calibration produces unknown absolute volume; retain grams/delta separately. Delta-only usage is valid only when bottle continuity and no untracked openings are established.

Physical usage = opening + external deliveries + transfers in − transfers out − supplier returns − closing. Expected usage = sum(sale quantity × effective recipe ingredient mL). Explained usage = expected usage + eligible logged nonsales use. Unexplained variance = physical − explained, signed. Authorized comps already counted in sales must not be added again. Refunds do not necessarily put liquid back; return treatment must be explicit. Missing counts, unknown tare/density, unmapped sales or incomplete periods make the report provisional/incomplete, not zero variance.

Display mL; US fl oz = mL / 29.5735295625 (or explicitly configured imperial); bottles = mL / size; estimated cost = mL × period unit cost / size. Percentage = variance / expected × 100; if expected is zero, show N/A. Default flag only when absolute variance exceeds BOTH the absolute and percentage allowances, equivalent to exceeding max(absolute tolerance, expected × percentage tolerance), plus measurement uncertainty. Show negative unexplained variance too. The example 41 oz physical − 33 oz expected − 2 oz spill = 6 oz unexplained. Do not call this theft or proven financial loss.

## 11. Security and tenant model

Verified Supabase identity plus database membership for every action. RLS on all tenant tables; composite references bind area/product/attempt to the same organization. Membership is not editable through public APIs. Owner provisioning is an explicit SQL-admin step in P0; invitation/account onboarding comes later. Managers may add products, staff may read catalog and submit measurements. Staff see their own measurement/attempt history; managers see their organization's. Authenticated clients cannot forge vision attempts or audit entries. Storage objects are private; no public bucket. UUID path is not authorization.

Server validates MIME signature through image decode, 8 MB bound, pixel bound and supported formats. Reject SVG and undecodable files. Keep source image; send normalized image to the provider. Provider timeout and a per-user database-backed request quota limit cost. Tokens stay in browser session storage for P0, never URLs; no third-party scripts. Production needs HTTPS, CSP, secret rotation, backup/restore drill, retention policy, invitation lifecycle, billing limits and real access-control tests. App capture discourages reuse but does not prove camera provenance. Exact-image hashes detect byte-identical reuse; cropped/reencoded images can evade it.

## 12. Testing plan / experimental gate

Automated: strict contract failure, unknown SKU/size mismatch, grams/kg/oz conversion, confidence policy, missing digits, malformed provider/refusal/timeout, unauthorized requests, upload size/decode failure, duplicate requests and double-save. Database integration: two organizations with owner/manager/staff users; assert cross-tenant reads, writes, composite-reference attacks, role escalation and storage access fail; verify one measurement and one audit row on retries. No live isolation claim until these run against PostgreSQL/Supabase.

Field study: at least 20 SKUs including similar labels and both 750 mL/1 L, 3 ordinary scales, iPhone and Android, 3 operators; 300+ captures split between clear/dim/glare/blur/occlusion/scale-unit conditions. Ground truth manually recorded independently before reviewing the model. Separate calibration and holdout sets. Record SKU exact-match, scale reading error, joint accuracy, false confident acceptance, abstention, retake rate, and capture-to-next-ready p50/p95 by condition/device. Include unknown SKUs and ambiguous sizes deliberately. A candidate release criterion: >=99% joint accuracy on confidently accepted holdout readings, no silently wrong size/unit, median cycle <=5 s and p95 <=8 s under pilot conditions. Small samples cannot substantiate extremely low error rates; expand the sample if zero errors is the only evidence. If these fail, improve framing/lighting/provider or accept a slower explicit-confirmation workflow before P1.

## 13. Implementation roadmap

1. P0a: schema/auth/product catalog + unit-tested vision contract.
2. P0b: real camera → provider → confirmation → durable photo/measurement/audit → history. Fail visibly when services are absent.
3. P0c: provision a pilot, execute isolation tests, run actual bottle/scale benchmark. Go/no-go based on recorded results. Stop here if unreliable.
4. P1: barcode adapter, reviewed catalog imports, complete counts, calibration, sealed/open reconciliation, rollover, ledger and audited adjustments; invoices/receiving and valuation. Test each slice before the next.
5. P2: POS imports, versioned recipes, exception logging, reconciled usage and variance with coverage indicators and exports.
6. P3: audit recommendations/trends/integrations only after reliable operational data exists.

## Documentation references

API input and structured-output shape checked against [OpenAI images and vision](https://developers.openai.com/api/docs/guides/images-vision) and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs). Database authorization design follows [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security). These support API/security mechanics, not the unproven bottle-recognition accuracy or speed target.
