> Latest update: [Session persistence and bulk import fixes](SESSION-IMPORT-FIXES.md), deployed September 22, 2026.

> Current deployed release: see [LIVE-INVENTORY-RELEASE.md](LIVE-INVENTORY-RELEASE.md). The live event ledger and document/invoice workflow supersede the older worksheet-only scope below.

# Closing Pour — P0 bottle + scale pilot

Read [DESIGN.md](DESIGN.md) first. It contains the 13-part review, architecture, future schema, event/variance models, risks and phase gates requested in the brief.

This is the first vertical slice, **not the complete inventory/variance MVP**. No stock totals or financial figures are invented. P1/P2 must wait for a real-photo validation study.

## Validation Lab — new phase

An owner-only `/validation` screen now supports dedicated test sessions, immutable ground truth, real repeated camera captures, private source photos, structured failure/reviewer annotations, configurable weight tolerance/confidence thresholds, per-stage latency, accuracy breakdowns and downloadable Markdown reports. Test records never create operational measurements. Auto-save remains disabled.

Apply `supabase/migrations/0002_validation_lab.sql` after 0001. Sign in as an owner and follow the Validation Lab link. Managers and staff cannot read these records. For fresh setup, apply both migrations before provisioning the pilot.

See [the 100-photo field plan](evaluation/VALIDATION-LAB-PLAN.md) and [the current, not-yet-measured report](evaluation/VALIDATION-REPORT.md). Sessions use a frozen candidate set of up to 80 real products. The expected product and true weight never enter the vision prompt. The minimum collection check requires 20 SKUs with 5 distinct source photos each. Historical reports summarize all session trials up to the explicit 10,000-row guard; the screen lists the latest 100 trials and latest 100 sessions.

The lab retains schema-valid wrong AI IDs/sizes for scoring; ordinary measurement saves still use the stricter validation. Nearly-black photos can be rejected before inference and remain failed test records; low-detail/blur warnings are advisory. No real-world accuracy or latency is established yet. No credentials were added.

## What is implemented

* Responsive Next.js/React/TypeScript UI, manifest and mobile camera capture.
* Supabase email/password sign-in with server-verified identity.
* Tenant-scoped catalog, manager product creation and manual search.
* Real OpenAI Responses vision adapter, strict schema and known-catalog validation.
* Grams/kg/mass-oz handling, uncertainty review and reasoned manual correction.
* Confirmation on every reading during P0. Strong matches preselect; low-confidence matches require selection.
* Private original photo, SHA-256 reuse check, request quota and duplicate-safe save.
* Append-only measurement history and database-generated audit trail.
* Multiple photos/measurements of the same SKU. Full count-session reconciliation is P1.
* Clear setup, empty, permission/error and retry states. No production mock inference.

## Local setup

Requires Node 24.x and pnpm. Run from this directory:

```sh
pnpm install
```

Copy `.env.example` to `.env.local` and fill it locally. **Never put secret keys in chat or source control.**

| Variable | Where it is used |
| --- | --- |
| NEXT_PUBLIC_SUPABASE_URL | Project URL; public |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | Public/anon project API key; RLS is mandatory |
| SUPABASE_SERVICE_ROLE_KEY | Server only; private uploads and validated vision-attempt writes |
| OPENAI_API_KEY | Server only; real image inference |
| OPENAI_VISION_MODEL | Explicit vision-capable model supporting strict Responses structured output |

In a new Supabase project, apply `supabase/migrations/0001_p0.sql` using the SQL editor or migration CLI. It creates the private `measurement-photos` bucket. Do not use a public bucket.

Create a confirmed pilot user in Supabase Auth. Provision their organization/location/bar area in the SQL editor using `supabase/provision.example.sql`, replacing the user UUID and names. This is an administrator operation; no service credential belongs in the browser. Invite/onboard management is deferred beyond P0.

```sh
pnpm dev
```

Open http://127.0.0.1:3000 locally. For an actual phone test, deploy to an HTTPS host supporting Next.js server routes, configure the same environment variables and restrict pilot access to the provisioned users. Plain HTTP on a LAN IP generally does not allow camera capture. The app includes install icons, standalone metadata, installation help and a public-only offline fallback. Recognition and saving require internet. See DEPLOYMENT.md for Vercel setup and physical-device acceptance checks.

Sign in → add real products (brand/name/size) → choose bar area → open camera → place one bottle on a zeroed scale → photograph label, size and display → review → confirm gross reading → save & next. Photograph additional open bottles separately. The pilot does not yet finalize complete opening/closing inventories.

## Verification

```sh
pnpm test
pnpm typecheck
pnpm build
```

Tests use explicitly identified fixtures for provider responses and generated image-validation inputs. They are never used by the app at runtime. Embedded PostgreSQL (PGlite) exercises the actual migration, RLS, roles, foreign keys, save transaction and audit log; Auth/Storage schemas are test harnesses. Hosted Supabase JWT validation and Storage signed URLs still require live integration testing.

Record real measurements using `evaluation/capture-log.csv`; follow `evaluation/PROTOCOL.md`. Do not claim the 3–5 second target or dependable recognition until the field test passes.

## Limits and operational notes

No credentials or real bottle/scale photos were supplied with the brief. Live inference, end-to-end persistence and camera hardware performance require a configured pilot. No deployment or production-readiness claim is made.

P0 supports up to 250 products per tenant candidate set and latest 100 accessible history entries. Add location-specific catalog filtering and history pagination before larger pilots. Staff see their own measurements; managers see all accessible organization measurements, filtered by selected area in the UI. No financial data is present in P0 catalog payloads.

The database limits attempts per user to 20/minute and 1,000/day. Review these limits and provider account spend caps for a pilot. Exact-byte duplicate photos are rejected across an organization, even after a failed attempt; retry with the same request ID retrieves the original attempt, while retaking produces a new photo. A request interrupted while pending may require a new capture; pending-attempt recovery/cleanup is a production follow-up. Failure attempts never become measurements unless the user explicitly supplies a reasoned manual reading.

Capture timestamps are client-reported, with a separate server receipt/save timestamp. The app uses an in-app camera, but a hostile client can forge requests: this is provenance evidence, not proof of presence. Source images are sent to the configured vision provider; set retention/access rules before real operations. A hidden scale tare condition cannot be detected reliably from the photo.

Planned, not implemented: barcode camera decoding, CSV/Excel/PDF imports, invoice receiving, sealed stock, complete inventory sessions, rollover reconciliation, recipe/POS upload, waste logging, variance reports, invitations, offline queues and production monitoring. The schema and roadmap reserve these for their phase.
