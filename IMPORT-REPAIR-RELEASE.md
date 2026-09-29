# Inventory import repair — September 22, 2026

Live: https://bar-inventory-xi.vercel.app/

Production deployment: `dpl_9rU6hC8biFjCjCHhrKnSJJuqw9HD` (READY)

The importer now preserves sealed-bottle counts and reuses confidently matched existing products. Inventory files with counts default to **SET CURRENT PHYSICAL INVENTORY**. This replaces current sealed stock; supplier deliveries remain additive.

## Behavior

- Deterministic CSV/XLSX mapping recognizes Sealed Bottles, Full Bottles, Full Bottle Count, Sealed Bottle Count, Bottle Count, On Hand, On-Hand, Quantity, Qty, Units, and Total Units.
- Direct sealed counts take priority over generic quantity and packaging/case data during physical inventory. Units per Package is separate packaging metadata. Open-bottle counts are displayed separately for reference and do not become sealed stock.
- Explicit 0 and positive whole counts are preserved. Negative, fractional, conflicting, and nonnumeric counts are held for review. Blank/missing counts preserve existing stock; new products start at 0.
- Matching uses internal product ID, barcode/UPC, supplier SKU, normalized brand/name/size, name/size, then unambiguous names. Different known sizes remain separate. Ambiguous identifiers, conflicting barcodes, and incomplete sizes require review.
- Review shows product, size, existing count, imported count, open count, match/action, and source header. Exact matches default to UPDATE EXISTING and cannot select duplicate creation.
- Existing product metadata is retained. Unit costs change only when the explicit update-cost option is selected and a real price is supplied.
- Re-uploading the same inventory file can correct its baseline. Invoice duplicate protection, per-row receipts, request replay protection, and stock-version checks remain active.
- Corrections emit PHYSICAL_RECONCILIATION events with product ID, document, source row/header, previous count, imported count, and resulting count.

## Verification

- 74 automated tests passed; production build passed.
- Required 15/1/0 cases and 10 sealed + 1 unit per package passed through the real database routine in PGlite.
- Re-import tests verify Cointreau same ID / 11, Compadre 750 mL / 7 and 1140 mL / 3, metadata preservation, 4 → 9 (not 13), zero versus blank, stale versions, duplicate protection, replay, and staff/anonymous denial.
- Browser test used the actual review component, parser, and matcher with isolated fixtures. Confirmed existing IDs and counts reached the submitted review payload. At 390 px viewport the table scrolls horizontally without page overflow. This is not a physical iPhone test.
- Applied `supabase/import-reconciliation.sql` to live project `vjywwyzhtedldcgdnhqn` using the authenticated SQL Editor. The MCP account still lacks access to that project; CLI migration generation fails with local EPERM, so this follows the project's existing standalone SQL update workflow.
- Ran `work/production-reconciliation-check.sql` against actual Cointreau and both Compadre records under the authenticated role. Correct IDs, counts, blank metadata, same-file correction, audit, and replay passed. Every test write was rolled back. Before and after: 49 products, 48 inventory events, 2 documents.
- Verified public confirmation denies anonymous execution, the private helper denies authenticated execution, and document-row RLS remains enabled. Refreshed Supabase Security Advisor: 0 errors, 19 pre-existing warnings, 1 suggestion. Existing public/trigger and authenticated SECURITY DEFINER notices remain; this change did not broaden grants. The reviewed import routine deliberately uses manager authorization, organization/area checks, fixed search_path, private helper, and revoked anonymous execution.
- Live homepage and manifest return 200. Document/draft APIs return 401 without authentication. Temporary verification routes return 404. Eight served browser bundles include the updated review labels and no private credential variable references.
- Signed-in production browser restored its session, loaded the updated review, retained the old saved review, and reported no browser console errors.
- AI PDF/photo extraction schema and prompts are covered by mocked provider-contract tests; a real provider extraction was not run for this repair.

## Re-upload steps

1. Reload the live app.
2. If the previous one-row saved review appears, discard that old review. This does not delete products already imported.
3. Upload the corrected CSV/XLSX again.
4. Verify SET CURRENT PHYSICAL INVENTORY, UPDATE EXISTING matches, and the imported sealed counts. Resolve rows needing review.
5. Confirm all valid rows (or selected rows).

The deployment did not apply the user's inventory corrections. Counts are applied when the user confirms the new reviewed upload.

Evidence: `work/reconciliation-test-results.txt`, `work/reconciliation-build-results.txt`, `work/reconciliation-live-verification.json`, `work/production-reconciliation-check.sql`.
