# Frontend workspace

## Demo repair: upload receipt transport (2026-12-01)

The proxy accepts the exact authenticated GET
`/api/v2/files/receipts/{UUID}` route. It forwards
`X-Upload-Operation-Id` only for POST `/api/v2/files`; the value is not a URL
credential or permission to read another account's file. Existing same-origin,
authorization, body limits and no-store behavior remain in force. Run
`node --test frontend/dev-server.test.mjs` for transport regressions; actual
receipt/database recovery is checked separately on the integrated source.

## Private HTTPS gateway origin

The development proxy accepts loopback HTTP by default. For a private HTTPS gateway, pass `trustedHttpsOrigin` to `createDevServer`. The container gateway reads optional `NU_TRUSTED_HTTPS_ORIGIN` at startup and passes it to the proxy. Set one canonical HTTPS origin such as `https://private-demo.example.invalid`. An optional root slash is accepted. Use a lowercase hostname and omit the default HTTPS port. Wildcards, credentials, paths other than `/`, query strings, fragments and ambiguous spellings fail startup. Keep the actual value in the external runtime configuration.

Private HTTPS requests must supply the configured `Host` exactly. GET and HEAD may omit `Origin`. Other methods require the exact HTTPS `Origin`, and a supplied `Origin` must always match. Forwarded headers do not establish either value. The gateway must terminate TLS, preserve the request Host and Origin, and control access to its private listener. The existing proxy still enforces its API route, header, body and cookie rules.

Run `node --test frontend/dev-server.test.mjs` from the repository root for the proxy boundary checks.

## R3 account transport integration

The loopback proxy admits the exact profile and assisted-recovery routes in [the account contract](../docs/dev/demo-journey/ACCOUNT_CONTRACT_R3.md). Canonical UUID receipt paths are checked; account query parameters are rejected. `X-Account-Recovery` is forwarded only for the exact reset and recovery-receipt routes, never stored in a URL. Existing bearer and no-store behavior is retained. Request cookies remain excluded. Only a successful reset may propagate an empty, `Max-Age=0`, same-host `refresh_token` deletion; unrelated cookies and new cookie values are discarded. Generic login/refresh cookie integration is unchanged.

Run `node --test frontend/dev-server.test.mjs` from the repository root for the exact-route/header/cookie-deletion and existing proxy regressions. These transport tests do not replace actual browser/API/native database acceptance.

## Full journey candidate — 2026-11-03

This candidate uses the [journey contract](../docs/dev/demo-journey/API_CONTRACT.md). The loopback proxy allows only the reviewed operations GET/POST paths and forwards scoped Guest challenge, booking grant and anonymous application recovery headers. It retains no-store responses, bounded bodies, same-origin checks and unknown-write handling. It does not retry writes. Run `node --test frontend/dev-server.test.mjs` from the repository root after proxy changes.

Use the run-owned frontend5211 → proxy5212 → backend8031 → native PostgreSQL5441 configuration from the external task handoff. Existing5205/5206/8028 services are historical and remain separate. Credentials, recovery capabilities and private documents must never enter build artifacts or logs. Author checks and native/browser acceptance are separate gates; consult the current task before claiming release readiness.

## Phase 2 isolated candidate — 2026-11-02

The current branch extends the existing [React application](rose-pulse-react/README.md); it does not replace `live/`. Follow the [Phase 2 task](../docs/dev/tasks/FE-BE-ROSE-PHASE2-20261102.md), [additive API contract](../docs/dev/phase2/API_CONTRACT.md) and [W8 admission decisions](../docs/dev/phase2/W8-ADMISSION.md). PR56 is stacked on PR55 and depends on the separate Backend PR57. Prior acceptance below remains bound to its historical commits.

