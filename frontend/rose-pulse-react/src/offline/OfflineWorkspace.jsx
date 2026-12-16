import { demoTransport, DEMO_PROFILE, PRESENTER_TOOLS } from "../demo-transport.js";
import { locale, tr } from "../i18n/index.js";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RegistrationGroups, loadRegistrationOptions } from "../RegistrationGroups.jsx";
import { DemoFormTemplate } from "../ApplicationFields.jsx";
import { createJourneyClient } from "../journey-api.js";
import { minimumRegistrationPayload } from "../minimum-registration.js";
import { LocalDocumentPreview, OfflineDocuments } from "./OfflineDocuments.jsx";
import { documentFileAccept } from "../phase2-api.js";
import { bookingLabel } from "../display-state.js";
import { FileRow } from "../FileRow.jsx";
import { IdentityRow } from "../IdentityRow.jsx";
import { createAttendanceStore } from "./attendance.js";
import { recordingSources } from "./queue.js";
import { savedRegistrationOptions } from "./options.js";
import "./ux.css";
const unassignedLeader = "Your Leader account is not assigned to this event. Choose an assigned event or ask its Organizer. Your queued drafts are still on this device.";
const messages = {
  offline_upgrade_blocked: "Close other ROSE tabs on this device, then open the local queue again to finish the storage upgrade.",
  offline_storage_full:
    "Device storage is full. This draft was not confirmed saved. Free space and check the local queue before saving again.",
  offline_storage_unavailable:
    "Local storage is unavailable. Private browsing, browser policy or device settings may prevent saving.",
  offline_document_invalid: "Check the document names, formats and 8 MiB size limit, then save the draft again.",
  offline_readback_failed: "The saved draft could not be verified. Check the local queue before saving again.",
  offline_synthetic_required:
    "Confirm that every value is synthetic before saving.",
  offline_identity_required:
    "Log in online as a community leader or organizer before using this workspace.",
  offline_reconcile_before_delete:
    "Check the original server result before removing this draft.",
  offline_record_locked:
    "This queued record is immutable. Use an explicit new draft for a correction.",
};
const localMessage = (error) =>
  messages[error?.code] ||
  error?.message ||
  "The local operation could not be confirmed.";
const stateLabels = {
  draft: "Draft",
  pending_sync: "Queued to send",
  syncing: "Syncing",
  synced: "Synced",
  failed: "Failed",
  needs_review: "Needs review / reconcile",
  reviewed: "Receipt reviewed",
};
const fileStates = {
  local: "savedLocal",
  unknown: "unresolved",
  rejected: "rejected",
  uploaded: "offlineReceived",
  checking: "checking",
  preparing: "preparing",
  uploading: "uploading",
};
const guidance = {
  EVENT_CLOSED: "Registration has closed. Ask the organizer about other events.",
  EVENT_FULL: "This event is full. Check availability with the organizer.",
  INVALID_APPLICATION: "Check participant details and download the latest options before creating a new draft.",
  ALREADY_REGISTERED: "Already registered. Verify the existing application with the organizer.",
  IDENTITY_CONFLICT: "Identity conflict. Verify the participant with the organizer before trying again.",
  FILE_NOT_OWNED: "File ownership could not be verified. Check the account and documents before creating a new draft.",
};
const shortId = (id) => id.slice(-8);
const canEdit = (draft) => draft.state === "draft" && !draft.batch_id;
const canDelete = (draft) => !draft.batch_id && ["draft", "pending_sync"].includes(draft.state) &&
  !draft.documents?.some(doc => doc.state === "unknown");
const timeLabel = (value) => new Date(value).toLocaleString(locale());
const scopedDraft = (draft, actor) => actor && draft?.synthetic_only === true &&
  draft.actor_id === actor.id && draft.actor_role === actor.role;
