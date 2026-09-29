# Session persistence and bulk import fixes

Deployed September 22, 2026: https://bar-inventory-xi.vercel.app/
Production deployment: dpl_ZrTEJ4Kwxx2r4LndgnLvWtng6qDU

## What changed

- Both app pages use the same normal Supabase persistent client with automatic token refresh. Session storage is no longer limited to the current tab. Logout uses the SDK's cleanup. You may need to sign in once after this update.
- Imports offer Add all valid, Add selected, Skip selected, inline edits, and specific row errors. Reasonably unmatched rows default to creating a product; uncertain matches require a choice.
- Product name is required. Brand, category and bottle size can be unknown. Missing size is stored as NULL and marked incomplete. Managers can edit product details from the inventory product panel. Unknown-size camera suggestions require review.
- New imported inventory starts at zero when quantity is absent. Product-only imports preserve existing counts. Physical-count imports set counts; deliveries add units. Sealed bottle counts remain whole numbers; open bottles retain their existing measurement workflow.
- Cases × units per case + loose units calculates the total automatically. Calculated totals are read-only.
- Each successful document row has a durable receipt. Valid rows commit while invalid rows remain for repair; replaying a completed row never applies stock twice. Imports stay bound to their original area and action after the first successful row.
- Private review drafts save automatically and can be explicitly saved and closed. They expire after 72 hours without edits and are purged hourly. Existing private original documents and audit records retain their established retention behavior.
- The review table scrolls within its own region on iPad and phone, with large controls and visible bulk actions.

## Verification

- 52 automated tests passed, including prior ledger, camera contracts, validation, tenancy and audit checks, plus mixed-row imports, retries, duplicates, zero defaults, case math, and SDK session restore/logout.
- Production build passed.
- Browser fixture at 820px and 390px: no page-wide overflow; case calculation; 49 valid rows imported while one invalid row remained; edited draft restored after reload; no browser console errors. This fixture used simulated API responses and was removed before deployment.
- Actual production database rollback-only test: 49 valid rows, one invalid row, zero default and replay protection all passed. No test rows persisted.
- Existing live data preserved: 1 product, 1 document, 1 measurement, 0 stock events; no import receipts left by tests.
- New tables have RLS enabled; anonymous users cannot call confirmation or product-edit functions. Private document/draft endpoints return 401 without authentication.
- Live app returns 200, manifest returns 200, configuration reports connected services. Browser bundle contains the new controls and no server-secret variable references. The temporary test route returns 404.

## Try on the bar device

1. Reload the installed app and sign in once if requested. Close and reopen it; confirm it restores your sign-in.
2. Open inventory, upload a document or open the connected template. Only fill required names; leave some sizes blank.
3. Choose Products only, Set current counts, or Receive delivery deliberately. Blank quantity means zero when recording counts/deliveries; products-only preserves existing quantities.
4. Check case totals, then press Add all valid items. Fix only remaining rows.
5. Wait for Draft saved or press Save & close review before closing. Reopen to resume.

Physical iOS PWA restart behavior and a fresh real-bar PDF/phone capture still need your device check. Files retain the existing 4 MB / 500-row review limits; incomplete AI extraction asks for a smaller/clearer file instead of silently omitting data.

## Deployment record

Applied supabase/import-usability.sql, then supabase/import-draft-cleanup.sql to the existing live project vjywwyzhtedldcgdnhqn through its authenticated SQL Editor. The connected MCP account points at a different empty project and was not used for changes. As with earlier releases, these SQL Editor updates are not recorded in Supabase CLI migration history.

Source reference: Supabase's standard session behavior — https://supabase.com/docs/guides/auth/sessions

Advisor review: Supabase flags authenticated access to SECURITY DEFINER RPCs, including the product editor. This exposure is intentional for the app's guarded, atomic operations: the function verifies auth.uid() and owner/manager membership, fixes search_path, and records the audit change. Anonymous execution is revoked; cross-organization rejection is covered by tests. Existing project-wide advisor notices were not represented as a clean audit.
