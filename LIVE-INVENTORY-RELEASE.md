> Latest update: [Session persistence and bulk import fixes](SESSION-IMPORT-FIXES.md), deployed September 22, 2026.

# Closing Pour — Live Inventory Release

Production: https://bar-inventory-xi.vercel.app/
Release date: September 21, 2026
Vercel deployment: dpl_9DUFC2hfQVnYGqaCuTa2tKvVofkK

## Built and deployed

- Live sealed-bottle stock per bar area and SKU, linked to its organization and location.
- Separate open-bottle records with stable short references, current gross mass, tare/liquid mass where available, and calibrated volume estimates where possible.
- Confirmed camera measurements update open-bottle inventory and retain the original measurement and private photograph.
- Explicit baseline, existing-bottle, newly-opened and rollover choices. Increased weight cannot silently decrement sealed stock.
- Rollover can include additional bottles opened and fully consumed. Inventory also has a separate additional-consumption action and an unknown/review flag.
- Finish an open bottle without opening a replacement.
- Physical sealed counts, spill/waste, breakage, sealed-bottle transfers, supplier returns and signed manual adjustments, each requiring a reason.
- Search, category filter, a two-or-fewer-sealed-bottles filter, current stock cards and paginated SKU timelines.
- Optional quarter/half/three-quarter visual fallback creates an unweighed open bottle. It cannot replace an existing measurement. Weighing can replace that bottle's visual estimate.
- Prospective tare/full-liquid-mass calibration. Gross mass is displayed in oz; estimated volume is explicitly US fl oz. Unknown quantities remain unknown.
- Management input through the existing single-product form, a connected editable template, pasted CSV/TSV, CSV uploads, Excel .xlsx, PDF and JPEG/PNG/WebP documents.
- Private original documents, editable extracted lines, SKU suggestions and explicit new-product creation.
- Invoice review includes supplier, invoice number/date, supplier SKU, cases, bottles per case, individual bottles, total quantity, unit cost and line total.
- Confirmed deliveries add stock atomically; 2 cases of 12 become 24 bottles. Cost updates require a separate checkbox.
- Duplicate checks use document hash or supplier + invoice number + date. A duplicate document needs an explicit override reason. A confirmed document itself cannot be confirmed again.
- Staff may measure, finish open bottles, record additional complete bottles consumed, and flag unknown movements. Management-only costs and documents are protected by database policies, not just hidden buttons.

## Database changes and migration

Added public tables:

- `inventory_events`: append-only movements, source links, actor, reason, time, and resulting sealed stock.
- `inventory_balances`: transactional current-state projection with conflict version and count/measurement/delivery/adjustment timestamps.
- `open_bottles`: separate bottle lifecycle and quantity basis (scale, visual or adjustment).
- `product_calibrations`: tare and optional known full liquid mass.
- `product_costs`: management-only per-bottle costs.
- `inventory_documents`: management-only original-file metadata, extraction and confirmation status.
- `supplier_product_matches`: reviewed supplier-SKU mappings.

Added private request receipts for idempotency. Public writes go through `inventory_action`, `save_live_measurement`, and `confirm_inventory_document`; clients cannot directly insert/update the ledger or stock projections. All new public tables have RLS. The `inventory-documents` Storage bucket is private; download links expire after 60 seconds.

Migration sources: `supabase/live-inventory.sql` followed by `supabase/live-documents.sql`. These are one-time SQL deployment scripts, applied through the Supabase SQL editor, with the final finish-action and measurement-basis updates applied afterward. The source scripts now contain the final schema/functions for a fresh application after the existing P0 and inventory-setup scripts. Do not rerun table-creation scripts on this production database. CLI migration history was not populated.

Existing worksheet history is preserved and the superseded quantity-write path is frozen. The migration can carry forward old snapshots as count/visual baselines. Production had no saved worksheet snapshots to migrate. The pre-existing real measurement remains in Measurements; it was not guessed to be a currently open bottle. Start a fresh physical baseline.

## Verification

- 48 automated tests passed, including all existing tests.
- Coverage includes physical counts, separate open bottles, measurement updates and reductions, rollover, additional consumption, finishing bottles, waste/breakage, transfers, returns, adjustments, visual protection, calibration, retry safety, stale-version rejection, ledger immutability and audit records.
- Document tests cover PDF extraction request/response fixtures, failure/incomplete extraction, CSV and XLSX parsing, size limits, case conversion, matching ambiguity/size, products-only import, count import, delivery addition, duplicate rejection/override, atomic rollback and management permissions.
- Production build and TypeScript checks passed.
- Phone-width interface fixture checked, including rollover and waste controls; the temporary fixture route was removed before deployment.
- Production homepage and PWA manifest returned 200. New inventory/document endpoints and measurement writes returned 401 without authentication.
- Production table checks confirmed RLS enabled, no anonymous reads and no direct authenticated inserts on every new table. Anonymous inventory/delivery RPC execution is denied.
- An owner-role stock-count transaction was exercised on the hosted database and rolled back. Verification afterward showed zero test inventory events/balances and the original measurement preserved.
- Browser bundle scan found no references to the server credential variables. The temporary UI fixture is absent from production.

