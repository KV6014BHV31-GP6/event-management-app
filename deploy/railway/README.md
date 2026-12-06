# NU synthetic staging release

The existing `NU ROSE PULSE Demo / staging / rose-pulse-web` service and
`https://rosepulse.up.railway.app` remain the release target. Preserve PostgreSQL,
its private network, both mounted volumes and the narrow healthcheck exception.

## Source identity

Build the full frontend/backend from the exact merged commit. Railway provides
`RAILWAY_GIT_COMMIT_SHA` as a Docker ARG; local controlled builds may supply
`NU_PRODUCT_SHA`. Missing/invalid identity fails the build. The same frontend build
writes `/nu-source.json`. The launcher requires `NU_PRODUCT_SOURCE_SHA` and any
provider commit identity to match that immutable file. Update the existing service's
fixed source pin and source variable together; redeploying the old build does not
publish a new release. Node receives neither DB credentials nor JWT/seed secrets.
The frontend is built with `VITE_DEMO_PROFILE=synthetic` to retain the existing
explicit synthetic offline draft/receipt tools. Backend `NU_DEMO_NAMESPACE=release_`
enables the existing synthetic Guest recovery challenge contract. No team account
is granted global owner access; `NU_DEMO_OWNER_IDS` is not populated by this release.

## Explicit content operation

`backend/scripts/staging_content.py --manifest deploy/railway/seed-assets/manifest.json`
is read-only by default. It requires the synthetic profile and non-superuser
`nu_staging` DB, checks the six current R4 source records and exact image hashes,
and serializes execution with a transaction advisory lock. `--apply` additionally
requires `NU_STAGING_CONTENT_OPERATION=nu-web-release-20261116-v1` and private
`NU_STAGING_ACCOUNTS_JSON` containing exactly the six role credentials. No default
password is in source. Existing accounts are never reset and foreign source-key
collisions stop the operation.

For this explicitly authorized first installation the launcher can perform that
same dry-run/apply operation before starting HTTP. It writes a restricted logical
snapshot to `/data/release-backups/nu-web-release-20261116-v1-before.json` before any
DB insert, then atomically commits users, events, assignments, images and a durable
`release-seed:nu-web-release-20261116-v1` receipt. Restart/lost acknowledgement reads
that same receipt and never recreates rows. Only public event images are associated
with the public image endpoint; supporting-document authorization is unchanged.
After public readback, remove the two seed variables. Keep `NU_INIT_EMPTY_DB=no`.

Manifest dates retain Figma's March/April 2027 dates. Timezone and synthetic
pool/window assumptions are disclosed in the manifest; they are not medical rules.
Event public IDs remain exactly21 characters, as required by the existing Web and
offline client contracts. They are deterministic hashes of the Figma source key.
The first local-only short-ID rehearsal is superseded; its original receipt must
refuse this changed manifest. Validate this revision in a fresh isolated database.
The two Organizers own distinct events. Leader1 is assigned the first three events;
Leader2 is intentionally unassigned there. Attendees retain the existing `user`
server enum. Guest needs no account. Normal password hashing/validation remain.

## Validation and rollback

Run `python deploy/railway/tests/entrypoint.test.py`,
`node --test deploy/railway/tests/gateway.test.mjs`, the focused backend tests,
the current native DB/API/Browser gates and hosted fixed-SHA CI. Verify the actual
public bundle and `/nu-source.json`, each login, event/image counts, permissions,
durable application/approval/cancellation and manual offline receipt recovery.

Before deployment retain the provider config, old deployment ID, manifest, seed
receipt and schema identity. Roll back only the web service to its previous build
and matching `NU_PRODUCT_SOURCE_SHA`; preserve DB, domain and volumes. These
changes require no schema migration and the new records use existing tables.
Do not restore the whole snapshot over newer legitimate writes. Investigate the
specific stable IDs and original receipt before any data repair. The restricted
snapshot is recovery evidence, not a public artifact.

## One-time Age/Income Group activation for existing synthetic staging

PR #70 changes NEW applications to a required age group and optional income
group. An existing nonempty Railway database still has the legacy DOB NOT NULL
columns and no lookup tables. Redeploying that code alone is not a migration:
the launcher refuses partial schema rather than guessing or clearing data.

The explicit staging successor is `registration_groups_staging.py`, invoked
by the launcher **only** when
`NU_STAGING_GROUPS_OPERATION=nu-staging-registration-groups-20261117-v1`.
It additionally checks the exact observed Railway project/environment/web
service IDs (source-pinned to this one-time operation), the private
`postgres17.railway.internal/nu_staging` connection endpoint, synthetic
profile, current non-superuser role, trusted HTTPS origin,
no empty-DB initialization, and original legacy tables.

