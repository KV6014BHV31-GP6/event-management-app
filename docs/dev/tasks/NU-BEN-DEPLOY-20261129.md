# NU Ben product deployment, 2026-11-29

Status: working-baseline. Release verification is recorded separately from document approval.

## Goal and current authorization

Publish Benjamin's completed registration and document changes to the existing ROSE PULSE website. The Owner explicitly authorized PR merge and online deployment on 2026-11-29 and asked for a clear English PR. This replaces the earlier instruction to keep the new product isolated for this release only. Film production is a separate workstream.

Repository: `KV6014BHV31-GP6/event-management-app`.
Release branch: `deploy/nu-ben-20261129`.
Product baseline: `202ad3bc2a47e81dc7c5170984e4b207ab910708`.
Observed target before release: `dev_demo@9f901943ce9001caa3fc3041c95782f614ac68f7`.
Existing website: https://rosepulse.up.railway.app/

The new branch preserves both histories. Do not reset, clean, force-push, delete branches, replace another writer's files or change repository protection.

## What this release contains

The product baseline includes role-specific navigation, direct application detail viewing, clearer supporting-document selection and errors, Pending status wording, organizer approval and capacity decisions, correct optional-income display, referral attribution, and durable assisted offline attachments with controlled retry.

These changes relate to `SP-FEATURES-20261012:P-02`, `SP-FEATURES-20261012:L-02`, `SP-FEATURES-20261012:A-02` and `SP-FEATURES-20261012:A-03`. These references describe scope, not complete acceptance of every feature in the source catalogue.

The web deployment needs one additional compatibility step: create the missing `phase2_offline_documents` table and its small durable operation-receipt ledger on the existing synthetic staging database. The new guarded operation must leave existing accounts, events, registrations, uploads and receipts unchanged. The original development-only migration remains development-only. Do not switch the live database to development mode.

The Railway project, staging environment, web service, PostgreSQL service, HTTPS domain and mounted volumes remain the same. Activate only the reviewed staging operation. Keep build identity, source pin and `NU_PRODUCT_SOURCE_SHA` consistent.

## Ownership and allowed changes

- Product implementation remains the frozen baseline.
- The native deployment author owns `deploy/railway/` migration wiring and its focused tests.
- The release documentation writer owns this task, the current-status successor and document-register metadata.
- The coordinator owns commit, push, PR, merge, Railway configuration and public verification.

New retained product, test, film and harness source receives explicit working-baseline registration. Registering a file does not approve its behavior or certify a completed film. Preserve existing statuses and revision history. Refresh fingerprints only after the reviewed edits are final.

## Evidence and release checks

Prior same-version evidence for product `202ad3bc`: frontend 444/444, proxy 19/19, 22/22 normal integration case groups and one separate controlled online/assisted duplicate-registration observation. These are prior local technical results. They are not a fresh run or a full hosting, physical-device or user-study certificate.

Before merge, review the exact candidate and complete the required source, frontend, native browser, package and downloaded-package checks in `demo-journey.yml`. Run focused migration checks, including first application, repeat application, wrong-target refusal, unchanged existing records and rollback on failure, on an isolated PostgreSQL database. Preserve failed receipts.

After merge, read back the merged SHA and deploy that exact source. Railway builds with presenter controls off, so validate the actual public build rather than treating the normal CI bundle as identical. Verify the exact source SHA in the Railway deployment record and match the served public asset hashes or build markers. The existing gateway denies `/nu-source.json`; do not widen that endpoint for this release. Check readiness, public event reads, authentication boundaries and the new document path. Use bounded synthetic test records only.

The release evidence must identify the candidate, CI run, merge commit, Railway deployment, timestamps and actual public checks. This task file is not proof that deployment has happened.

## Recovery and remaining work

Retain the previous deployment ID, source configuration and both volumes. Restore the previous web image with its matching `NU_PRODUCT_SOURCE_SHA` only after verifying that the new client has reached no user and no offline attachment has committed.

If either event may have occurred, preserve browser storage, PostgreSQL and both volumes. Recover with a corrected build that reads IndexedDB v2 and database-backed attachment bytes stored with `offline:` file keys. An empty attachment table does not prove that no browser has upgraded. Do not clear or downgrade browser storage, drop the additive table or receipt ledger, or restore a whole database snapshot over later writes.

Physical iPhone file/camera checks, a new human trial, the final 75-second film, its complete audiovisual review and the full official MLO1 rubric remain outside this deployment's completed claims. Existing informal peer feedback remains informal feedback.

See [Railway runbook](../../../deploy/railway/README.md) and [current status](../CURRENT.md).