## Configuration and limits

No new API keys or environment variables are required. This uses the existing Supabase and OpenAI production setup.

Field validation is still required: the new authenticated phone workflow and a real supplier invoice have not yet been exercised by the owner after this release. PDF extraction tests use provider-response fixtures; they do not establish accuracy on real supplier PDFs. Review every extracted item against its original before confirming.

- Upload limit: 4 MB per file; PDF, JPEG/PNG/WebP, CSV and Excel `.xlsx`. Legacy `.xls`, HEIC and password-protected files are not supported.
- Up to 500 reviewed lines per import. Large documents may need splitting. Text extraction is bounded to 120,000 characters; Excel has row/column and expanded-size limits.
- Product-match options show up to 50 search results plus the selected product; narrow the search for large catalogs.
- Duplicate SKU lines must be combined manually before confirmation.
- Inventory cards cover the selected bar area. Transfers currently support sealed bottles between areas in the same organization.
- Missing starting sealed stock must be counted before stock is consumed. An invoice may establish zero starting sealed stock only with explicit confirmation.
- Precise liquid volume is not inferred from gross weight or tare alone. Full liquid-mass calibration is also required; results remain estimates and assume the same bottle/closure and liquid.
- Partial recorded waste adjusts gross mass as an estimate and clears calibrated volume until another measurement. It is labeled as an adjusted estimate.
- Calibration applies to future measurements. It does not silently rewrite old readings.
- Open-bottle references are internal only; no stickers or QR codes are needed. Use last weight/time to choose the physical bottle.
- There is no offline write queue, POS integration, sales reconciliation, recipe calculation or expected/unexplained usage.
- All original measurement photos are retained.

## Exact Palios field-test steps

1. Reload the installed app or open the production URL in Safari/Chrome and sign in with your existing account. Select Palios Bar → Main bar.
2. Open **Inventory & catalog**. If products are missing, add one manually, fill the connected template, paste a list or upload a document. Review matches before saving. Choose **Products only** if quantities are not ready.
3. Select one SKU. Choose **Set sealed-bottle physical count**, enter the actual integer count, give a reason such as “Initial physical count,” and confirm.
4. Choose **Weigh open bottles with camera**. Photograph the label, size and scale. For the initial count, select **Another existing open bottle — add to baseline**. Confirm product/weight and save.
5. Weigh another open bottle of that SKU. Select **Another existing open bottle** again to create a separate record rather than replacing the first.
6. Return to Inventory and select the SKU. Verify the sealed count and individual open-bottle weights. Unknown liquid volume is expected until calibration exists.
7. Later, weigh the same bottle again. Choose its short reference using the prior weight/time. Save and verify the new current weight and recorded reduction in the timeline.
8. When a new bottle replaces the old one, the increased weight prompts rollover. Select **Yes — one new bottle opened**, or **More than one full bottle was used** and enter additional bottles completely consumed. Verify the old bottle closes and sealed stock decreases correctly.
9. For a bottle emptied without replacement, use **Finish an open bottle** in Inventory. Sealed stock should stay unchanged.
10. Record additional completely consumed bottles through the separate action if needed. Do not count bottles already included in rollover. If none, do nothing; if unknown, flag for review.
11. Test waste/breakage or an adjustment only when it reflects an actual event. Choose sealed stock or the specific open bottle as appropriate, enter the amount and reason, and confirm. Check its timeline entry.
12. Under **Add inventory & deliveries**, select **Supplier invoice / delivery** and upload a real supplier PDF under 4 MB. Wait for extraction. Open the private original through the generated link if needed.
13. Verify supplier, invoice number/date, every matched SKU, case size and total individual bottles. Correct uncertain matches or explicitly create new products. Select **Receive delivery**, optionally approve unit-cost updates, check the review confirmation and confirm the delivery.
14. Verify sealed stock increases by the reviewed quantities and the timeline includes **Delivery received** with the private source document. Re-upload the same invoice to verify the duplicate warning; do not override for this test.
15. Have a staff member repeat the bottle-measurement workflow using their own staff account. Confirm management costs/documents are unavailable and compare their workflow against yours.

Use genuine counts and deliveries for field testing. Confirmed changes are audited; correct mistakes with a new documented count or adjustment rather than deleting history.
