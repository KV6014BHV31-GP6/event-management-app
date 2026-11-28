import { demoTransport, DEMO_PROFILE, PRESENTER_TOOLS } from "../demo-transport.js";
import { tr } from "../i18n/index.js";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RegistrationGroups } from "../RegistrationGroups.jsx";
import { DemoFormTemplate } from "../ApplicationFields.jsx";
import { createJourneyClient } from "../journey-api.js";
import { minimumRegistrationPayload } from "../minimum-registration.js";
import { OfflineDocuments } from "./OfflineDocuments.jsx";
import { documentFileAccept } from "../phase2-api.js";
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
    "Reconcile this unknown server result before deleting the individual record, or explicitly delete all local data for this account.",
  offline_record_locked:
    "This queued record is immutable. Use an explicit new draft for a correction.",
};
const localMessage = (error) =>
  messages[error?.code] ||
  error?.message ||
  "The local operation could not be confirmed.";
const stateLabels = {
  draft: "Draft",
  pending_sync: "Pending sync",
  syncing: "Syncing",
  synced: "Synced — not approved",
  failed: "Failed",
  needs_review: "Needs review / reconcile",
};
export default function OfflineWorkspace(props) {
  return <ActorWorkspace key={props.auth.offlineActor?.id ?? "locked"} {...props} />;
}
function ActorWorkspace({
  runtime,
  auth,
  initialEvent = "",
  navigate,
}) {
  const actor = auth.offlineActor;
  const [events, setEvents] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [eventId, setEventId] = useState(initialEvent);
  const [downloadId, setDownloadId] = useState(initialEvent);
  const [onlineEvents,setOnlineEvents]=useState([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [physicalOnline, setOnline] = useState(navigator.onLine);
  const simulation = useSyncExternalStore(demoTransport.subscribe,demoTransport.getSnapshot);
  const online = physicalOnline && !(DEMO_PROFILE && simulation.mode === "offline");
  const [storage, setStorage] = useState(null);
  const [retentionDays, setRetentionDays] = useState(7);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [consent, setConsent] = useState(false);
  const [unlockConfirmed, setUnlockConfirmed] = useState(false);
  const form = useRef(null);
  const picker = useRef(null);
  const submission = useRef(crypto.randomUUID());
  const lock = useRef(false);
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
    if (runtime.getSnapshot().offlineActor?.id !== actor.id) return;
    setEvents(savedEvents);
    setDrafts(savedDrafts);
    setBatches(savedBatches);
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
        await runtime.offline.purgeExpired(actor);
        await runtime.offline.recover(actor);
        if (current) await refresh();
      } catch (failure) {
        if (current) setError(localMessage(failure));
      }
    })();
    return () => {
      current = false;
    };
  }, [runtime, actor?.id]);
  const operate = async (operation) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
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
        await refresh();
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
  const download = () =>
    operate(async () => {
      if (!online) throw new Error("Reconnect before downloading an event.");
      const verified = await runtime.freshOfflineIdentity(actor);
      checkWorkspaceActor();
      const event = await runtime.api.getEvent(downloadId);
      checkWorkspaceActor();
      await runtime.offline.saveEvent(verified.actor, event, {
        verifiedOnline: true,
      });
      setEventId(event.public_id);
      setMessage(
        "Public event details downloaded and read back locally. Availability may change while offline.",
      );
    });
  const syncEvent = (targetEventId) =>
    operate(async () => {
      if (!online) throw new Error("Reconnect before syncing queued drafts.");
      if (actor.role === "leader") {
        const verified = await runtime.freshOfflineIdentity(actor);
        if (verified.actor.id !== actor.id || verified.actor.role !== "leader")
          throw new Error("The selected account or permissions changed. Local drafts remain locked.");
        checkWorkspaceActor();
        const event = await runtime.api.getEvent(targetEventId);
        if (event.workflow) {
          const client = createJourneyClient({
            authorize: async (operation) => {
              checkWorkspaceActor();
              return operation(verified.token, verified.actor);
            },
          });
          try {
            await client.get(`/events/${targetEventId}`);
          } catch (failure) {
            if (failure.status === 403)
              throw new Error("Your Leader account is not assigned to this event. Choose an assigned event or ask its Organizer. Your queued drafts are still on this device.");
            throw failure;
          }
        }
      }
      const result = await runtime.manualSync.sync(actor, targetEventId);
      setMessage("Server batch receipt verified. Synced records are pending, not approved.");
      if (result?.documentFailure) setError(result.documentFailure);
    });
  const save = (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const documents = picker.current.selected();
    operate(async () => {
      await runtime.offline.saveDraft(actor, {
        event_public_id: eventId,
        application: minimumRegistrationPayload(values),
        documents,
        client_submission_id: submission.current,
        syntheticConfirmed: consent,
        retentionDays,
      });
      setMessage(
        "Synthetic draft saved and read back from this device. Nothing has been sent to the server.",
      );
      form.current?.reset();
      picker.current?.clear();
      setConsent(false);
      submission.current = crypto.randomUUID();
    });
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
      setError(
        "This browser cannot report or persist local storage. Keep a separate synthetic test record.",
      );
    }
  };
  const selected = events.find((row) => row.event.public_id === eventId)?.event;
  return (
    <section className="offline-workspace">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{tr("LOCAL SYNTHETIC WORKSPACE")}</p>
          <h1>{tr("Offline registration drafts")}</h1>
          <p className="muted">
            {tr(
              "Capture synthetic test data on this device, then manually sync after reconnecting.",
            )}
          </p>
        </div>
        <span
          className={`status ${online ? "status-active" : "status-pending"}`}
        >
          {online ? tr("Connection available") : tr("Offline")}
        </span>
      </div>
      <div className="notice offline-privacy">
        <strong>{tr("SYNTHETIC DATA ONLY")}</strong>
        <p>
          {tr(
            "Do not enter real names, identity numbers, phone numbers, health information or documents. IndexedDB is not encrypted. Anyone with access to this device or browser tools may read local data.",
          )}
        </p>
        <details><summary>{tr("Device storage and retention")}</summary><p>
          {tr(
            "Browser eviction, private browsing, cleared site data or device failure can erase unsynced drafts. This localhost demonstration does not prove LAN, iPhone or production offline readiness.",
          )}
        </p></details>
      </div>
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
                  "A previously verified local actor is available for synthetic capture only. This is not current server authentication and does not protect data from another person using this device.",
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
              "Log in as the same leader or organizer that captured them. Logout retains drafts but locks access. A different account cannot open that queue through this app.",
            )}
          </p>
          <button className="button" onClick={() => navigate("login")}>
            {tr("Log in online")}
          </button>
        </div>
      ) : (
        <>
          <div className="notice">
            <strong>
              {auth.user
                ? tr("Account verified for this page")
                : tr("Cached local identity only")}
            </strong>
            <p>
              {tr(
                "Local capture may use your last verified identity. Every sync and event download requires a fresh online account and role check. Logout locks retained drafts; it does not encrypt them.",
              )}
            </p>
          </div>
          {message && (
            <div className="notice" role="status">
              {tr(message)}
            </div>
          )}
          {error && (
            <div className="notice notice-error" role="alert">
              {tr(error)}
            </div>
          )}
          <section className="form-surface offline-download">
            <h2>{tr("1. Download public event details")}</h2>
            <p className="small muted">
              {tr(
                "Download while online before capturing drafts. Only the selected event\u2019s public details are saved.",
              )}
            </p>
            <div className="offline-download-controls">
              <button className="button button-quiet" disabled={busy||!online} onClick={()=>operate(async()=>{
                if(!online)throw new Error("Reconnect before downloading an event.");
                await runtime.freshOfflineIdentity(actor);
                checkWorkspaceActor();
                const page=await runtime.api.getEvents({page:1,pageSize:24});
                checkWorkspaceActor();
                setOnlineEvents(page.data);
              })}>{tr("Load available events")}</button>
              <label className="field"><span>{tr("Online event")}</span><select value={downloadId} disabled={busy||!online} onChange={event=>setDownloadId(event.target.value)}><option value="">{tr("Choose an event")}</option>{downloadId&&!onlineEvents.some(event=>event.public_id===downloadId)&&<option value={downloadId}>{events.find(row=>row.event.public_id===downloadId)?.event.title||tr("Selected event")}</option>}{onlineEvents.map(event=><option key={event.public_id} value={event.public_id}>{event.title}</option>)}</select></label>
              <details><summary>{tr("Advanced event reference")}</summary>
              <label className="field">
                <span>{tr("Event public reference")}</span>
                <input
                  value={downloadId}
                  onChange={(event) => setDownloadId(event.target.value)}
                  placeholder={tr("21-character public event ID")}
                  maxLength={21}
                />
              </label>
              </details>
              <button
                className="button"
                onClick={download}
                disabled={busy || !online || downloadId.length !== 21}
              >
                {tr("Download selected event")}
              </button>
            </div>
          </section>
          <div className="editor-layout offline-capture">
            <section className="form-surface">
              <h2>{tr("2. Capture a synthetic draft")}</h2>
              <label className="field">
                <span>{tr("Downloaded event")}</span>
                <select
                  value={eventId}
                  onChange={(event) => setEventId(event.target.value)}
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
              {selected && (
                <p className="small muted">
                  {selected.location}{" "}
                  {tr("\xB7 Downloaded availability is not a reservation.")}
                </p>
              )}
              <form
                key={actor.id + ":" + eventId}
                method="dialog"
                ref={form}
                onSubmit={save}
                autoComplete="off"
              >
                <fieldset disabled={busy || !selected}>
                  <legend className="sr-only">
                    {tr("Synthetic participant details")}
                  </legend>
                  <DemoFormTemplate disabled={busy || !selected} />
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
                          required
                          maxLength={name === "national_id" ? 50 : 20}
                        />
                      </label>
                    ))}
                    <label className="field">
                      <span>{tr("Gender")}</span>
                      <select name="gender" required defaultValue="">
                        <option value="" disabled>
                          {tr("Choose an option")}
                        </option>
                        <option value="female">{tr("Female")}</option>
                        <option value="male">{tr("Male")}</option>
                      </select>
                    </label>
                    <RegistrationGroups />
                  </div>
                  <OfflineDocuments ref={picker} />
                  <label className="field">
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
                        "Expired local drafts are deleted when this account\u2019s workspace opens, including unsynced records.",
                      )}
                    </small>
                  </label>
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
                    disabled={!consent || busy || !selected}
                  >
                    {tr("Save draft on this device")}
                  </button>
                </fieldset>
              </form>
            </section>
            <aside className="form-context">
              <h3>{tr("Local storage")}</h3>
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
                {tr("Request persistent storage")}
              </button>
              {storage && (
                <p className="small">
                  {storage.retained
                    ? tr("Persistence granted by browser.")
                    : tr("Persistence not granted; eviction remains possible.")}
                  {storage.quota !== null &&
                    tr("{{used}} KiB used of {{quota}} KiB reported.", {
                      used: Math.round(storage.usage / 1024),
                      quota: Math.round(storage.quota / 1024),
                    })}
                </p>
              )}
            </aside>
          </div>
          <section className="offline-queue">
            <div className="section-heading">
              <h2>{tr("3. Local queue")}</h2>
              <button
                className="button button-quiet button-small"
                disabled={busy}
                onClick={() => operate(refresh)}
              >
                {tr("Read local records")}
              </button>
            </div>
            <p className="small muted">
              {drafts.length}{" "}
              {tr(
                "local records. Names and identity details are hidden from this summary. Synced means recorded by the server, not approved.",
              )}
            </p>
            {!online && <p className="notice">
              {tr(DEMO_PROFILE && simulation.mode === "offline"
                ? "Open Demo tools and select Restore Connection before syncing."
                : "Reconnect before syncing queued drafts.")}
            </p>}
            <p className="small muted">{tr("Sync this event sends the queued drafts for that event.")}</p>
            <div className="registration-list">
              {drafts.map((draft, index) => (
                <article
                  className="registration-row"
                  key={draft.client_submission_id}
                >
                  <div className="record-main">
                    <h3>
                      {tr("Local synthetic draft")} {index + 1}
                    </h3>
                    <p className="small muted">
                      {tr("Reference ending")}{" "}
                      {draft.client_submission_id.slice(-8)}
                    </p>
                    <p className="small muted">
                      {events.find(
                        (row) => row.event.public_id === draft.event_public_id,
                      )?.event.title || tr("Downloaded event")}
                    </p>
                    {draft.reason_code && (
                      <p className="small muted">
                        {draft.reason_code === "unknown_needs_reconcile"
                          ? tr(
                              "Unknown result after restart. Reconcile before another send.",
                            )
                          : tr(
                              "Review the server outcome before starting a new draft.",
                            )}
                      </p>
                    )}
                    {draft.documents?.map(doc => <p key={doc.operation_id} className="small">
                      {doc.name} · {tr({
                        local: "Saved on this device",
                        unknown: "Upload outcome unknown. Sync this event to check the original receipt.",
                        rejected: "Upload refused. Replace this file before syncing again.",
                        uploaded: "File received by server",
                      }[doc.state])}
                      {doc.state === "rejected" && <label className="field">
                        <span>{tr("Replace file")} {doc.name}</span>
                        <input type="file" accept={documentFileAccept} disabled={busy} onChange={event => {
                          const file = event.target.files[0];
                          event.target.value = "";
                          if (file) operate(() => runtime.offline.replaceRejectedDocument(actor, draft.client_submission_id, doc.operation_id, file));
                        }} />
                      </label>}
                    </p>)}
                  </div>
                  <span className="status">{tr(stateLabels[draft.state])}</span>
                  <div className="record-actions">
                    {draft.state === "draft" && (
                      <button
                        className="button button-small"
                        disabled={busy}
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
                    {draft.state === "pending_sync" && !draft.batch_id && (
                      <button type="button" className="button button-small" disabled={busy || !online}
                        onClick={() => syncEvent(draft.event_public_id)}>
                        {tr("Sync this event")}
                      </button>
                    )}
                    {!draft.batch_id && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          operate(() =>
                            runtime.offline.deleteDraft(
                              actor,
                              draft.client_submission_id,
                            ),
                          )
                        }
                      >
                        {tr("Delete local draft")}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            <div className="form-actions">
              <button
                className="button"
                disabled={
                  busy ||
                  !online ||
                  !drafts.some(
                    (row) =>
                      row.event_public_id === eventId &&
                      row.state === "pending_sync" &&
                      !row.batch_id,
                  )
                }
                onClick={() => syncEvent(eventId)}
              >
                {tr("Manually sync selected event")}
              </button>
            </div>
            {batches
              .filter((batch) => batch.state === "needs_review")
              .map((batch) => (
                <div className="notice" key={batch.batch_id}>
                  <strong>{tr("Saved batch needs reconciliation")}</strong>
                  <p>
                    {tr(
                      "No new IDs will be created. Read the server receipt before another send.",
                    )}{" "}
                    · {batch.batch_id.slice(-8)}
                  </p>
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
          <details className="offline-data-controls">
            <summary>{tr("Delete local data")}</summary>
            <p className="small muted">
              {tr(
                "Deletes downloaded events, drafts and local receipts for this account on this device. It does not cancel server registrations. Unknown results may still exist on the server.",
              )}
            </p>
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
                        "This account’s local data was deleted. Server registrations were not changed.",
                      );
                    })
                  }
                >
                  {tr("Confirm delete all local data")}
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
                {tr("Delete all local data for this account")}
              </button>
            )}
          </details>
        </>
      )}
    </section>
  );
}
