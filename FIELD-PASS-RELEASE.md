# Palios field workflow release

Status: deployed to **https://bar-inventory-xi.vercel.app/** on September 22, 2026 (Edmonton time). Vercel deployment `dpl_BG754dEFSunNheUZwzuhim2B3wUM` is READY. All 133 automated tests and the production build passed; database changes and catalog corrections are applied.

## Changes

- Renamed the everyday workflow to **Inventory Count**. Counts persist in Supabase and include one task per recorded open bottle, plus management's explicit expected-product list. Two open bottles of one SKU produce two tasks. Saved measurements advance to the next bottle. Skips and review items require reasons; completion requires acknowledgement of the exact exception list.
- Selecting **Weigh open bottle** carries the selected product into capture. Guided counts additionally pin the particular bottle. Known-product photos make only the scale inference call; the server rejects saving them against a different product.
- Generic recognition makes independent product and scale calls. Partial successes remain usable. The matcher ranks authorized catalog candidates using label text, partial words, numeric brands, model proposals, and relevant confirmed correction evidence. Distinct size variants require confirmation when ambiguous. Suggestions show evidence scores, not validated accuracy percentages.
- Scale readings retain the original display text, digits, units, and provider output. Mass ounces are converted to grams for storage; they are never treated as fluid ounces. Staff still confirm every save and explain uncertain or corrected readings.
- Camera guidance prioritizes the scale and bottle evidence for known products, and label plus scale for unknown products. Bottle-size markings are not required. A torch toggle is off by default, uses device capability detection, and remembers the active count preference where supported.
- Owners and managers can review every stored field attempt—including unsaved and failed attempts—in Inventory. The same panel is available in the owner-only Validation Lab. Evidence includes private source photo, expected/predicted product, candidates, confidence, raw scale text, corrections/reasons, latency, and capture-group/retake metadata for new attempts. Old evidence is preserved with unavailable fields left unavailable.
- Inventory cards show product, brand, size, full/open counts and last measurement, with prominent search, category/open-bottle filters, and quick actions. Staff can weigh/count and record permitted operational exceptions; catalog editing, imports and full audit history remain management-only.
- Product saves normalize unstyled human text while preserving known stylized spellings. Metadata corrections preserve the existing product ID and audit old/new values. Unchanged tare is no longer rounded again during an unrelated product edit.
- Existing sealed-count mapping and import merge behavior remain. Review supports **Add / update all valid items**, **Update all matched items**, **Import selected**, and **Skip selected**. Physical inventory sets current stock; deliveries add stock. Direct sealed counts take precedence over packaging information in initial inventory imports.
- Supabase session persistence and token refresh remain in use. Saved count progress is server-side; the last accessible bar area is remembered as a non-sensitive browser preference. No custom authentication storage was introduced.
- Added a shared bottle-profile foundation with exact packaging identity/version, tare, full gross mass, nominal volume, provenance, confidence, tolerance, sample count and verification. Publishing is restricted; a manager must explicitly confirm a matching package before using a shared profile. Calibration samples remain private to their organization. No calibration values were invented or seeded.
- New measurements, open-bottle readings and ledger events retain calibration snapshots. Editing the catalog size does not reinterpret those measurements. Liquid volume stays unavailable without usable calibration; available volume is labelled approximate. Existing local calibration remains explicitly labelled with unverified tolerance.

## Catalog corrections

- Keep Pea Flower Gin.
- Preserve the existing separate **Cockscomb Hibiscus Gin, 750 mL** record; it already exists, so do not add another.
- Retain **Cockscomb London Dry Gin, 750 mL** as the active record. The owner confirmed the two older sealed counts represent the same 2 physical bottles. Consolidation sets the active record to **2 sealed bottles**, preserves its measured open bottle, retires the overlapping active listings, and keeps their original records/events. Imports using old identities resolve to the retained record; management history includes the older events.
- Correct the 750 mL Stampede Rye brand from Eau Claire to Two Rivers on the same record, with an audit entry.

## Database scripts

Applied in this order after the previous import-reconciliation release:

1. `supabase/field-measurement.sql` — attempt context, immutable correction feedback including historical backfill, known-product enforcement, independent review criteria, management history permissions.
2. `supabase/count-sessions.sql` — persistent sessions, bottle tasks, expected-product configuration, atomic save/completion and exception review.
3. `supabase/bottle-profiles.sql` — shared profiles, exact-package links, private calibration samples and immutable measurement snapshots.
4. `supabase/catalog-consolidation.sql` — audited product redirects and guards against new stock writes to retired records.
5. `work/catalog-field-corrections.sql` — guarded, owner-confirmed Palios corrections/consolidation.

Standalone scripts follow the existing repository deployment pattern. The installed Supabase CLI could not create its profile directory, so the authenticated live-project SQL Editor is used. No existing tables, photos, measurements or historical inventory events are deleted.

## Verification