For this candidate, run `npm ci`, `npm test` and `npm run build` under `frontend/rose-pulse-react`; production PWA verification uses `npm run preview` on **127.0.0.1:5205**. Start the existing proxy with `PORT=5206`, `BACKEND_URL=http://127.0.0.1:8028` and an absolute dedicated `UPLOAD_DIR`. Exact v2 routes are allowlisted; neither arbitrary API paths nor cookie forwarding are enabled. The matching Backend uses a dedicated native PostgreSQL database, not the original Demo DB. Do not point this frontend at an unverified older backend or substitute mock data after API failure.

English/Malay resources and a synthetic-only IndexedDB workspace are part of this candidate. Production privacy approval, qualified translation review and physical iPhone testing are separate gates. Offline requires the built public Service Worker shell to have loaded online first; Vite dev mode does not prove disconnected reload. Keep the existing Phase1 services on5201/5202/8026/5437 separate. Local launchers and credentials are outside Git.

The following sections preserve earlier source-qualified history and are not the startup instructions or acceptance verdict for this Phase2 branch.

## ROSE PULSE React V2 — 2026-11-02

The new [React application](rose-pulse-react/README.md) is an isolated Vite workspace at `frontend/rose-pulse-react/`. It imports the reviewed legacy API, Session and write controllers while providing responsive ROSE PULSE components. Legacy `live/` remains available for regression. See the [source/ownership/acceptance task](../docs/dev/tasks/FE-ROSE-PULSE-V2-20261102.md) and CURRENT for the bounded validation status.

Run `npm ci`, `npm test` and `npm run build` from that workspace. `npm run dev` binds127.0.0.1:5201 and forwards `/api/v1` and `/uploads` to the existing safe proxy on5202. Run that proxy with `PORT=5202`, `BACKEND_URL=http://127.0.0.1:8026`, and `UPLOAD_DIR` set to the dedicated backend upload directory. Never substitute a mock server when the real API fails. The local run's Start/Stop/Status/Open scripts preserve persistent settings outside Git.

## Repaired PR38 successor candidate — 2026-10-27 (current)

The [current repair task](../docs/dev/tasks/BE-FE-DEMO-READINESS-20261027.md) restores the real existing ROSE pages through the repaired inherited Backend. Only API read acceptance of `offline` and safe registration409 rejection mapping changed in Frontend; Session, proxy, routes, forms and styling remain. True UI search/detail/image/Reload/Edit/User+Guest/own read/Approve/Cancel+promotion passed. Refresh events retains keyword; a full page reload resets the search under the existing behavior.

Use this branch's separate candidate with PORT=5197, BACKEND_URL=http://127.0.0.1:8024 and UPLOAD_DIR set to its dedicated runtime/uploads. Backend local storage uses relative uploads from its separate runtime cwd. Candidate launchers are in `E:\NU_Local_Environment_20261014\demo-readiness\20261027-141421`. They never pull, seed or migrate. The prior5196 candidate is unchanged. Frontend239 checks are unit/controller/DOM/proxy evidence, separate from real Chrome/PostgreSQL. Cookie refresh/server logout transport remains unintegrated; existing local Logout is retained.

All older candidate and security claims below are historical and version-qualified; consult CURRENT for this new branch's bounded status.

## Austin dev candidate integration — 2026-10-27 (current)

**Partial live integration, with Backend blockers.** See the [current task](../docs/dev/tasks/FE-AUSTIN-DEV-INTEGRATION-20261027.md). This supersedes the earlier detached UI_ONLY restriction for this increment. Austin Backend is `480460b4a2b0902bb8256be02bc7c8d8f13ac6ee`; do not substitute PR #39. Existing Signup/Login/Guest/navigation remain, with new [My registrations](live/my-registrations.html), [Registration review](live/organizer-registrations.html), [Edit](live/edit-event.html) and optional Create image upload.

Own GET/Reload, pending cancellation readback, organizer list/detail and upload/Create were demonstrated. Events list/detail/search, Edit saving, Approve/refill and Offline remain blocked by real Backend500. Do not interpret the candidate as a complete working Demo. Only numeric event references are shown when no trustworthy public_id mapping is available. Guest own read/cancel is not offered.

