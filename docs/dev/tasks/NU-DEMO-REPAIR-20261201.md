# NU Demo-first repair and existing-service release

Status: working-baseline candidate. Source: `USER-DEMO-REPAIR-20261201`.
Baseline: `56b6c10b5213002e6d934bd526784ff1ddb7da41`.

## Goal and ownership

The Owner requested completion and deployment of the previously audited
50 technical and 100 UI/UX items, prioritizing a coherent filmed Demo. Native
Codex `gpt-6.2-sol` handles backend and offline/documents; native
`gpt-6.2-astra` handles the main journey and shell/visuals. Each worker has a
separate worktree and one primary writer per file. Root integrates released
commits, resolves shared interfaces, reviews, validates and deploys.

Canonical audit IDs and the complete per-item results remain in the external
task report. They are task-specific findings, not replacements for either
source-qualified feature namespace or the original 40 acceptance IDs.

## Intended behavior

- Organizer creation opens the managed workflow and keeps the selected event.
  Editing respects the event's actual legacy/managed capability.
- Member, verified guest, assigned leader and organizer views retain the exact
  authorized application and event. Pending, approval, waitlist, offer and arrival
  remain different server states.
- Contact-only corrections retain a place; changed attachments on an approved
  or waiting application require explicit re-review confirmation. Existing files
  and correction notes remain visible to authorized actors.
- Uploads use a stable operation ID and owned receipt lookup after an uncertain
  result. The public proxy permits only the exact new receipt route and forwards
  the operation header only for the upload operation.
- Event-zone inputs, cutoffs, check-in windows and readable quota meanings use
  the actual workflow. Internal simulated messages remain clearly identified.
- Offline drafts, uploaded files and attendance intentions retain their original
  identity until reconciliation. Reconnecting does not automatically submit work.
- Responsive navigation, form feedback, document viewing, bilingual labels and
  application readback support a clear recording sequence.
- Repeating a take uses isolated synthetic cases through
  [the retake fixture](../NU_DEMO_RETAKE_FIXTURE.md), preserving prior outcomes.

## Validation and release

Use a clean fixed source for the source/privacy/register checks, frontend and
backend regressions, proxy and Railway guards. The required
`demo-journey.yml` workflow retains source, frontend, native_browser, package
and verify_download jobs. A static fixture or test double must not be described
as live browser/API/PostgreSQL acceptance.

The independent local runtime uses a new database and loopback ports distinct
from existing runs. Read back the same online and offline registration through
the visible organizer/participant/leader sequence, authenticated document bytes
and final server status. Exercise upload receipt recovery on native PostgreSQL.
Check the final public profile with `VITE_DEMO_PROFILE=synthetic` and
`VITE_DEMO_PRESENTER=off`; presenter fault controls belong to an isolated rehearsal.

Merge only the reviewed candidate after required checks. Stage the exact merged
source and `NU_PRODUCT_SOURCE_SHA` on the existing Railway web service, inspect
the staged changes, deploy and read the actual SUCCESS/source/health/assets.
Compare the original synthetic accounts, event/registration IDs and private-file
hashes after deployment. The task's external release binding records actual
SHAs, CI/PR/deployment URLs and verification limitations.

No data reset, old-client downgrade, new medical policy, real participant data,
paid plan change or external SMS delivery is part of this task. Earlier task-only
permission limits do not supersede the Owner's current explicit deployment request.