- `pnpm test`: **133 passed, 0 failed**, including independent vision failure handling, mass-unit precision, partial catalog matching, quantity mapping/reimports, count persistence and permissions, immutable calibration snapshots, and catalog consolidation/retired-product guards.
- `pnpm build`: passed TypeScript checking and production compilation. Temporary QA and SQL-transfer routes were removed before the build and upload.
- Live Supabase rollback-only probe: passed task generation, skip/completion reasons, replay/resume, staff/manager/anonymous boundaries, and baseline preservation. Probe records were rolled back; current stock and memberships were unchanged by verification.
- Live readback: **58 original product records retained**, **2 redirects / 56 active products**, **12 measurements**, **25 vision attempts**, and **12 historical correction-feedback records**. London Dry has **2 sealed / 1 open**. No product or measurement history was deleted.
- Production HTTP smoke check: home/manifest/status return 200; unauthenticated count, field-attempt, catalog and document requests return 401; both temporary QA routes return 404. Camera policy permits the app's own origin. Configuration flags report existing auth/storage/vision settings, and expected release UI text is present in browser bundles. These checks establish deployed configuration and access boundaries, not fresh camera/OCR accuracy.
- Authenticated production browser: the existing owner session restored, the correct Main bar loaded, and Inventory Count showed 10 recorded open bottles. The inventory showed London Dry at 2 full / 1 open alongside separate Hibiscus, with previous and consolidation events visible together. All 25 field attempts appeared, including failed and unsaved attempts and final corrections.
- Private-photo browser check: the stored Skrewball source image loaded through the authenticated management endpoint at 1440 × 1920. Its signed URL is short-lived. Selecting Skrewball's **Weigh open bottle** opened capture with the correct product and scale-only instructions. Browser console reported no warnings or errors during these checks. No new production photo was submitted or measurement committed during this smoke check.
- Supabase Security Advisor rerun: **0 errors, 24 warnings, 1 informational suggestion**. Warnings include existing exposed SECURITY DEFINER functions; new count/profile RPC authorization is covered by SQL permission tests. This release does not claim the whole project's advisory backlog is resolved.

Browser verification uses the actual components with isolated local fixture data, at phone/tablet widths. Verified: separate tasks for two bottles of one SKU, saved-task advance, reopened count progress, mandatory skip/review reasons, pending-item and exception-acknowledgement completion blocks, known-SKU inventory handoff, management edit, staff control restrictions, expected-list edits, and no horizontal overflow. This is not a substitute for physical device testing.

## Limits and configuration

- No new environment variables or secrets are required. Existing Supabase and server-side vision configuration is reused.
- iPhone/iPad/Android camera permission, physical scale accuracy, torch support and installed-PWA close/reopen must be checked on the actual devices. Unsupported torch APIs leave capture available and explain that torch control is unavailable.
- The new vision prompt has automated contract/regression coverage but has not yet been benchmarked against fresh Palios captures. Viewing the old source photo verifies private retrieval, not improved OCR accuracy. Run the field steps below before treating the recognition changes as validated in bar conditions.
- Counts restore progress that reached the server. The app is not a fully offline capture-and-upload system; an unsaved photo can be lost on a full reload.
- Generic recognition is bounded to 250 candidates. For larger catalogs, select a known product before capture. AI accuracy still requires real bar-photo validation.
- No shared calibration profiles are preloaded. Profile publication and packaging-link administration are database/API foundations for a later management interface. Local calibration is optional; an uncalibrated bottle still retains gross mass, changes and measurement history.
- Older attempts cannot be retroactively given detected label text, retake grouping, or a known expected product when those facts were not recorded. Their original photos/results/corrections remain available.
- Other ambiguous old catalog records are not automatically merged. The London Dry consolidation is based on the owner's explicit physical-count confirmation.
- No Clover, sales/recipe reconciliation, variance analytics, or custom model training was added.

## Test at Palios

1. Open the production URL and refresh once to load the release. Confirm the main tab says **Inventory Count**. Reopen the installed app and confirm normal sign-in restoration.
2. In Inventory, search **Cockscomb**. Verify separate London Dry and Hibiscus products; search **Pea Flower** to verify it remains. London Dry should have 2 sealed bottles and its existing measured open bottle. Check Stampede Rye's brand.
3. In Inventory Count, review **Expected open-bottle products** as management. Add any SKU that should be checked despite not yet having an open-bottle record, then save.
4. Start the count. Confirm that every recorded open bottle appears, including multiple bottles of the same product. Put the requested bottle on a zeroed scale. Keep the scale digits/unit and bottle visible; label identification is not required.
5. Open the camera. Test torch on/off if available. Take the photo, compare every displayed digit with the physical scale, confirm/correct the mass ounces, and save. Verify the product stays fixed and the next bottle appears.
6. Skip one item with a reason and flag another for review. Try finishing with a pending item, then review the final exceptions. Finish only after acknowledging the displayed list.
7. During a second count, save one bottle, close/reopen the app, and resume. Confirm the saved bottle remains completed. Test switching away temporarily and restoring the camera.
8. Select **Skrewball** from Inventory and press **Weigh open bottle**. Confirm its identity remains selected even when the label is not readable. The scale must still be readable.
9. Try **Identify an unknown bottle** with 1800 and Skrewball photos. Compare ranked suggestions, scale digits and units; correct any mismatch with a reason. In management's field-attempt view, verify failures and retakes remain visible alongside the final save.
10. Edit a product's capitalization as management and verify the same record/history remains. Sign in as a staff member and verify counts/weighing are available while editing/import controls are absent.
11. Re-upload the corrected inventory spreadsheet. Before confirming, inspect detected full/sealed quantities and existing-product matches. Choose **Update all matched items** for current physical stock. Verify representative counts such as Cointreau 11 and Honoro Vera 15, using the actual file, and verify no duplicate active product was created.
12. For an uncalibrated product, confirm that gross mass is saved and exact liquid volume is not claimed. Record any incorrect OCR with its attempt time, expected reading and correction reason for review.