Start the existing development server with PORT=5196, BACKEND_URL=http://127.0.0.1:8023 and optional absolute UPLOAD_DIR pointing only to the dedicated runtime uploads directory. The matching Backend uses STORAGE_PROVIDER=local and relative UPLOAD_DIR=uploads with an isolated runtime cwd. Never map the Backend root or an old Demo directory. Raster uploads are capped at900 KiB; multipart remains below the1 MiB proxy limit. Exact Event PATCH is allowlisted; uploads are read-only raster GET/HEAD with containment checks. This is development-only serving. Bearer Login/local Logout remain; Cookie refresh and server logout have not been integrated.

Use the repo-external candidate Start/Stop/Status/Open in run20261027-100514. The original main launcher stays unchanged because core browsing fails. Runtime configuration and credentials stay outside Git. Node237/237 PASS is unit/controller/DOM/proxy evidence; native successes, Backend failures, tool capture failures and NOT_RUN scopes are recorded separately in the task. The historical sections below retain their original dates and claims.

## Booking lifecycle UI preparation — 2026-10-26

**UI preparation only. Live integration is BLOCKED by the backend admission gate.** [booking-state-view.mjs](live/booking-state-view.mjs) is detached and is not imported by live pages. It maps pending/approved/waiting/rejected/cancelled to distinct fixed text; missing/unknown status is Unknown. Quota remains Unavailable even when component fixtures contain capacity settings or unverified aggregates. There are no actions, network, storage or API validation.

Explicit-fixture [component tests](live/tests/booking-state-view.test.mjs) pass10/10; full frontend171/171 PASS. From the repo root use `node --test frontend/live/tests/booking-state-view.test.mjs`. A component harness can inspect the returned node with a supplied DOM; there is no new browser page or live Demo route. See the [current task](../docs/dev/tasks/FE-BOOKING-LIFECYCLE-20261026.md) and [Developer test matrix](../docs/dev/TEST_PLAN.md). Current dev contains merged PRs #27–30; older stack/runtime instructions below remain historical.

READY Backend=null. Self-read/cancel/refill/quota and any organizer Approve remain BLOCKED pending Astra's verified full pairing. Existing development launchers and manual Demo version were not switched.

**Current slice:** public event browsing/search/detail, Signup, Login, organizer-only Create Event and explicit Guest or authenticated-user online applications, using vanilla HTML/CSS/ES modules in [live/](live/index.html). Owner: Benjamin. The branch-qualified [Guest task](../docs/dev/tasks/FE-GUEST-REGISTRATION-20261020.md), [Signup task](../docs/dev/tasks/FE-USER-SIGNUP-20261020.md), [W7 task](../docs/dev/tasks/FE-W7-BROWSE-REGISTRATION-20261020.md) and [CURRENT](../docs/dev/CURRENT.md) identify source versions, validation and gaps. This is not a full registration centre or ROSE Dashboard.

## Explicit Guest application (2026-10-20)

From an event's existing application page, choose **Continue as guest** or **Log in / Create account**. Guest does not create an account or log in. The existing form stays disabled until initialization, event validation and identity checking finish, and uses a non-network native fallback. Existing or failed identities must explicitly log out before choosing Guest; organizer/leader accounts are never silently treated as Guest.

The separate Guest API method sends the existing registration payload without Authorization and accepts only201 for the selected event, with an explicit null actor and online/pending receipt. Signed-in users keep the existing fresh-profile/token/ownership checks. Submission/success/uncertain locks and Session revision checks protect against duplicate submits or misattributed receipts. No personal form or receipt is stored in browser storage. Pending does not confirm a place; this page cannot retrieve the receipt after leaving or reloading. Keep the reference and contact the organiser.

