# Database setup

These are the SQL sources for the current app. Several additive releases were applied through the SQL Editor rather than the migration CLI, so `migrations/` alone is not the complete schema. Never blindly replay table-creation scripts against an existing database.

For a **new, empty Supabase project**, review and apply in this order:

1. `migrations/0001_p0.sql`
2. `migrations/0002_validation_lab.sql`
3. `inventory-setup.sql`
4. `live-inventory.sql`
5. `live-documents.sql`
6. `import-usability.sql`
7. `import-reconciliation.sql`
8. `field-measurement.sql`
9. `count-sessions.sql`
10. `bottle-profiles.sql`
11. `catalog-consolidation.sql`
12. `product-lifecycle.sql`

The automated database tests exercise these schema/functions in PGlite with simulated Supabase Auth/Storage schemas. They do not replace verification of a newly provisioned hosted project.

Create the required Auth users, then adapt `provision.example.sql` to create their organization, locations, bar areas and memberships. Verify RLS, private storage buckets, membership roles and Supabase Auth URL configuration before field use. Never put service-role credentials in browser code.

`import-draft-cleanup.sql` is an optional hosted Supabase `pg_cron` job to expire temporary import review drafts; review existing jobs before scheduling it.

## Maintenance and regression fixtures

`maintenance/` is **not** part of fresh schema setup:

- `catalog-field-corrections.sql` records an already-applied, Palios-specific catalog correction. It includes existing record IDs and stock decisions. Do not run it against another project or replay it without inspecting current data.
- `production-field-check.sql` and `production-lifecycle-check.sql` are transaction/rollback probes tailored to the original organization's IDs. Regression tests substitute isolated fixture identities. Any hosted use needs an administrator to review the target and prerequisites first.

Keep these files under version control because the tests read their exact SQL. Do not execute every `.sql` recursively.
