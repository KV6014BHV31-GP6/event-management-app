# ROSE PULSE isolated evaluation on beeawa-46

The controller supplies one full frozen Git SHA available in this checkout. Each runtime extracts its product source from that commit, builds React and initializes an empty PostgreSQL database under `.nu-ben-evidence/evaluation/runs/`. The worker evidence directory, screenshots, private fixture file and PostgreSQL cluster stay outside Git.

## Run

In the first PowerShell terminal, from this repository root, set `$candidate` to the full product commit selected by the controller.

```powershell
D:/Python312/python.exe -B scripts/nu_ben_20261128/runtime.py $candidate
```

Wait for “API, DB-backed proxy and served production assets verified”. PostgreSQL on 127.0.0.1 port 5459 serves only `nu_ben_eval_20261128_test` for application traffic. The backend listens on 8759 and the product frontend proxy on 8758. The launcher rejects occupied ports. It uses PostgreSQL 17 from the existing NU runtime, the existing Python application environment and the release frontend dependency directory. The package lock must match the frozen checkout. All build writes land inside the run. The proxy serves the newly built public shell and forwards product API requests. Scheduled notifications are disabled.

Use a second terminal from the same worktree.

```powershell
& E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe -B scripts/nu_ben_20261128/evaluate.py $candidate all
$run = (Get-Content -Raw .nu-ben-evidence/evaluation/active.json | ConvertFrom-Json).run
D:/Python312/python.exe -B scripts/nu_ben_20261128/report.py $run $candidate --candidate
```

For an independently supervised controller, run only the evaluator. Pass the full SHA from its frozen-candidate record and a separate acceptance directory. The evaluator checks the active run, served bundle hashes, OpenAPI hash, pool listeners and SQL database identity. Browser traffic and application operations use the frontend proxy. Each named attempt records the harness revision and script hashes.

```powershell
& E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe -B scripts/nu_ben_20261128/evaluate.py $candidate all --runtime-root E:/NU_BEN_EXEC_20261128/integration --evidence .nu-ben-evidence/acceptance
```

Each case issues uniquely identified operations against new synthetic events or reads a named preceding fixture. Each attempt writes its own directory. A nonzero exit indicates a failure or a recorded coverage gap. An uncertain operation requires inspection of the existing attempt, receipt and database before any further action. Running a case again creates a new experiment. To repeat one case, replace `all` with its name below.

| Case | Evidence |
| --- | --- |
| `branches` | Separate open and full fixtures, attached Sample B, Pending review, owning and unrelated accounts, saved eligible decision, pool counts, own GET and SQL |
| `reviewer` | A separate event owned by the second organizer, authorized byte readback and cross-event refusal |
| `duplicate` | Same synthetic identity, assisted batch and online operation with distinct IDs, two available online places, both pools and persisted row count |
| `race` | Two distinct applicants and concurrent organizer approvals on a one-place event |
| `browser`, `browser-full` | Actual participant file replacement, submit, Pending reference, selected organizer detail position/focus, file download, authorized decision, participant reload and SQL |
| `lost-ack` | Browser request forwarded to the real server, its successful response deliberately withheld, original receipt recovered by GET, one registration and file association |
| `peer-detail` | Phone and desktop viewports open a known row in the actual list. The test checks the reference position, detail focus, document download hash and restored focus after Back. |
| `offline_sandbox`, `offline_bundled` | Assigned leader, disconnected capture, full browser process restart, draft identity, automatic reconnect traffic, manual batch recovery and organizer byte readback. A cold navigation failure preserves the profile and ends the attempt. |
| `cold_shell` | Four independently warmed profiles on the same proxy. Capture the active controller and cached URLs, HTTP statuses and hashes. Compare offline reload and full offline restart on Chrome and bundled Chromium at both shell paths. |
| `offline_recovery` | IndexedDB byte/identity snapshots, controlled storage rejection, manual-only reconnect, one rejected file, one lost upload ACK and one lost batch ACK. After local deletion, compare receipt IDs and file hashes with PostgreSQL and organizer downloads. |
| `assisted_first`, `roles` | Reverse intake order using a fresh ordinary participant signup. Check both quota pools, role/event refusals and stored row counts. |
| `income_referral`, `attendance` | Verify optional income in both role views, attribution and refusal on a different event, local Share and authorized connected check-in. |
| `formats` | Encode five supported formats, exercise the exact 8 MiB boundary and file count limit, compare recovered bytes and check picker errors, previews and removal. Set `NU_FIXTURE_PYTHON` to a host Python with Pillow if needed. |