The bounded author run used new frontend5192 → existing Backend8017, verified served bytes and separate Backend `d2f924bc6d7fb73e4c54da6fa0d73fd7ea8639a0`. It passed161 Node checks,12 real UI/API checks and16 READ ONLY DB checks, with exactly1 Signup user,1 event and2 successful applications/Participants. This is author evidence; complete native E2E/Security/UAT remain NOT_RUN. See the [Guest task](../docs/dev/tasks/FE-GUEST-REGISTRATION-20261020.md). Dev still lacks that separate Backend dependency; merging Frontend code alone does not supply full runtime conditions. The older recorded Demo is unchanged and does not show Guest.

Intended anonymous Guest is supported. Invalid-token fallback, National ID ownership, backend organizer enforcement, privileged public Signup, own/Guest retrieval and bootstrap/migration gaps remain unresolved. No Backend or policy fix is implied.

## Preserved Signup increment and local integration

[Create account](live/signup.html) sends only `username` and `password` to public `POST /api/v1/users`, without a token or role. Only a valid HTTP201 ordinary-user response with matching username, ULID and timestamps shows success; a response containing password/hash fields is rejected. Signup does not log in automatically. The successful form stays disabled and clears its password; choose the existing Login to verify the same account through `/users/me`.

Username is 3–20 Unicode code points and password at least six, without trimming, case changes or normalization. The UI also limits passwords to 72 UTF-8 bytes for compatibility with the current bcrypt implementation. This is a frontend compatibility guard, not a backend schema maximum or a backend fix. The Login input's UTF-16 `maxlength` was removed so it can accept valid Unicode usernames created here; Session is unchanged.

The exact duplicate400 and schema422 are bounded rejection states. Possible committed writes with network/timeout/server/unexpected response failures lock the form with an uncertain result and no resend. No participant/profile/password is saved in browser storage. Valid selected-event intent is carried through Signup back to the existing Login, using the existing public-ID helper only.

This is a stacked increment: while PR #27 is OPEN, Signup is based on `dev_fe_w7_browse_registration@6ab9d531582b9528ded977f48b8c158403f8b8ce`. Austin's separate fixed backend remains required. Preserve the existing W7 frontend5188/backend8017; from the Signup worktree use a free loopback port:

```powershell
$env:PORT = '5189'
$env:BACKEND_URL = 'http://127.0.0.1:8017'
node frontend/dev-server.mjs
```

Open `http://127.0.0.1:5189/live/signup.html`. No install/build/proxy change is needed. Native Signup201, manual Login/Profile match and duplicate400 were exercised with one new synthetic ordinary account; the navigation-response-body harness failure and same-account continuation are separately retained in the task. Public backend Signup still accepts caller-selected privileged roles: omitting role in this UI does not fix that vulnerability. No full Issue #25, Security or UAT acceptance is claimed.

## W7 backend dependency and local integration

W7 targets frontend base `dev` at `a47ff7d92f296ebd0604a1df98daf0b8111829b3` and Austin's separate backend `dev_be_registrations` at **`d2f924bc6d7fb73e4c54da6fa0d73fd7ea8639a0`**. That backend is not yet in dev. Use its already running, isolated native PostgreSQL service for the W7 flow; do not merge its branch into this frontend PR or apply its schema to an existing Demo database. The generic older setup below remains historical and is not a passing W7 bootstrap/migration procedure: the dependency's bootstrap still writes an incompatible uppercase status.

The stage-2 frontend uses a separate loopback port, preserving other running checkouts:

```powershell
$env:PORT = '5188'
$env:BACKEND_URL = 'http://127.0.0.1:8017'
node frontend/dev-server.mjs
```

Open `http://127.0.0.1:5188/live/`. Search uses the server's title/overview `keyword`, keeps it across pagination/refresh and resets page one on a new search. **View event → Apply for this event** keeps a validated public ID through Login, with no arbitrary redirect destination. Both lowercase backend statuses and the historical `ACTIVE` badge are supported without changing the value displayed.

