# Isolated ROSE Pulse Demo takes

Run from the repository root with the backend Python environment. Both modes require an explicit synthetic acknowledgement. Each invocation owns its own temporary SQLite database and file directory. The application uses local storage and the scheduler is off. The scope ends when the fixture process exits.

```powershell
& E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe -B scripts/nu_demo_retake_fixture.py --isolated-synthetic
```

On Windows, if the backend Python environment lacks IANA time zone data, point `PYTHONTZPATH` at a local time zone data directory before launching Python. The shared NU runtime supplies one at the path below. This reads time zone files and requires no database connection.

```powershell
$env:PYTHONTZPATH = 'E:/NU_Local_Environment_20261014/runtime/PostgreSQL17/pgsql/share/timezone'
```

The default run uses in-process ASGI and emits a JSON manifest after checking both takes. It verifies publishing, organizer approval, cancellation and duplicate rejection, offline sync receipt readback, and attendance intent followed by authenticated check-in. The second take uses a distinct registration and the first take's cancelled booking and arrival match their earlier readbacks. Anonymous reuse across events is rejected. A signed-in participant can use their owned profile on both events.

## Run fresh takes for browser rehearsal

```powershell
& E:/NU_DOB_GROUPS_20261117_env/Scripts/python.exe -B scripts/nu_demo_retake_fixture.py --isolated-synthetic --serve
```

Enter a fictional password at the private prompt. Keep the process open and point the separate frontend test proxy at the manifest's `base_url`. It binds only to a system-selected loopback port. Start the frontend with a fresh browser profile or fresh origin. Use the manifest's actor usernames and event public IDs. The events are published and the leader is assigned. Submissions, approvals, cancellations and arrivals are ready to perform on camera.

| Take | Collection | Event | Cancel case | Guest case | Offline and attendance case |
|---|---|---|---|---|---|
| A | Showcase | Community Garden Volunteer Orientation | Amina Cedar | Lina Maple | Maya Willow |
| B | Rehearsal | Neighbourhood Repair Workshop | Noor Rowan | Sara Birch | Hana Aspen |

1. On each take, apply as the cancel case. Approve as organizer, cancel, then show the same-event duplicate rejection if needed. Apply with the guest case to demonstrate anonymous reuse rejection across events. Use `retake_participant` with `signed_in_crossover_case` on both events for a signed-in crossover, or use the distinct guest on take B.
2. Sign in as the assigned leader. Start a local draft using `offline_case.batch.items[0].application` and select seven days in Local retention. Use the synthetic name and event label to identify it. The browser creates its own submission ID. The manifest also supplies a complete batch for direct API use in an independent run.
3. Sync the draft, approve it as organizer, and record the participant as arrived using the assigned leader's attendance workspace. Switch to take B for the second arrival. The first record stays arrived.

Seven days is the draft retention selection. The events span three days and have separate UTC admission and check-in cutoffs in the manifest. For a cross-day browser rehearsal, inspect the draft expiry and reconcile any unknown sync receipt while the original service and browser storage are still available. Starting a fresh fixture creates new event IDs. The supplied age classification and fictional identities are isolated test data.

The automated evidence is local API verification. Browser draft display, browser expiry behavior, native PostgreSQL, public deployment, physical sign-in devices, and attendance correction are outside this fixture's verification.