The first invocation writes a private, mode-0600 **scoped legacy-column
snapshot** under the existing mounted upload volume
`/data/release-backups/registration-groups-20261117-before.json` with
a SHA-256 readback. It is NOT a full PostgreSQL or provider-volume backup.
The migration then takes short database locks, creates the two Austin lookup
tables, adds nullable age FK, makes legacy DOB columns nullable without
changing historical rows, and records a durable operation ID plus the backup's SHA-256 digest in the same
transaction. The code fails closed on wrong Railway target, unknown schema,
pre-existing reference taxonomy, changed legacy counts or missing backup.
Receipt-proven repeats recompute and verify the stored backup digest/schema
before proceeding; they do not reinsert any records.

Only the isolated **synthetic staging environment** installs five explicitly
labelled demo age groups and three illustrative income groups. These are
not teacher, NGO or medical eligibility policy and must not be used to infer
real-world qualification; Income remains optional. Backend still validates
codes on every NEW registration. Historical DOB and free-text income are
retained. Do not run the original development-only migration against staging
or set ENVIRONMENT=development to bypass its guard.

Release requires a fresh fixed-SHA build, mandatory CI, isolated PostgreSQL
rehearsal, readback of the exact Railway source identity and private database
volumes, then public dropdown and one bounded synthetic transaction. Previous
Web deployment and both volumes are retained. Roll back the Web image only
before new no-DOB registration records are accepted; after that, retain the
additive schema and fix forward rather than force NOT NULL or erase history.
Uninstalling or leaving the trigger blank makes future startup refuse an
incomplete schema, rather than installing a hidden default.

## Self-reported income groups for synthetic staging, 2026-12-06

Stage `NU_STAGING_INCOME_OPERATION=nu-staging-income-self-report-20261206-v1`
on the existing `rose-pulse-web` service together with the exact source pins.
The startup operation runs after database verification and requires the
original registration-group migration receipt, the five exact existing age
groups and the three original active income categories. It inserts the three
active income codes and labels `B40`, `M40` and `T20` in one transaction and
records a separate receipt. It refuses unexpected lookups or collisions and
verifies the exact rows on repeat runs. It preserves prior lookups, receipts
and registration data so historical records and saved offline applications
keep their original classifications. Income stays optional and self-reported.
The application uses no income thresholds or eligibility decisions here.

Check `NU self-reported income staging: APPLIED` or `ALREADY_APPLIED` in
startup logs and verify the three options in the public new-registration
journey. If startup fails, inspect the scoped receipt and lookup state before
retrying. For web recovery follow the exact source pin procedure and preserve
the additive lookup rows and receipts, including any values already used in
new registrations.

## Ben offline documents release, 2026-11-29

This authorized release publishes the frozen Ben product plus an additive
compatibility operation for the existing synthetic staging database. Keep the
same Railway project, staging environment, web and PostgreSQL services, domain
and mounted volumes. Keep `ENVIRONMENT=production`, `NU_DEMO_PROFILE=synthetic`
and `NU_INIT_EMPTY_DB=no`.

The launcher invokes `offline_documents_staging.py` only when
`NU_STAGING_OFFLINE_DOCUMENTS_OPERATION=nu-staging-offline-documents-20261129-v1`.
The operation creates `phase2_offline_documents` and the small durable receipt
ledger `nu_offline_document_schema_migrations` in one transaction. It must not
rewrite existing accounts, events, registrations, files or receipts. It checks
the exact staging target and private database endpoint. The migration runs as
the existing non-superuser `nu_app` role; keep the database's existing ownership.
The original development-only migration remains development-only.

Before release, complete the focused PostgreSQL rehearsal and exact-candidate CI.
Record first application, repeat application, wrong-target checks, preservation
of existing records and rollback on failure. Test evidence is recorded separately;
this runbook does not state those checks have passed. A repeat must verify both
the operation receipt and the expected table schema without adding duplicate rows.

Deploy the exact merged SHA. Update the Railway source pin and
`NU_PRODUCT_SOURCE_SHA` together. Read the SHA from the provider deployment record
and verify the served public asset hashes or build markers, readiness, role
boundaries and document behavior. The gateway continues to deny `/nu-source.json`;
no additional public endpoint is required. Validate the actual hosted build,
which has presenter controls disabled.

Retain the previous deployment ID, source settings and both volumes. For this
Ben release, the following recovery limits take precedence over earlier rollback
guidance. Restore the previous web image and its matching `NU_PRODUCT_SOURCE_SHA`
only after verifying that the new client has reached no user and no offline
attachment has committed.

If any user may have received the new client, or any offline attachment may have
committed, preserve browser storage, PostgreSQL and both volumes. Deploy a
corrected build that can read IndexedDB v2 and database-backed attachment bytes
stored with `offline:` file keys. An empty attachment table cannot prove that no
browser has upgraded. Do not clear or downgrade browser storage, drop the additive
table or receipt ledger, or restore a whole database snapshot over later writes.
After a verified migration, the explicit trigger may be removed; the installed
schema remains.