The online form re-verifies the participant through `/users/me` immediately before its single POST. It checks the response event/user attribution, `online` channel and `pending` status. A pending receipt is not a confirmed place. Income is a free-text code, with no invented options or eligibility rules; optional medical information is not collected. Use synthetic data for this local demonstration.

The receipt exists only on that page. There is **no own-registration GET** in this backend; reload does not retrieve it. No participant/profile/receipt is saved in browser storage. Unknown write results lock this form against resend; ask the organiser to reconcile them. Frontend Login gating does not repair optional backend auth, public signup roles or participant ownership.

Limited browser verification is opt-in, needs external Playwright/Chrome and restricted synthetic fixture JSON paths. `W7_ACCOUNTS_FILE` has `ordinary`/`organizer` credentials; `W7_PARTICIPANT_FILE` has the flat participant schema. Never pass secret values in command arguments. Set `APP_URL`, `W7_RUN_ID`, `EVIDENCE_DIR` (outside the checkout), `PLAYWRIGHT_MODULE` and `BROWSER_EXECUTABLE`, then run `node tests/e2e/w7_browser.mjs --allow-synthetic-writes`. It prepares three different events through the existing Create Event UI and applies with the same ordinary participant; three is this test arrangement, not an Austin requirement. Existing fixture evidence causes it to refuse blind write reruns. Five separately labelled intercepted UI cases are not native backend PASS. See the task for exact results and handoff limitations.

## Run the live frontend

Follow [backend setup](../backend/README.md) to initialize synthetic data and start FastAPI on `127.0.0.1:8000`. Then, from the repository root with Node.js installed:

```bash
node frontend/dev-server.mjs
```

Open `http://127.0.0.1:5173/live/`. No npm install or build is required for the app or development server. The browser uses relative `/api/v1/` URLs; the server proxies them to the loopback backend. It binds only `127.0.0.1`, rejects cross-site origins and does not serve private dotfiles. This is a local development server, not a deployment server.

Optional variables: `PORT` changes the frontend port; `BACKEND_URL` changes the loopback HTTP API origin. Example in PowerShell:

```powershell
$env:PORT = "5173"
$env:BACKEND_URL = "http://127.0.0.1:8000"
node frontend/dev-server.mjs
```

Stop with Ctrl+C. Opening HTML using `file://` cannot provide the same-origin API proxy.

## Implemented behavior

- Public event cards, total count, first/previous/next/last navigation, page-size selection and page jump. Dates use the viewer's browser timezone, stated on screen.
- Loading, empty, malformed response, timeout and server/network errors. Failed requests never switch silently to Mock.
- JSON Login followed by authenticated `/users/me`; incorrect credentials remain visible. Identity is verified on reload before it appears.
- Only the bearer token is kept in tab-scoped `sessionStorage`, never the password/profile. If storage is unavailable, Login works only on that page and explains that navigation ends the session.
- Logout clears the local token; history-cache restoration reloads and checks the session. The backend has no revocation endpoint; existing tokens remain valid until expiry. Production/shared-device session policy requires review.
- No inferred remaining places or coordinator permissions. Event status comes from the API; Signup has only username/password and no role selection.

## Create Event

After Login and `/users/me` verification as **organizer**, choose **Create event**. The form at `/live/create-event.html` accepts title, optional overview, location, local start/end times and two non-negative quotas. Browser timezone is shown; dates are converted to ISO instants. Only a valid HTTP 201 response shows the server title/public ID. **Back to events** opens the existing first page and fetches server data again.

Anonymous visitors can still browse Events. Only `session.user.role === 'organizer'` sees the Create event entry and can submit through this frontend. An authenticated user/leader/missing or unknown role has no entry; directly opening the page keeps the form disabled and displays **Organizer account required.** Unverified/logged-out visitors retain the Login prompt. The DOM submit handler and controller independently reject non-organizers; logout or an identity/role change prevents further submission and hides late success. Username is never used as a permission rule. See the [role-guard task](../docs/dev/tasks/FE-CREATE-EVENT-ROLE-GUARD-20261020.md).

