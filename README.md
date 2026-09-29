# Closing Pour

Mobile-first bar inventory app for Palios, built with Next.js, TypeScript, Supabase and server-side vision. Production: https://bar-inventory-xi.vercel.app/

This repository contains the application source, database setup scripts, automated tests, PWA assets, evaluation templates and release documentation. The latest recorded deployment is the September 23, 2026 [archive/delete release](ARCHIVE-DELETE-RELEASE.md). The GitHub snapshot was prepared September 29, 2026; publishing this repository does not deploy the app.

## Current features

- Supabase sign-in, organization and role checks, private photo storage, and server-side vision calls.
- Mobile camera workflow, manual review, bottle/scale readings, ounce display, and measurement history.
- Catalog and starting inventory templates; CSV, Excel and document review; sealed quantities, partial bottles and matching existing products.
- Live inventory events, open bottles, deliveries/documents, calibration and persistent count sessions.
- Owner/manager Archive, recoverable Trash and Restore, with stock safeguards and inactive-product import protection.
- Owner-only Validation Lab, field protocols and evaluation reports. Measurement accuracy still requires real field validation.
- Installable PWA assets and public offline fallback. Authenticated work requires an internet connection.

## Run locally

Use Node 24.x and pnpm 11.19.0 (the version declared in `package.json`).

```sh
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env.local` and fill it locally. The two `NEXT_PUBLIC_SUPABASE_*` values are the public project URL/key. `SUPABASE_SERVICE_ROLE_KEY` and `OPENAI_API_KEY` must stay server-side; never commit them. Set `OPENAI_VISION_MODEL` to the configured vision model.

For a fresh Supabase project, follow [database setup](supabase/README.md), then provision users/organization membership using `supabase/provision.example.sql`. Existing production databases require inspection before any SQL is applied.

```sh
pnpm dev
```

Open http://127.0.0.1:3000. Physical phone camera testing uses the HTTPS production deployment.

## Verify

```sh
pnpm test
pnpm typecheck
pnpm build
```

Tests use isolated fixtures and embedded PostgreSQL (PGlite); they do not connect to or change production. The three SQL files in `supabase/maintenance/` are required by regression tests. Test build output goes to the ignored `work/test-build/` directory.

Local builds without production credentials validate compilation, not live integrations. Production builds additionally validate the required environment configuration. Hosted auth/storage, real vision calls and phone hardware need integration/field testing.

## Deploy and maintain

See [DEPLOYMENT.md](DEPLOYMENT.md). This repository's root is the app root: use `.` for Vercel Root Directory, Node 24.x, `pnpm install --frozen-lockfile`, and `pnpm build`. Configure secrets directly in Vercel and configure the deployed HTTPS origin in Supabase Auth. GitHub does not contain the live database, uploaded photos or credentials.

Release records, newest first:

- [Archive, Trash and Restore](ARCHIVE-DELETE-RELEASE.md)
- [Field workflow and catalog improvements](FIELD-PASS-RELEASE.md)
- [Import repair and reconciliation](IMPORT-REPAIR-RELEASE.md)
- [Session persistence and import usability](SESSION-IMPORT-FIXES.md)
- [Live inventory](LIVE-INVENTORY-RELEASE.md)
- [Inventory worksheet](INVENTORY-UPDATE.md)

Architecture and original scope are in [DESIGN.md](DESIGN.md). The historical [P0 README](P0-README.md) describes an earlier stage. Use the current README and release records for current behavior.

## Repository boundaries

Included: source, lockfile, tests, database scripts, public PWA assets, blank templates and documentation. Excluded: `.env` secrets, `.vercel` account linkage, dependencies, build output, temporary work files, customer uploads, private photographs, database exports and test logs. Keep future operational data outside tracked source files.
