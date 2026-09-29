# Vercel deployment and field acceptance

Production deployment verified on 2026-09-21: https://bar-inventory-xi.vercel.app. Vercel reports READY and PROMOTED. Homepage, manifest, service worker and PNG icon return HTTP 200; unauthenticated measurements return HTTP 401. All five required production variable names are present. Authenticated login, private photo access, real vision inference and physical-device install/camera remain unverified.

## Deployment settings

Import this app directory into the intended Vercel project (or run an authenticated Vercel CLI from this directory). Framework: Next.js. Node: 24.x. Install: pnpm install --frozen-lockfile. Build: pnpm build. Use the committed pnpm lockfile. If importing the whole workspace, set Root Directory to outputs/bar-inventory. Do not use a static export: API routes require the Node runtime.

Set the following in Vercel Project Settings > Environment Variables, scoped to Production BEFORE building:

| Name | Value source | Exposure |
| --- | --- | --- |
| NEXT_PUBLIC_SUPABASE_URL | Existing Supabase project API URL | Public |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | Existing publishable key or legacy anon key | Public; requires RLS |
| SUPABASE_SERVICE_ROLE_KEY | Existing Supabase elevated server credential | Sensitive, server only |
| OPENAI_API_KEY | Existing vision provider credential | Sensitive, server only |
| OPENAI_VISION_MODEL | Existing supported vision model identifier | Server configuration |

Enter secrets directly in Vercel, never in chat, source control, public variables or screenshots. The production build fails if required variables are absent or an elevated key is placed in the public key slot. Changes to NEXT_PUBLIC variables require a rebuild. Do not give untrusted preview branches production credentials. The build guard checks configuration shape, not live connectivity.

## Existing Supabase project

Inspect existing schema and migration history first. Apply missing migrations 0001_p0.sql and 0002_validation_lab.sql in order only after confirming compatibility; do not blindly reapply them to a populated database. Confirm both measurement-photos and validation-photos buckets are PRIVATE and table RLS/policies from the migrations are present. The app uploads through authenticated server routes and issues short-lived signed photo URLs after tenant/role checks.

Once Vercel assigns the final stable HTTPS domain, set Supabase Authentication > URL Configuration > Site URL to that origin. Add only required exact production redirect URLs; avoid broad production wildcards. Existing sign-in is email/password and does not implement OAuth, signup or password-recovery callback screens. Confirm provisioned users and memberships in the existing project; validation records are owner-only. Staff workflow comparisons should use ordinary staff accounts, with the owner/observer recording validation evidence; do not promote staff to owner for convenience.

## PWA and camera behavior

The manifest includes standalone mode, 192/512 PNG icons and a maskable icon; Apple touch metadata is included. Android Chrome offers installation when browser criteria are met. On iPhone/iPad open the production URL in Safari, Share > Add to Home Screen, and enable Open as Web App if offered. Use HTTPS and grant camera permission. Actual installation and camera behavior still require physical-device tests.

Camera frames retain their aspect ratio, with a maximum long edge of 2560 pixels and JPEG quality 0.9. The encoded frame is the retained source photo. Server uploads reject files over 4 MiB, leaving multipart overhead below Vercel's 4.5 MB function-body limit. Check scale-digit legibility during field validation. Inference uses the existing server normalization.

The service worker caches only public icons and a generic offline screen. It does not cache records, photos, credentials or authenticated pages, and does not queue offline saves. A lost connection means a save may be unconfirmed; retrieve the result before retrying.

## Required checks on the actual production deployment

1. Verify the stable HTTPS URL and successful production build with real environment values.
2. Sign in as the provisioned owner, refresh, sign out, and confirm staff permissions separately.
3. Capture a real bottle and scale photo on iPhone/iPad and Android; confirm inference, review, save, history and signed photo viewing.
4. Verify unauthenticated and cross-organization requests are denied, both buckets remain private, and unsigned photo access fails.
5. Inspect browser assets/network: no provider key or elevated Supabase credential. Calls to the vision provider originate only on the server.
6. Install from Safari and Chrome; reopen from home screen, verify layout, camera permissions, rotation and keyboard behavior. Disconnect network and verify generic offline behavior without cached private data.
7. Record measured failures and latency. Deployment readiness does not establish measurement accuracy.

## Verification completed locally

24 tests pass, including image limits, SQL tenancy/roles/immutability, vision response contracts and validation scoring. Optimized Next.js build and TypeScript checks pass on Node 24.19.0. These checks do not validate the user's hosted services or physical devices.

## Account access status

Vercel REST API access confirmed for gusto-group. Existing project bar-inventory has a ready production deployment. No new deployment was necessary. Credentials were not printed.
## Supabase setup verified 2026-09-21

Owner account management@paliosbar.com was confirmed and provisioned with owner membership in Palios Bar, location Palios Bar, Main bar (America/Edmonton).

Verified the existing core tables, then applied the missing validation migration through the Supabase SQL editor. Read-back confirms all ten public app tables have RLS enabled, validation reads require owner role, authenticated users have SELECT-only grants on lab tables, and both measurement-photos and validation-photos buckets are private. Migration history is not automatically recorded by SQL Editor.

Supabase Site URL is now https://bar-inventory-xi.vercel.app; dashboard confirmed successful save. Email/password sign-in does not require an OAuth callback. No invitation or password-reset email was sent.

Still pending: actual owner sign-in on production, private upload/signed URL end-to-end verification, live vision inference and physical-device camera/PWA field testing. No accuracy claims are established.

## Inventory worksheet release — 2026-09-21
Production dpl_442DKeuenPeYJjeBnTikNxBNMyx6 is READY at https://bar-inventory-xi.vercel.app. Includes ounce display and an in-app product/optional fractional-stock worksheet. Database setup and rollback-only owner transaction verified; new API routes deny anonymous requests. See INVENTORY-UPDATE.md for behavior and test limits.


## Live inventory release — 2026-09-21

Production deployment `dpl_9DUFC2hfQVnYGqaCuTa2tKvVofkK` is READY at https://bar-inventory-xi.vercel.app/. The one-time SQL scripts `supabase/live-inventory.sql` and `supabase/live-documents.sql` and final function/measurement-basis updates have been applied through the SQL editor. RLS and private storage were verified. See LIVE-INVENTORY-RELEASE.md for the full test report, migration notes and field protocol. Do not reapply table-creation scripts to the live database.


Latest release (2026-09-22): session persistence and bulk import fixes. See SESSION-IMPORT-FIXES.md. Production dpl_ZrTEJ4Kwxx2r4LndgnLvWtng6qDU. Applied import-usability.sql and import-draft-cleanup.sql.