The cold-shell and recovery comparisons use Chromium's sandbox and need a Windows session that can create browser renderer processes. The API worker's staged two-document experiment supplies the basis for `offline-recovery.cjs`; this version drives the production bundle through port 8758 and reconciles the controller database. Inspect `cold-shell.json` and `recovery.json` for per-stage results. For a worker using `--evidence`, case results and browser artifacts live under `<evidence>/<run>/<case>-<random>/`. Give the controller only the appropriate reports and case files.

`synthetic.heic` is a 32 × 24 RGB swatch (38, 100, 160), encoded and decoded locally with pillow-heif 1.9.0 at quality 70. Its SHA-256 is `fb15379bd12cfc44f85cf8a9352f30eb313524ec4c81166008953f83e4d144b5`. The runner sends those bytes to test HEIC refusal.

The read-only report indexes the latest attempt per case and retains previous failures. Inspect the menu items, selected-detail coordinates and focus fields in `evaluation-pack.json` alongside the functional result. A completed booking flow can coexist with a navigation or detail-placement finding. The actual source hashes for the peer feedback transcriptions and protocol are included. Human study and physical-device evidence need their own records. A changed interface or wire format requires rechecking selectors and contracts on the frozen revision.

The browser cases use the installed Chrome and release Playwright. The small WebM samples a live file picker at four frames per second. The PNGs show selected application elements at their actual rendered size. These are baseline capture materials for the editor. A final filmed build requires its own run.

## Independent final acceptance on Windows

Use the active root runtime and the frozen product SHA. Run these commands from the acceptance worktree. Each attempt gets a fresh event or identifies the preceding browser fixture it reads. The runtime readback checks the Git archive, the embedded SHA, the served public shell, the API listener or its launcher parent, and read-only SQL for any incomplete attempts.

```powershell
$product = '202ad3bc2a47e81dc7c5170984e4b207ab910708'
$controller = 'E:/NU_BEN_EXEC_20261128/integration'
$results = '.nu-ben-evidence/final-acceptance'
$py = 'E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe'
& $py -B scripts/nu_ben_20261128/verify_runtime.py $product --runtime-root $controller --evidence $results
& $py -B scripts/nu_ben_20261128/evaluate.py $product all --runtime-root $controller --evidence $results --short-profile
```

The normal suite uses sandboxed installed Chrome and bundled Chromium. The short, unique profile directory sits directly under the evidence root on the same volume. Long nested Windows profiles showed an empty public cache before disconnect on the tested host. Successful profiles are disposable. Failed profiles stay private on the machine. Keep them out of indexes and delivery packages.

The historical `offline` launch is a named diagnostic. It runs only when explicitly selected. Compare `offline_sandbox` without switches, then with `--cache-readback`, then with both `--cache-readback --short-profile`. Read and preserve the prior event's result and SQL before each new attempt. A failed main navigation ends that attempt before any online fallback. The normal suite also verifies Guest recovery, pre-repair tab compatibility, expiry, explicit logout, account switches, revoked staff sync/download and distinct people sharing a phone across intake routes.

`cold_shell` queues a real attachment in four fresh profiles, observes draft-store reads at warm reload, exercises consent, compares bytes, verifies fresh staff identity for download and sync, and reopens the browser offline. It compares each public cache response and offline ROSE mark with the frozen distribution. `offline_recovery` exercises interrupted real responses and partial uploads. The injected conditions represent browser storage rejection and lost acknowledgments.

## Runtime supervisor shutdown

The supervisor watches the current run's `stop.request`. Verify the expected SHA and run directory, then signal that supervisor. It closes only its own child handles and named data directory. Evidence remains available.

```powershell
$active = Get-Content -Raw .nu-ben-evidence/evaluation/active.json | ConvertFrom-Json
if ($active.source_sha -ne $candidate -or $active.state -ne 'READY') { throw 'Unexpected runtime' }
New-Item -ItemType File -Path ".nu-ben-evidence/evaluation/runs/$($active.run)/stop.request"
```

Wait for `STOPPED` in the corresponding `runtime.json` before launching the next SHA. Share only the intended case reports and capture files. The `private` and `pgdata` directories contain local synthetic authentication material.
