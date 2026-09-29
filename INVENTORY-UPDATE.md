> Current deployed release: see [LIVE-INVENTORY-RELEASE.md](LIVE-INVENTORY-RELEASE.md). The live event ledger and document/invoice workflow supersede the older worksheet-only scope below.

# Inventory worksheet update

Status: LIVE on https://bar-inventory-xi.vercel.app (2026-09-21). Deployment dpl_442DKeuenPeYJjeBnTikNxBNMyx6 is READY with both production aliases assigned.

## Behavior
- Scale weights, measurement history and empty-bottle tare use mass ounces. Existing gram records are converted for display and retain original stored precision when accepted without edits.
- Product catalog contains an in-app editable inventory setup worksheet. Enter rows, paste spreadsheet cells (tab-delimited) or CSV text, review, and explicitly save.
- Required product fields: brand, name, category, size_ml. Optional barcode and tare_weight_oz.
- Optional stock columns: sealed_bottles, quarter_bottles, half_bottles, three_quarter_bottles. Each is a whole number of bottles at that fill level. Open-bottle fill is a visual estimate, never inferred from gross scale weight.
- Product-only rows are supported. Blank quantities do not become zero: new products remain uncounted; existing omitted quantity categories retain their previous values. Enter 0 to record a checked absence.
- Quantities are area-specific stock snapshots, not added deliveries. All snapshots are retained and audited. Retry IDs prevent duplicate saves; stale snapshot IDs prevent overwriting newer stock.
- Load existing catalog and quantities to enter or revise counts later. Existing product metadata is never overwritten by bulk setup.
- Save up to 500 rows per transaction; catalog size is no longer limited to 250. Narrow the worksheet search for larger catalogs. For photo workflows over 250 products, choose the expected bottle before capture; AI checks that selected bottle rather than searching the entire catalog.
- This does not implement sales depletion, purchasing, movements or automatic liquid volume calculations.

## Database installation required before deployment
Apply supabase/inventory-setup.sql once after verifying these resources are absent. It adds inventory_observations, inventory_setup_batches, current_inventory (security invoker view), and save_inventory_setup. It preserves existing records. The source migration CLI was attempted but failed because its user configuration directory is outside the writable workspace; this reviewed SQL update is retained as an explicit deployment script.

Read back RLS, grants and functions after applying. Browser SQL editor must receive the entire file via Select All + paste: its virtualized textarea fill can insert into only part of an old query. Verify pasted content before running.

## Verification
28 tests passed, including real embedded Postgres tests for owner/staff/tenant boundaries, blank/zero preservation, atomic rollback, stale writes, audit history, and retry idempotency. Optimized Next.js build passed. Hosted migration verified below; authenticated browser UI checks remain pending.

## Deployment access
Vercel REST token is in .env.vercel-deploy (never print or upload). Project linked by .vercel/project.json. Supabase browser connection is currently unavailable; connector returns permission denied. User has been asked to reconnect Chrome before database installation and production release.

## Release verification
Installed the SQL update after confirming all three new relations were absent. Verified both tables have RLS, current_inventory uses security_invoker=true, and anonymous execution of save_inventory_setup is revoked. A hosted owner-role transaction returned added=0, matched=1, counted=1; it was rolled back, and read-back confirmed zero test snapshots/batches retained. All 28 local tests pass. Live homepage returns 200, new browser assets contain the worksheet and ounce UI, no server-secret variable references were found, and unauthenticated inventory/import requests return 401. Physical iPhone worksheet interaction and a user-confirmed production quantity save remain to be tested.