function participantName(draft, actor) {
  if (!scopedDraft(draft, actor)) return null;
  return [draft.application?.first_name, draft.application?.last_name]
    .filter(value => typeof value === "string")
    .map(value => value.trim()).filter(Boolean).join(" ");
}
async function sampleDocument() {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 320;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f9f8f4";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#194d3e";
  ctx.font = "bold 30px sans-serif";
  ctx.fillText("Income statement", 40, 75);
  ctx.font = "24px sans-serif";
  ctx.fillText("Nora Lee", 40, 135);
  ctx.fillText("Monthly income: RM 2,400", 40, 180);
  ctx.font = "18px sans-serif";
  ctx.fillText("Fictional record for training only", 40, 265);
  const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error(messages.offline_document_invalid);
  return new File([png], "personal-income-statement.png", { type: "image/png" });
}
export default function OfflineWorkspace(props) {
  return <ActorWorkspace key={props.auth.offlineActor ? props.auth.offlineActor.id + ":" + props.auth.offlineActor.role : "locked"} {...props} />;
}
function ActorWorkspace({
  runtime: sessionRuntime,
  fresh = false,
  auth,
  initialEvent = "",
  navigate,
}) {
  const actor = auth.offlineActor;
  const runtime = React.useMemo(() => fresh
    ? { ...sessionRuntime, ...sessionRuntime.sampleWorkspace }
    : sessionRuntime, [fresh, sessionRuntime]);
  const [events, setEvents] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [eventId, setEventId] = useState(initialEvent);
  const [downloadId, setDownloadId] = useState(initialEvent);
  const [onlineEvents,setOnlineEvents]=useState([]);
  const [pages, setPages] = useState({current: 1, total: 0});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedbackArea, setFeedbackArea] = useState("page");
  const feedbackRef = useRef(null);
  useEffect(() => {
    if (feedbackArea !== "page" && (error || message))
      feedbackRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [feedbackArea, error, message]);
  const [syncing, setSyncing] = useState(false);
  const [transfers, setTransfers] = useState({});
  const [physicalOnline, setOnline] = useState(navigator.onLine);
  const simulation = useSyncExternalStore(demoTransport.subscribe,demoTransport.getSnapshot);
  const online = physicalOnline && !(DEMO_PROFILE && simulation.mode === "offline");
  const [storage, setStorage] = useState(null);
  const [retentionDays, setRetentionDays] = useState(7);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [lastSaved, setLastSaved] = useState(null);
  const [lastLocalRead, setLastLocalRead] = useState(0);
  const [expiredRemoved, setExpiredRemoved] = useState(0);
  const [savedScopes, setSavedScopes] = useState(null);
  const [serverRead, setServerRead] = useState(null);
  const [consent, setConsent] = useState(false);
  const [unlockConfirmed, setUnlockConfirmed] = useState(false);
  const form = useRef(null);
  const dirty = useRef(false);
  const picker = useRef(null);
  const submission = useRef(crypto.randomUUID());
  const lock = useRef(false);
  const firstRead = useRef(true);
  const recording = rows => !fresh && runtime.sampleWorkspace
    ? recordingSources(rows, actor, auth.user) : [];
  const refresh = async () => {
    if (!actor) {
      setEvents([]);
      setDrafts([]);
      setBatches([]);
      return;
    }
    const [savedEvents, savedDrafts, savedBatches] = await Promise.all([
      runtime.offline.events(actor),
      runtime.offline.drafts(actor),
      runtime.offline.batches(actor),
    ]);
    const currentActor = runtime.getSnapshot().offlineActor;
    if (currentActor?.id !== actor.id || currentActor.role !== actor.role) return;
    setEvents(savedEvents);
    setDrafts(savedDrafts);
    setBatches(savedBatches);
    setLastLocalRead(Date.now());
    // A service worker reload loses a selection made in the local dropdown.
    const resume = firstRead.current && !dirty.current && (recording(savedDrafts)[0] ||
      savedDrafts.find(row => row.retry_of && row.state === "pending_sync" && scopedDraft(row, actor)));
    firstRead.current = false;
    if (resume && savedEvents.some(row => row.event.public_id === resume.event_public_id)) {
      setEventId(resume.event_public_id);
      setDownloadId(resume.event_public_id);
      requestAnimationFrame(() => document.getElementById("offline-queue")?.scrollIntoView?.({ block: "start" }));
    } else setEventId(value => value || savedEvents[0]?.event.public_id || "");
  };
  useEffect(() => {
    const changed = () => setOnline(navigator.onLine);
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    return () => {
      window.removeEventListener("online", changed);
      window.removeEventListener("offline", changed);
    };
  }, []);
  useEffect(() => {
    let current = true;
    if (!actor) {
      setEvents([]);
      setDrafts([]);
      setBatches([]);
      return;
    }
    (async () => {
      try {
        const removed = await runtime.offline.purgeExpired(actor);
        await runtime.offline.recover(actor);
        if (current) {
          setExpiredRemoved(removed);
          await refresh();
        }
      } catch (failure) {
        if (current) setError(localMessage(failure));
      }
    })();
    return () => {
      current = false;
    };
  }, [runtime, actor?.id]);
  const operate = async (operation, { refreshAfter = true, area = "page" } = {}) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFeedbackArea(area);
    setError("");
    setMessage("");
    let operationFailed = false;
    try {
      await operation();
    } catch (failure) {
      operationFailed = true;
      setError(localMessage(failure));
    } finally {
      try {
        if (refreshAfter) await refresh();
      } catch (failure) {
        if (!operationFailed) setError(localMessage(failure));
      }
      lock.current = false;
      setBusy(false);
    }
  };
  const checkWorkspaceActor = () => {
    const current = runtime.getSnapshot();
    if (current.revision !== auth.revision || current.offlineActor?.id !== actor.id || current.offlineActor?.role !== actor.role)
      throw new Error("Your account changed. Verify your login again.");
  };
  const allowSwitch = () => (!dirty.current && !picker.current?.selected().length) ||
    window.confirm(tr("Discard unsaved details and files? Cancel to save this draft first."));
  const changeForm = (id, draft = null) => {
    dirty.current = false;
    setConsent(false);
    setEditing(draft);
    setEventId(id);
    submission.current = crypto.randomUUID();
  };
  const selectEvent = (id, area) => {
    if (area === "queue" && !allowSwitch()) return;
    if (feedbackArea === area) {
      setError("");
      setMessage("");
    }
    if (area === "queue") changeForm(id);
    else setDownloadId(id);
  };
  const verifiedEvent = async targetEventId => {
    const verified = await runtime.freshOfflineIdentity(actor);
    if (verified.actor.id !== actor.id || verified.actor.role !== actor.role)
      throw new Error("The selected account or permissions changed. Local drafts remain locked.");
    checkWorkspaceActor();
    const event = await runtime.api.getEvent(targetEventId);
    checkWorkspaceActor();
    if (actor.role === "leader" && event.workflow) {
      const client = createJourneyClient({
        authorize: async operation => {
          checkWorkspaceActor();
          return operation(verified.token, verified.actor);
        },
      });
      try {
        await client.get(`/events/${targetEventId}`);
      } catch (failure) {
        if (failure.status === 403) throw new Error(unassignedLeader);
        throw failure;
      }
      checkWorkspaceActor();
    }
    return { event, verified };
  };
  const loadPage = number => operate(async () => {
    await runtime.freshOfflineIdentity(actor);
    checkWorkspaceActor();
    const page = await runtime.api.getEvents({page: number, pageSize: 24});
    checkWorkspaceActor();
    setOnlineEvents(page.data);
    setPages({current: number, total: page.total_pages});
  });
  const download = () =>
    operate(async () => {
      if (!online) throw new Error("Reconnect before downloading an event.");
      if (!allowSwitch()) return;
      const { event, verified } = await verifiedEvent(downloadId);
      const options = await loadRegistrationOptions();
      checkWorkspaceActor();
      await runtime.offline.saveEvent(verified.actor, event, {
        verifiedOnline: true,
        options,
      });
      form.current?.reset();
      picker.current?.clear();
      changeForm(event.public_id);
      setMessage(
        "Event details and registration options are ready on this device.",
      );
    }, { area: "download" });
  const prepareGroup = () => operate(async () => {
    if (!runtime.sampleWorkspace || actor.role !== "leader") throw new Error(messages.offline_identity_required);
    let choices = options;
    if (online) {
      const { event, verified } = await verifiedEvent(eventId);
      choices = await loadRegistrationOptions();
      checkWorkspaceActor();
      await runtime.offline.saveEvent(verified.actor, event, { verifiedOnline: true, options: choices });
    }
    const age = ["30_44", "45_59", "18_29"].find(code => choices?.age_groups.some(row => row.code === code));
    if (!age) throw new Error("Registration choices are missing. Download this event again when online to save or edit drafts.");
    const applications = [["Nora", "Lee"], ["Clara", "Ho"], ["Isabel", "Lam"]].map(([first_name, last_name]) => {
      const random = crypto.getRandomValues(new Uint32Array(1))[0];
      return minimumRegistrationPayload({
        first_name, last_name, gender: "female", age_group_code: age,
        phone: "0000" + String(random % 100000000).padStart(8, "0"),
        national_id: "DEMO-" + crypto.randomUUID(),
      });
    });
    const document = await sampleDocument();
    checkWorkspaceActor();
    await runtime.offline.queueSampleGroup(actor, eventId, applications, document);
  }, { area: "queue" });
  const syncEvent = async (targetEventId) => {
    if (lock.current) return;
    setSyncing(true);
    try {
      await operate(async () => {
        if (!online) throw new Error("Reconnect before syncing queued drafts.");
        const access = actor.role === "leader" ? await verifiedEvent(targetEventId) : null;
        let submissionIds;
        if (toRetry.length) {
          const { verified } = access;
          const batch = await runtime.offline.batch(verified.actor, toRetry[0].batch_id);
          checkWorkspaceActor();
          const receipt = await runtime.api.getOfflineBatch(targetEventId, batch.request, verified.token, verified.actor);
          checkWorkspaceActor();
          submissionIds = await runtime.offline.prepareRecordingRetry(verified.actor, auth.user, batch.batch_id, receipt);
          checkWorkspaceActor();
        } else if (resuming.length) {
          submissionIds = resuming.map(row => row.client_submission_id);
        }
        const result = await runtime.manualSync.sync(actor, targetEventId, {
          ...(submissionIds && { submissionIds }),
          onDocumentState: (id, state) => setTransfers(current => ({ ...current, [id]: state })),
        });
        const items = result.receipt.items;
        setMessage({accepted: items.filter(row => row.outcome === "accepted").length, total: items.length});
        if (result?.documentFailure) setError(result.documentFailure);
      }, { area: "queue" });
    } finally {
      setSyncing(false);
      setTransfers({});
    }
  };
  const save = (event) => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const documents = editing ? undefined : picker.current.selected();
    operate(async () => {
      const application = { ...editing?.application, ...minimumRegistrationPayload(input) };
      if (!input.income_band_code) delete application.income_band_code;
      const saved = await runtime.offline.saveDraft(actor, {
        event_public_id: eventId,
        application,
        documents,
        client_submission_id: editing?.client_submission_id ?? submission.current,
        syntheticConfirmed: consent,
        retentionDays,
      });
      setLastSaved(saved.client_submission_id);
      dirty.current = false;
      setEditing(null);
      form.current?.reset();
      picker.current?.clear();
      setConsent(false);
      submission.current = crypto.randomUUID();
    });
  };
  const readServerRegistration = (draft) => {
    setServerRead(null);
    return operate(async () => {
      const verified = await runtime.freshOfflineIdentity(actor);
      checkWorkspaceActor();
      const client = createJourneyClient({
        authorize: (operation) => {
          checkWorkspaceActor();
          return operation(verified.token, verified.actor);
        },
      });
      const event = await runtime.api.getEvent(draft.event_public_id);
      checkWorkspaceActor();
      const id = draft.receipt.registration_id;
      const detail = event.workflow ? await client.get(`/registrations/${id}`) : null;
      const registration = event.workflow ? detail.registration : await runtime.api.getRegistration(id, verified.token);
      checkWorkspaceActor();
      if (event.public_id !== draft.event_public_id || registration?.id !== id || registration.event_id !== event.id ||
          !["pending", "approved", "waiting", "cancelled", "rejected"].includes(registration.status))
        throw new Error("The current server application could not be verified.");
      setServerRead({ id: draft.client_submission_id, at: Date.now(), managed: Boolean(event.workflow),
        label: bookingLabel(registration, { review: detail?.review, offer: detail?.offer }) });
    }, { refreshAfter: false });
  };
  const readSavedScopes = async () => {
    const store = createAttendanceStore();
    try {
      setSavedScopes({
        attendance: await store.storageSummary(actor),
        operations: createJourneyClient().pending(actor.id).length,
      });
    } catch (failure) {
      setFeedbackArea("page");
      setError(localMessage(failure));
    } finally {
      await store.close();
    }
  };
  const inspectStorage = async (persist = false) => {
    try {
      const retained = persist
        ? await navigator.storage?.persist?.()
        : await navigator.storage?.persisted?.();
      const estimate = await navigator.storage?.estimate?.();
      setStorage({
        retained: Boolean(retained),
        usage: estimate?.usage ?? null,
        quota: estimate?.quota ?? null,
      });
    } catch {
      setFeedbackArea("page");
      setError(
        "This browser cannot report or persist local storage. Keep a separate synthetic test record.",
      );
    }
  };
  const selectedRow = events.find((row) => row.event.public_id === eventId);
  const selected = selectedRow?.event;
  const options = savedRegistrationOptions(selectedRow?.registration_options);
  const eventDrafts = drafts.filter(draft => draft.event_public_id === eventId);
  const toRetry = recording(eventDrafts);
  const priorReceipts = new Map(eventDrafts.filter(row => row.retry_id).map(row => [row.retry_id, row]));
  const selectedDrafts = fresh
    ? eventDrafts.filter(row => row.sample_group === eventDrafts[0]?.sample_group)
    : eventDrafts.filter(row => !row.retry_id || !eventDrafts.some(other => other.client_submission_id === row.retry_id));
  const resuming = selectedDrafts.filter(row => row.retry_of && row.state === "pending_sync" && !row.batch_id);
  const retryCount = toRetry.length + resuming.length;
  const blockedDocument = selectedDrafts.some(draft => draft.state === "pending_sync" &&
    draft.documents?.some(doc => doc.state === "rejected"));
  const queuedCount = selectedDrafts.filter(row => row.state === "pending_sync" && !row.batch_id).length;
  const retentionDate = draft => draft.expires_at;
  const expiredRetained = drafts.filter(row => retentionDate(row) <= Date.now()).length;
  const lastSavedDraft = drafts.find(row => row.client_submission_id === lastSaved);
  const needsReconciliation = batches.some(batch => batch.event_public_id === eventId && batch.state === "needs_review") ||
    selectedDrafts.some(draft => draft.documents?.some(doc => doc.state === "unknown"));
  const unqueuedCount = selectedDrafts.filter(canEdit).length;
  const feedback = (message || error) && (
    <div ref={feedbackRef}>
      {message && <div className="notice" role="status">
        {typeof message === "string" ? tr(message) :
          tr("Batch verified. {{accepted}} of {{total}} applications received.", message)}
      </div>}
      {error && <div className="notice notice-error" role="alert">
        {tr(error)}
        {error === unassignedLeader && auth.user?.role === "leader" && <>
          {" "}<button type="button" className="text-button" disabled={busy}
            onClick={() => { if (allowSwitch()) navigate("leader"); }}>{tr("Assigned events")}</button>
        </>}
      </div>}
    </div>
  );
  const nextStep = needsReconciliation ? ["Check the saved result before sending again.", "Review recovery", "offline-queue"]
    : blockedDocument ? ["Replace refused files before syncing those drafts again.", "Review saved drafts", "offline-queue"]
    : unqueuedCount ? ["Review your saved drafts and queue them when ready.", "Review saved drafts", "offline-queue"]
    : (queuedCount || retryCount) ? ["Your queued drafts are ready for manual sync when connected.", "Go to sync", "offline-queue"]
    : selected ? ["Event details are saved. You can capture an application on this device.", "Capture an application", "offline-capture"]
    : ["Download event details while connected before capturing an application.", "Choose an event", "offline-download"];
  return (
    <section className="offline-workspace" data-update-pending={busy}>
      {document.documentElement.dataset.shellUnavailable === "true" &&
        <p className="notice" role="status">{tr("The server was unavailable. This page opened from the device cache. Sync manually when service returns.")}</p>}
      <div className="page-heading">
        <div>
          <h1>{tr("Offline registration drafts")}</h1>
          {actor && <IdentityRow name={auth.user?.username || actor.username ||
            tr(actor.role === "leader" ? "Leader" : "Organizer")}
            action={<button type="button" className="text-button" disabled={busy} onClick={() => {
              if (allowSwitch()) navigate(auth.user ? "profile" : "login");
            }}>{tr(auth.user ? "Profile" : "Log in online")}</button>} />}
        </div>
        <span
          className={`status ${online ? "status-active" : "status-pending"}`}
        >
          {online ? tr("Connection available") : tr("Offline")}
        </span>
      </div>
      <p className="muted">{tr("Use fictional participant details and documents only. Local storage is unencrypted.")}</p>
      {!actor ? (
        <div className="empty-state">
          <h2>
            {tr(
              auth.localDraftRecovery
                ? "Unlock synthetic local workspace"
                : "Online login required to unlock local drafts",
            )}
          </h2>
          {auth.localDraftRecovery && (
            <>
              <p>
                {tr(
                  "Unlock saved drafts on this device. Log in online to send them.",
                )}
              </p>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={unlockConfirmed}
                  onChange={(event) => setUnlockConfirmed(event.target.checked)}
                />
                {tr(
                  "I understand this unlocks unencrypted synthetic local data only.",
                )}
              </label>
              <button
                className="button"
                disabled={!unlockConfirmed}
                onClick={() => {
                  try {
                    runtime.unlockSyntheticWorkspace({
                      syntheticConfirmed: unlockConfirmed,
                    });
                  } catch (failure) {
                    setError(localMessage(failure));
                  }
                }}
              >
                {tr("Unlock local synthetic drafts")}
              </button>
            </>
          )}
          <p>
            {tr(
              "Use the account that saved these drafts.",
            )}
          </p>
          <button className="button" onClick={() => navigate("login")}>
            {tr("Log in online")}
          </button>
          {error && <p className="notice notice-error" role="alert">{tr(error)}</p>}
        </div>
      ) : (
        <>
          {fresh ? <>
            {feedbackArea === "page" && feedback}
            {!eventDrafts.some(row => !row.receipt) && <div className="offline-next-step">
              <p>{tr("Prepare three fictional applications and one document on this device. Send them only when ready.")}</p>
              <button className="button" disabled={busy || !lastLocalRead || (!online && !options)}
                onClick={prepareGroup}>{tr("Prepare 3 drafts")}</button>
            </div>}
          </> : <>
          <nav className="offline-next-step" aria-label={tr("Next step")}>
            <div><strong>{tr("Next step")}</strong><p>{tr(nextStep[0])}</p></div>
            <a className="button button-quiet" href={'#' + nextStep[2]}>{tr(nextStep[1])}</a>
          </nav>
          <details className="offline-privacy">
            <summary>{tr(auth.user ? "Draft privacy on this device" : "Offline access only")}</summary>
            <p>{tr("Downloading events and sending drafts require an online account and role check. Signing out locks saved drafts in ROSE PULSE.")}</p>
            <p>{tr("Anyone with access to this browser can read saved data. Clearing site data or losing this device can erase drafts.")}</p>
          </details>
          {feedbackArea === "page" && feedback}
          <section className="form-surface offline-download" id="offline-download">
            <h2>{tr("1. Download public event details")}</h2>
            <div className="offline-download-controls">
              <button className="button button-quiet" disabled={busy||!online} onClick={()=>loadPage(1)}>{tr("Load available events")}</button>
              {pages.total > 1 && <div className="form-actions">
                <button className="text-button" disabled={busy || !online || pages.current === 1} onClick={() => loadPage(pages.current - 1)}>{tr("Previous page")}</button>
                <span role="status">{pages.current} / {pages.total}</span>
                <button className="text-button" disabled={busy || !online || pages.current >= pages.total} onClick={() => loadPage(pages.current + 1)}>{tr("Next page")}</button>
              </div>}
              <label className="field"><span>{tr("Online event catalogue")}</span><select value={downloadId} disabled={busy||!online} onChange={event=>selectEvent(event.target.value, "download")}><option value="">{tr("Choose an event")}</option>{downloadId&&!onlineEvents.some(event=>event.public_id===downloadId)&&<option value={downloadId}>{events.find(row=>row.event.public_id===downloadId)?.event.title||tr("Selected event")}</option>}{onlineEvents.map(event=><option key={event.public_id} value={event.public_id}>{event.title}</option>)}</select></label>
              <details><summary>{tr("Advanced event reference")}</summary>
              <label className="field">
                <span>{tr("Event public reference")}</span>
                <input
                  value={downloadId}
                  onChange={(event) => selectEvent(event.target.value, "download")}
                  placeholder={tr("21-character public event ID")}
                  maxLength={21}
                />
              </label>
              </details>
              <button
                className={selected ? "button button-quiet" : "button"}
                onClick={download}
                disabled={busy || !online || downloadId.length !== 21}
              >
                {tr("Download selected event")}
              </button>
            </div>
            {feedbackArea === "download" && feedback}
          </section>
          <div className="offline-capture" id="offline-capture">
            <section className="form-surface">
              <h2>{tr(editing ? "Edit local draft" : "2. Capture a synthetic draft")}</h2>
              <label className="field">
                <span>{tr("Downloaded event")}</span>
                <select
                  value={eventId}
                  onChange={(event) => selectEvent(event.target.value, "queue")}
                  disabled={busy}
                >
                  <option value="">{tr("Choose a downloaded event")}</option>
                  {events.map((row) => (
                    <option
                      key={row.event.public_id}
                      value={row.event.public_id}
                    >
                      {row.event.title}
                    </option>
                  ))}
                </select>
              </label>
              {selected?.location && <p className="muted">{selected.location}</p>}
              {selected && !options?.age_groups.length && <p className="notice" role="status">
                {tr("Registration choices are missing. Download this event again when online to save or edit drafts.")}
              </p>}
              {lastSavedDraft?.state === "draft" && lastSavedDraft.event_public_id === eventId && !editing && <div className="notice" role="status">
                {tr("Saved on this device")} · <strong>{participantName(lastSavedDraft, actor) || tr("Draft")}</strong>
                <button className="text-button" type="button" onClick={() => {
                  setLastSaved(null);
                  form.current?.elements.namedItem("first_name")?.focus();
                }}>{tr("Add another draft")}</button>
              </div>}
              <form
                key={actor.id + ":" + eventId + ":" + (editing?.client_submission_id ?? "new")}
                method="dialog"
                ref={form}
                onChange={() => { dirty.current = true; }}
                onInput={() => { dirty.current = true; }}
                onSubmit={save}
                autoComplete="off"
              >
                <fieldset disabled={busy || !selected}>
                  <legend className="sr-only">
                    {tr("Synthetic participant details")}
                  </legend>
                  {!editing && <DemoFormTemplate disabled={busy || !selected} />}
                  <div className="form-grid">
                    {[
                      ["first_name", "First name"],
                      ["last_name", "Last name"],
                      ["phone", "Phone"],
                      ["national_id", "National ID"],
                    ].map(([name, label]) => (
                      <label className="field" key={name}>
                        <span>{tr(label)}</span>
                        <input
                          name={name}
                          defaultValue={editing?.application[name] ?? ""}
                          required
                          maxLength={name === "national_id" ? 50 : 20}
                        />
                      </label>
                    ))}
                    <label className="field">
                      <span>{tr("Gender")}</span>
                      <select name="gender" required defaultValue={editing?.application.gender ?? ""}>
                        <option value="" disabled>
                          {tr("Choose an option")}
                        </option>
                        <option value="female">{tr("Female")}</option>
                        <option value="male">{tr("Male")}</option>
                      </select>
                    </label>
                    <RegistrationGroups options={options} defaultValues={editing?.application} />
                  </div>
                  {!editing && <OfflineDocuments ref={picker} />}
                  {editing && <p>{tr("Files already saved with this draft are retained.")}</p>}
                  {editing ? <p>{tr("Retention date {{time}}", {time: timeLabel(editing.expires_at)})}</p> : <label className="field">
                    <span>{tr("Local retention")}</span>
                    <select
                      value={retentionDays}
                      onChange={(event) =>
                        setRetentionDays(Number(event.target.value))
                      }
                    >
                      <option value="7">{tr("7 days")}</option>
                      <option value="1">{tr("1 day")}</option>
                    </select>
                    <small>
                      {tr(
                        "Unqueued drafts expire after the selected period. Queued work stays available for review.",
                      )}
                    </small>
                  </label>}
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      required
                      checked={consent}
                      onChange={(event) => setConsent(event.target.checked)}
                    />
                    {tr(PRESENTER_TOOLS
                      ? "I confirm every value is synthetic test data."
                      : "I confirm that all participant details are fictional.")}
                  </label>
                  <button
                    className="button"
                    type="submit"
                    disabled={!consent || busy || !selected || !options?.age_groups.length}
                  >
                    {tr(editing ? "Save local changes" : "Save draft on this device")}
                  </button>
                  {editing && <button type="button" className="text-button" onClick={() => {
                    if (allowSwitch()) changeForm(eventId);
                  }}>{tr("Cancel edit")}</button>}
                </fieldset>
              </form>
            </section>
            <details className="offline-data-controls">
              <summary>{tr("Device storage and retention")}</summary>
              <p>
                {tr(
                  "No automatic background sync runs. Saving locally does not submit an application or confirm a place.",
                )}
              </p>
              <button
                className="text-button"
                onClick={() => inspectStorage(false)}
              >
                {tr("Check storage")}
              </button>
              <button
                className="text-button"
                onClick={() => inspectStorage(true)}
              >
                {tr("Ask browser to keep saved drafts")}
              </button>
              {storage && (
                <p className="small">
                  {storage.retained
                    ? tr("The browser agreed to keep saved data.")
                    : tr("The browser may remove saved data when device space runs low.")}
                  {storage.quota !== null &&
                    tr("{{used}} KiB used of {{quota}} KiB reported.", {
                      used: Math.round(storage.usage / 1024),
                      quota: Math.round(storage.quota / 1024),
                    })}
                </p>
              )}
              <p>{tr("Cleanup on open removed {{removed}} expired drafts. {{retained}} past their retention date remain for review.", { removed: expiredRemoved, retained: expiredRetained })}</p>
              <p>{tr("Automatic cleanup keeps each batch until all drafts expire and all refused or duplicate receipts are reviewed.")}</p>
            </details>
          </div>
          </>}
          <section className="offline-queue" id="offline-queue">
            <div className="section-heading">
              <h2>{tr(fresh ? "Local queue" : "3. Local queue")}</h2>
              <button
                className="button button-quiet button-small"
                disabled={busy}
                onClick={() => operate(refresh, { refreshAfter: false })}
              >
                {tr("Read local drafts")}
              </button>
            </div>
            {!online && <p className="notice">
              {tr(DEMO_PROFILE && simulation.mode === "offline"
                ? "Open Demo tools and select Restore Connection before syncing."
                : "Reconnect before syncing queued drafts.")}
            </p>}
            {selected && <div className="offline-batch-summary">
              <h3>{selected.title}</h3>
              {selectedDrafts.length > 0 && <details>
                <summary>{tr("Draft and receipt totals")}</summary>
                <p>{tr("Received {{accepted}} · Duplicate {{duplicate}} · Refused {{rejected}} · Awaiting result {{unknown}} · Queued {{queued}}", {
                  accepted: selectedDrafts.filter(draft => draft.receipt?.outcome === "accepted").length,
                  duplicate: selectedDrafts.filter(draft => draft.receipt?.outcome === "duplicate").length,
                  rejected: selectedDrafts.filter(draft => draft.receipt?.outcome === "rejected").length,
                  unknown: selectedDrafts.filter(draft => (!draft.receipt && draft.batch_id) || draft.documents?.some(doc => doc.state === "unknown")).length,
                  queued: selectedDrafts.filter(draft => draft.state === "pending_sync" && !draft.batch_id &&
                    !draft.documents?.some(doc => doc.state === "unknown")).length,
                })}</p>
              </details>}
              {retryCount > 0 && <p>{tr("Retry {{count}} saved applications with new fictional IDs. Names, contact details and files stay the same.", { count: retryCount })}</p>}
              {!retryCount && queuedCount > 0 && <p>{tr("This sends up to 25 queued drafts for this event per batch. Drafts waiting for files stay on this device.")}</p>}
              {selectedDrafts.length > 0 && <button className="button" disabled={busy || !online || !(queuedCount || retryCount)} onClick={() => syncEvent(eventId)}>
                {tr(syncing ? "Syncing queued drafts…" : "Manually sync selected event")}
              </button>}
            </div>}
            {feedbackArea === "queue" && feedback}
            <div className="registration-list">
              {!fresh && lastLocalRead > 0 && selected && selectedDrafts.length === 0 && <div className="offline-queue-empty">
                <p className="muted">{tr("No saved drafts for this event yet.")}</p>
                <a className="text-link" href={options?.age_groups.length ? "#offline-capture" : "#offline-download"}>
                  {tr(options?.age_groups.length ? "Create a draft" : "Choose an event")}
                </a>
              </div>}
              {selectedDrafts.map((draft) => !scopedDraft(draft, actor) ? (
                <p key={draft.client_submission_id} role="alert">
                  {tr("Draft {{reference}}", { reference: shortId(draft.client_submission_id) })}
                  <span> · {tr("Unavailable")}</span>
                </p>
              ) : (
                <article
                  className="registration-row"
                  key={draft.client_submission_id}
                >
                  <div className="record-main">
                    <h3>{participantName(draft, actor) || tr("Draft")}</h3>
                    <p className="muted">
                      {tr("Retention date {{time}}", { time: timeLabel(retentionDate(draft)) })}
                      {retentionDate(draft) <= Date.now() ? " · " + tr("Past retention date; kept for review")
                        : retentionDate(draft) - Date.now() <= 86400000 ? " · " + tr("Due within 24 hours") : ""}
                    </p>
                    <details>
                      <summary>{tr("View details")}</summary>
                      <p>{tr("Draft {{reference}}", { reference: shortId(draft.client_submission_id) })}</p>
                      {priorReceipts.has(draft.client_submission_id) && <div className="small muted">
                        <strong>{tr("Previous result")}</strong>
                        <p>{tr(guidance.IDENTITY_CONFLICT)}</p>
                        <p>{tr("Draft {{reference}}", { reference: shortId(draft.retry_of) })} · {timeLabel(priorReceipts.get(draft.client_submission_id).receipt.recorded_at)}</p>
                        {!priorReceipts.get(draft.client_submission_id).reviewed_at &&
                          <button type="button" className="text-button" disabled={busy}
                            onClick={() => operate(() => runtime.offline.reviewReceipt(actor, draft.retry_of))}>
                            {tr("Mark receipt reviewed for cleanup")}
                          </button>}
                      </div>}
                      {draft.receipt?.registration_status_at_recording && <p className="offline-receipt">
                        {tr("At submission")} · {tr(bookingLabel(draft.receipt.registration_status_at_recording))}
                      </p>}
                      {draft.receipt?.recorded_at && Number.isFinite(Date.parse(draft.receipt.recorded_at)) &&
                        <time dateTime={draft.receipt.recorded_at}>{timeLabel(draft.receipt.recorded_at)}</time>}
                      {draft.receipt?.outcome === "accepted" && draft.receipt.registration_id && <p className="offline-receipt">
                        {tr("Application reference")} <strong>{draft.receipt.registration_id}</strong>
                      </p>}
                    </details>
                    {serverRead?.id === draft.client_submission_id && <p role="status">
                      {tr("Server read at {{time}} · {{status}}", {
                        time: timeLabel(serverRead.at),
                        status: tr(serverRead.label),
                      })}
                    </p>}
                    {draft.reason_code && draft.receipt?.outcome !== "accepted" && (
                      <p className="small muted">
                        {guidance[draft.reason_code] ? tr(guidance[draft.reason_code]) :
                          draft.reason_code === "unknown_needs_reconcile"
                          ? tr(
                              "Unknown result after restart. Reconcile before another send.",
                            )
                          : tr(
                              "Review the server outcome before starting a new draft.",
                            )}
                      </p>
                    )}
                    {draft.receipt?.conflict_fields?.length > 0 && <p className="muted">
                      {tr("Contact details require review. Confirm the participant's identity with the organizer before trying again.")}
                    </p>}
                    {draft.documents?.map(doc => <div key={doc.operation_id} className="offline-document-row">
                      <FileRow name={doc.name} size={doc.size} mime={doc.mime_type}
                        status={fileStates[transfers[doc.operation_id] || doc.state]}>
                      <LocalDocumentPreview
                        name={doc.name}
                        mime={doc.mime_type}
                        load={async () => new Blob([await runtime.offline.documentBytes(actor, draft.client_submission_id, doc.operation_id)], {
                          type: doc.mime_type,
                        })}
                      />
                      {doc.state === "rejected" && <label className="field">
                        <span>{tr("Replace file")} {doc.name}</span>
                        <input type="file" accept={documentFileAccept} disabled={busy} onChange={event => {
                          const file = event.target.files[0];
                          event.target.value = "";
                          if (file) operate(() => runtime.offline.replaceRejectedDocument(actor, draft.client_submission_id, doc.operation_id, file));
                        }} />
                      </label>}
                      </FileRow>
                    </div>)}
                  </div>
                  <span className="status">{tr(stateLabels[draft.state])}</span>
                  <div className="record-actions">
                    {["duplicate", "rejected"].includes(draft.receipt?.outcome) && !Number.isFinite(draft.reviewed_at) &&
                      <button className="text-button" disabled={busy}
                        onClick={() => operate(() => runtime.offline.reviewReceipt(actor, draft.client_submission_id))}>
                        {tr("Mark receipt reviewed for cleanup")}
                      </button>}
                    {canEdit(draft) && (
                      <button
                        className="button button-quiet button-small"
                        disabled={busy || editing?.client_submission_id === draft.client_submission_id}
                        onClick={() =>
                          operate(async () => {
                            await runtime.offline.queue(
                              actor,
                              draft.client_submission_id,
                            );
                            setMessage(
                              "Draft added to the local pending queue. Nothing has been sent.",
                            );
                          })
                        }
                      >
                        {tr("Queue for manual sync")}
                      </button>
                    )}
                    {canEdit(draft) && <button className="text-button" disabled={busy || editing?.client_submission_id === draft.client_submission_id} onClick={() => {
                      if (!allowSwitch()) return;
                      changeForm(eventId, draft);
                      requestAnimationFrame(() => form.current?.elements.namedItem("first_name")?.focus());
                    }}>{tr("Edit local draft")}</button>}
                    {draft.receipt?.outcome === "accepted" && draft.receipt.registration_id &&
                      <button className="text-button" disabled={busy || !online} onClick={() => readServerRegistration(draft)}>
                        {tr("Check current application on server")}
                      </button>}
                    {serverRead?.id === draft.client_submission_id && serverRead.managed && actor.role === "organizer" &&
                      <button className="text-button" onClick={() => navigate("operations", {
                        event: draft.event_public_id, registration: draft.receipt.registration_id,
                      })}>{tr("Open application review")}</button>}
                    {canDelete(draft) && deleteId === draft.client_submission_id ? <>
                      <button className="button button-quiet button-small" disabled={busy} onClick={() => operate(async () => {
                        await runtime.offline.deleteDraft(actor, draft.client_submission_id);
                        if (editing?.client_submission_id === draft.client_submission_id) {
                          changeForm(eventId);
                        }
                        setDeleteId(null);
                      })}>{tr("Confirm delete this draft")}</button>
                      <button className="text-button" onClick={() => setDeleteId(null)}>{tr("Keep draft")}</button>
                    </> : canDelete(draft) && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => setDeleteId(draft.client_submission_id)}
                      >
                        {tr("Delete local draft")}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {batches
              .filter((batch) => batch.event_public_id === eventId && batch.state === "needs_review")
              .map((batch) => (
                <div className="notice" key={batch.batch_id}>
                  <strong>{tr("Submission result unknown")}</strong>
                  <p>
                    {tr(
                      "No new IDs will be created. Read the server receipt before another send.",
                    )}
                  </p>
                  <details><summary>{tr("View details")}</summary>{shortId(batch.batch_id)}</details>
                  <div className="form-actions">
                    <button
                      className="button button-quiet"
                      disabled={busy || !online}
                      onClick={() =>
                        operate(async () => {
                          const result = await runtime.manualSync.reconcile(
                            actor,
                            batch.batch_id,
                          );
                          setMessage(
                            result.state === "not_found"
                              ? "No receipt found. You may explicitly retry the exact saved batch with the same IDs."
                              : "Existing server receipt verified. No application was sent again.",
                          );
                        })
                      }
                    >
                      {tr("Reconcile saved batch")}
                    </button>
                    {batch.reconcile_status === "not_found" && (
                      <button
                        className="button"
                        disabled={busy || !online}
                        onClick={() =>
                          operate(async () => {
                            await runtime.manualSync.replayExact(
                              actor,
                              batch.batch_id,
                            );
                            setMessage(
                              "Same-ID batch result verified. No new submission IDs were created.",
                            );
                          })
                        }
                      >
                        {tr("Retry exact saved batch (same IDs)")}
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </section>
          <details className="offline-data-controls" onToggle={event => event.currentTarget.open && readSavedScopes()}>
            <summary>{tr("Clear downloaded registration data")}</summary>
            <p className="small muted">
              {tr(
                "Removes unused event downloads and completed registration receipts for this account. Keeps unsent drafts, unresolved receipts and all check-in data. Server registrations are unchanged.",
              )}
            </p>
            {savedScopes && <p>
              {tr("Kept on this device · {{rosters}} check-in rosters · {{actions}} check-in actions ({{unresolved}} unresolved) · {{operations}} other operation references", {
                ...savedScopes.attendance,
                operations: savedScopes.operations,
              })}
            </p>}
            {deleteConfirm ? (
              <div className="form-actions">
                <button
                  className="button button-quiet"
                  disabled={busy}
                  onClick={() =>
                    operate(async () => {
                      await runtime.offline.deleteActor(actor, {
                        confirmed: true,
                      });
                      setDeleteConfirm(false);
                      setMessage(
                        "Unused downloads and completed local registration receipts cleared.",
                      );
                    })
                  }
                >
                  {tr("Confirm clear completed registration data")}
                </button>
                <button
                  className="text-button"
                  onClick={() => setDeleteConfirm(false)}
                >
                  {tr("Keep local data")}
                </button>
              </div>
            ) : (
              <button
                className="button button-quiet"
                disabled={busy}
                onClick={() => setDeleteConfirm(true)}
              >
                {tr("Clear completed registration data")}
              </button>
            )}
          </details>
        </>
      )}
    </section>
  );
}
