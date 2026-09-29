# Product archive and delete

Status: **live at https://bar-inventory-xi.vercel.app/** on September 23, 2026. Vercel deployment `dpl_9APYTCefDPG9Qh3YabWw4BdcDfxf` is READY. All 150 automated tests and the production build passed; live database and browser checks passed.

## Use

In **Inventory & catalog**, find a product and choose **Archive product** or **Delete product**. These controls are for owners and managers.

- Archive moves a product to **Archived** and removes it from active selection and recognition. **Restore product** returns the same record to Active.
- Delete moves a mistaken entry to **Trash**. Enter a reason and type its exact product name to confirm. Trash is recoverable; this feature does not permanently erase product records, measurements, photos, documents or history.
- Products with sealed stock, an open bottle, or an active inventory count cannot be archived or deleted. Reconcile the incorrect record first. The operation does not silently change physical stock.
- Restoring a product preserves its identity and history. If it was on the expected-products checklist, add it back to that checklist when needed.
- Existing duplicates can each be archived or deleted independently once their stock is reconciled. This feature does not merge products or combine their counts.
- Imports detect inactive identities and require restoration before reuse. Re-uploading a file cannot automatically bring back an archived/deleted product or create an identical replacement.

## Implementation

`supabase/product-lifecycle.sql` adds lifecycle timestamps, an audited manager RPC, and database guards for stock, counts, imports and calibration. Catalog reads separate active products from management's inactive list. History retains original product names and identifiers. All existing rows start active; deployment itself removes no user products.

The migration is applied after `catalog-consolidation.sql` and `bottle-profiles.sql`. The Supabase CLI is unavailable on this machine; the authenticated SQL Editor for the verified live project is used. No environment variables or credentials change.

## Verification

- Isolated browser fixture uses the actual inventory and lifecycle components: archive, delete with exact-name confirmation, Trash restore, retained history, stock-conflict errors, and staff control restrictions checked at phone width.
- `pnpm test`: **150 passed, 0 failed**, including 11 full-chain lifecycle tests plus inactive catalog/import regression coverage.
- `pnpm build`: successful TypeScript check and production build; the temporary QA route was removed before packaging.
- Live rollback-only verification: passed archive, Trash, restore, required confirmation, stock safeguards, staff restrictions, direct-write rejection, and safe retry behavior. Counts and full-row hashes across 21 organization tables matched before and after rollback. No test products or lifecycle changes were retained.
- Existing production data remains: 58 original product rows, 12 measurements, 10 open-bottle records, 128 inventory events and 4 source documents. The two earlier consolidation redirects remain intact.
- Production HTTP checks: home 200, unauthenticated lifecycle POST 401, removed QA page 404, and new interface labels present in the shipped bundle.
- Authenticated production browser: owner session restored; 56 Active / 0 Archived / 0 Trash products. Archive/Delete controls, exact-name delete confirmation, and Trash view verified. An archive request against stocked London Dry was correctly rejected by the live server; it remains active with 2 sealed / 1 open. No user product was archived/deleted during deployment.
- Supabase Security Advisor rerun: 0 errors, 25 warnings, 2 information items. The new manager-authorized RPC and private write-capability table were reviewed and covered by permission tests; the project still has an existing advisor backlog. No claim of a warning-free project is made.

Database permissions follow the documented distinction between role grants and row policies, with explicit authorization inside privileged functions: [Supabase RLS documentation](https://supabase.com/docs/guides/database/postgres/row-level-security), [database functions](https://supabase.com/docs/guides/database/functions).