This is a frontend restriction only. The fixed backend still authenticates `POST /api/v1/events` without enforcing organizer and still accepts caller-selected privileged roles on public Signup. Neither authorization gap is repaired or tested with bypass writes in this change. Session storage/Login, API contracts, Signup, registration, dependencies and backend source remain unchanged. Author checks are separate from local Astra's independent acceptance.

Cancel performs no write. Logout disables submission immediately. Unknown POST outcomes are never retried automatically; check Events before attempting another creation. At the earlier cloud checkpoint this form's native UI/API/PostgreSQL checks were BLOCKED / NOT_RUN. W7 stage 2 now separately exercised three creations through this UI and native DB mapping, including the Login/quota/double-submit regressions described in the task; historical PR #3 API evidence is not reused as proof. DB restart and independent stage-3 acceptance remain NOT_RUN.

## Signup follow-up (2026-10-20)

Signup starts with a disabled fieldset and a non-network `method="dialog"` fallback. Its JSON submit handler and password-toggle handler must both initialize before the fields become usable. Disabled JavaScript, a failed module or interrupted initialization leave the form locked. Whitespace-only usernames are rejected before POST; valid usernames retain their exact case, spaces and Unicode. Successful Signup requires a string canonical ULID before format validation; malformed HTTP201 responses remain uncertain and locked against resend.

The follow-up author run has 119/119 frontend tests and three separately controlled Chrome privacy cases passing. The pre-fix failures are retained outside the repository. These are unit/component/proxy and controlled-browser evidence, not native Signup acceptance or Security/UAT approval. Native Signup/Login will be exercised once in the downstream Guest run, without creating another account for this parent revision.

## Checks

From the repository root:

```bash
node --test frontend/dev-server.test.mjs frontend/live/tests/*.test.mjs
```

Use [E2E instructions](../tests/e2e/README.md) for HTTP/browser checks. Browser tests require Playwright installed separately and a browser binary. Fault injection is reported separately from real API calls. The app itself has no third-party JavaScript dependencies.

## Preserved demos and history

[index.html](index.html) preserves demo navigation and adds the live-app link. [Version history](mock/README.md), [v1.2.0 modular mock](mock/v1.2.0/README.md) and [v1.2.1 English demo](mock/v1.2.1/README.md) remain unchanged. The full v1.2.1 engineering archive is still unimported; this slice is new code against inspected backend source.

To serve historical repository-root URLs exactly as before:

```bash
python -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080/frontend/`. This historical static server does not proxy APIs; use port 5173 for the live slice.

The frozen [v1.2.1 source](../docs/dev/evidence/LOG_DOCX_20261012/ROSE_DEMO_English_v1.2.1_SOURCE.html) retains SHA256 `3949160d0317c2b32ceadb00adca263db507f55c5577cb7ed4aa05e48cd8292e`. Original v1.2.0 modules/tests remain intact. Historical role selection is not authentication.

### PR #4 acceptance update (38557951101-1)

Quota inputs and payload validation enforce `0..2147483647`, matching the existing database integer fields. Native UI acceptance on GitHub-hosted Windows: **FAIL**. This supersedes the earlier cloud-only pending status for the tested source; it does not claim execution on the user local machine. [Run evidence](../docs/dev/evidence/FE-CREATE-EVENT-NATIVE-20261014/38557951101-1/README.md). No merge or deployment.

### PR #4 acceptance update (38558483277-1)

Quota inputs and payload validation enforce `0..2147483647`, matching the existing database integer fields. Native UI acceptance on GitHub-hosted Windows: **PASS**. This supersedes the earlier cloud-only pending status for the tested source; it does not claim execution on the user local machine. [Run evidence](../docs/dev/evidence/FE-CREATE-EVENT-NATIVE-20261014/38558483277-1/README.md). No merge or deployment.
