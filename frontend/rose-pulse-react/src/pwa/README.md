# Public shell updates

Build the hosted synthetic app with `VITE_DEMO_PROFILE=synthetic` and `VITE_DEMO_PRESENTER=off`. Local presenters use the synthetic profile on a loopback address. **Reset demo controls** restores the simulated connection and clears the transport counters and pending acknowledgement simulation. Drafts and server records are retained.

The service worker caches versioned public shell assets. An open, visible tab checks for updates on return to the foreground and every 15 minutes. **Update available** offers **Apply update** and **Later**. **Update details** shows the current build from `VITE_DEMO_BUILD_SHA`, `VITE_RELEASE_SHA` or the loaded production bundle filename. The separate asset revision comes from the waiting worker. **Later** stores only the public asset revision in this tab's session storage. The smaller notice can be reopened. If storage or the revision is unavailable, deferral lasts for the current mount.

Choose **Apply update** to start. A clean page needs no discard prompt. Changed fields and selected files require confirmation. In-flight uploads, mutations and unresolved actions block application until the result is checked. A form can publish its own saved-state comparison with `data-update-dirty`. Workflows use `data-update-pending` for in-flight or unresolved operations. Background reads, search and page filters do not count as edits.

The worker checks all in-scope window clients, including uncontrolled windows. Another app tab or a failed window check blocks activation. Retry after closing the other tabs. Closing a tab does not trigger a retry. A response contains only the request reference and public outcome. No account data or tab URLs enter the message.

The requesting page reloads once after both a matching activation reply and control by the same worker. New edits or a pending operation stop the reload. An external controller change or a missing reply requires a new explicit action. Separate profiles have separate worker state. The public asset allowlist and exclusions for private APIs, uploads and writes are unchanged.

Unsaved application drafts held in tab memory can survive re-verification in that document. A full reload releases that memory. Files that have only been selected on the device must be selected again.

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
