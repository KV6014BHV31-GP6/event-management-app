# Public shell updates

Build the hosted synthetic app with `VITE_DEMO_PROFILE=synthetic` and `VITE_DEMO_PRESENTER=off`. Local presenters use the synthetic profile on a loopback address. **Reset demo controls** restores the simulated connection and clears the transport counters and pending acknowledgement simulation. Drafts and server records are retained.

The service worker caches the versioned public shell assets. On a visible tab the app checks for a newer version when it returns to the foreground and every 15 minutes. A waiting worker offers **Later** and **Apply update**. The current build identifier comes from `VITE_DEMO_BUILD_SHA` or `VITE_RELEASE_SHA` when provided, with the loaded bundle filename as a production fallback. The available shell revision comes from the waiting worker.

Finish or save open forms before choosing **Reload app** and confirming. Applying the update leaves the current document open. Unsaved application drafts held in tab memory can survive re-verification in that document. A full reload releases that memory. Files that have only been selected on the device must be selected again.

## Entry points for a rehearsal

| Task | URL or control |
| --- | --- |
| Find upcoming community events | `?view=events&group=community` |
| Read past events | `?view=events&group=past` |
| Create an event as its organizer | `?view=create` opens managed creation |
| Edit an owned event | `?view=edit&event=<public-event-id>` checks the event and opens its corresponding editor |
| Return to a member's application | `?view=registrations&event=<public-event-id>&registration=<registration-id>` verifies the current member's list |
| Review a managed application | `?view=operations&event=<public-event-id>&registration=<registration-id>` requires the organizer role and server authorization |
| Review legacy registrations | `?view=manage&event=<public-event-id>` opens the event filter |

Use an isolated synthetic event and participant for each new take. The event ID can follow a role switch. Each account must sign in separately. For a successful managed submission, keep its server reference and use the authorized application detail to read the current decision.
