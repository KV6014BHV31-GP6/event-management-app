import React, { useEffect, useRef, useState } from "react";
import "./participant.css";
import { locale, tr } from "./i18n/index.js";
import { ParticipantWaitlist } from "./ParticipantWaitlist.jsx";
import { createJourneyClient } from "./journey-api.js";
import { PrivateDocuments } from "./PrivateDocuments.jsx";
import { loadRegistrationOptions, storedAgeLabel, storedIncomeLabel } from "./RegistrationGroups.jsx";

const validRegistrationId = value => /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value);
function recordDate(value, zone) {
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return tr("Unavailable");
  try {
    return new Intl.DateTimeFormat(locale(), {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
      timeZoneName: "short", timeZone: zone || "Asia/Kuala_Lumpur",
    }).format(new Date(value));
  } catch {
    return tr("Unavailable");
  }
}

function channelLabel(value, titleCase) {
  return value === "whatsapp_manual" ? tr("Manual WhatsApp sharing") : titleCase(value);
}

function CopyApplication({record, titleCase, readAt}) {
  const [result, setResult] = useState("");
  const [manual, setManual] = useState("");
  const copy = async () => {
    const text = [
      [tr("Event"), record.event_title || tr("Unavailable")], [tr("Event reference"), record.event_public_id || record.event_id],
      [tr("Application reference"), record.id],
      ...([record.first_name, record.last_name].some(Boolean) ? [[tr("Participant"), [record.first_name, record.last_name].filter(Boolean).join(" ")]] : []),
      [tr("Submitted on"), recordDate(record.created_at, record.event_timezone)],
      ...(record.event_start_time ? [[tr("Event date"), recordDate(record.event_start_time, record.event_timezone)]] : []),
      [tr("Status"), titleCase(record.status)], [tr("Channel"), channelLabel(record.channel, titleCase)],
      ...(readAt ? [[tr("Last read"), recordDate(readAt.toISOString(), record.event_timezone)]] : []),
    ].map(([label,value]) => label + ": " + value).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setManual("");
      setResult("Application summary copied.");
    } catch {
      setManual(text);
      setResult("Select and copy the application summary.");
    }
  };
  return <div><button className="button button-quiet button-small" onClick={copy}>{tr("Copy application summary")}</button>
    {result && <p role="status">{tr(result)}</p>}
    {manual && <textarea readOnly aria-label={tr("Application summary")} value={manual} onFocus={e => e.currentTarget.select()}/>}
  </div>;
}

function OfferExpiry({expiresAt, zone}) {
  const [now, setNow] = useState(Date.now);
  const until = Date.parse(expiresAt);
  useEffect(() => {
    if (!Number.isFinite(until) || now >= until) return;
    const update = () => setNow(Date.now());
    const timer = window.setTimeout(update, Math.max(1, Math.min(60000, until - Date.now())));
    window.addEventListener("focus", update);
    return () => {window.clearTimeout(timer); window.removeEventListener("focus", update);};
  }, [until, now]);
  if (!Number.isFinite(until)) return null;
  return <p>{tr("Offer expires")} · {recordDate(expiresAt, zone)} · {now < until
    ? tr("Minutes remaining: {{minutes}}", {minutes: Math.ceil((until - now) / 60000)})
    : tr("Refresh this application to confirm the current offer.")}</p>;
}

function RecordOutcome({ record }) {
  if (record.status === "rejected" || record.review_state === "correction_requested" || record.correction_reason) {
    return <p>{tr("Review reason")} &middot; {record.correction_reason || record.review_reason || tr("No reason provided")}</p>;
  }
  if (record.status === "waiting") {
    return <><p>{Number.isInteger(record.waiting_position) && record.waiting_position > 0
      ? <>{tr("Waiting list position")} &middot; {record.waiting_position}</>
      : tr("Waiting")}</p>
      {record.offer?.state === "offered" && record.offer.expires_at && <OfferExpiry expiresAt={record.offer.expires_at} zone={record.event_timezone}/>}
    </>;
  }
  return null;
}

function CancellationAction({record, managed, runtime, auth, controller, organizer, busy, uncertain, onCancel}) {
  const [eligibility, setEligibility] = useState(managed === false ? "allowed" : "loading");
  const [confirm, setConfirm] = useState(false);
  const cancelButton = useRef(null), keepButton = useRef(null);
  useEffect(() => { if (confirm) keepButton.current?.focus(); }, [confirm]);
  const dismiss = () => {setConfirm(false); cancelButton.current?.focus();};
  useEffect(() => {
    let current = true;
    setConfirm(false);
    if (typeof record.can_cancel === "boolean") {setEligibility(record.can_cancel ? "allowed" : "blocked"); return () => {current = false;};}
    if (managed === false) {setEligibility("allowed"); return () => {current = false;};}
    if (managed !== true) {setEligibility("unavailable"); return () => {current = false;};}
    setEligibility("loading");
    const client = createJourneyClient({authorize: fn => runtime.withVerifiedAccount((token, actor) => {
      if (actor?.id !== auth.user?.id) throw new Error("The selected account changed.");
      return fn(token, actor);
    })});
    client.get('/registrations/' + record.id).then(data => {
      if (data?.registration?.id !== record.id || data.registration.event_id !== record.event_id ||
          !Array.isArray(data.allowed_actions)) throw new Error("Unverified booking");
      if (current) setEligibility(data.allowed_actions.includes('cancel') ? "allowed" : "blocked");
    }).catch(() => {if (current) setEligibility("unavailable");});
    return () => {current = false;};
  }, [managed, runtime, auth.user?.id, auth.revision, record.id, record.event_id, record.status, record.can_cancel]);
  if (!["pending", "approved", "waiting"].includes(record.status)) return null;
  return <>
    <button ref={cancelButton} className="button button-quiet button-small" disabled={busy || controller.locked(record.id) || uncertain || eligibility !== "allowed"}
      onClick={() => setConfirm(true)}>{tr("Cancel")}</button>
    {eligibility !== "allowed" && <p className="small muted">{eligibility === "loading" ? tr("Loading registration details…") :
      i18nLanguage() === "ms" ? "Pembatalan tidak tersedia. Semak butiran tempahan." : "Cancellation is unavailable. Check the booking details."}</p>}
    {confirm && <div className="cancel-confirm" onKeyDown={event => {if (event.key === "Escape") {event.preventDefault(); dismiss();}}}><p>{i18nLanguage() === "ms" ? "Batalkan pendaftaran ini? Tempat yang dilepaskan mungkin ditawarkan kepada orang dalam senarai menunggu." : "Cancel this registration? The released place may be offered to someone on the waiting list."}</p>
      <button className="button button-small" disabled={busy || controller.locked(record.id) || uncertain || eligibility !== "allowed"}
        onClick={() => {setConfirm(false); onCancel(record);}}>{tr("Confirm cancellation")}</button>
      <button ref={keepButton} className="text-button" onClick={dismiss}>{tr("Keep registration")}</button>
    </div>}
  </>;
}
const i18nLanguage = () => locale().startsWith('ms') ? 'ms' : 'en';

function ApplicationMetadata({organizer, children}) {
  if (organizer) return children;
  return <details className="participant-detail-meta">
    <summary>{i18nLanguage() === "ms" ? "Butiran permohonan lanjut" : "More application details"}</summary>
    {children}
  </details>;
}

function BookingStatus({record, Status}) {
  const offer = record.status === "waiting" && record.offer?.state === "offered";
  const expiry = offer ? Date.parse(record.offer.expires_at) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(expiry) || expiry <= Date.now()) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(expiry - Date.now() + 1, 2147483647));
    return () => window.clearTimeout(timer);
  }, [expiry, now]);
  const label = record.status === "waiting" && record.offer_expired ? tr("Offer expired")
    : offer ? (expiry > now ? tr("Place on hold") : tr("Offer expired"))
    : record.status === "approved" && record.confirmation_method === "automatic" ? tr("Automatically confirmed")
    : record.status === "approved" && record.confirmation_method === "accepted" ? tr("Confirmed") : null;
  return label ? <span className={"status status-" + record.status}>{label}</span> : <Status value={record.status} />;
}

export function ShellRegistrationList({ organizer, runtime, auth, route, navigate, useController, Notice, Status, Link, Icon, titleCase, eventContext }) {
  const selected = route.registration;
  const [eventFilter, setEventFilter] = useState(route.event || "");
  const listRoute = useRef(route.event);
  useEffect(() => {
    if (!selected && listRoute.current !== route.event) {
      listRoute.current = route.event;
      setEventFilter(route.event || "");
    }
  }, [selected, route.event]);
  const [eventRead, setEventRead] = useState(null);
  const [eventRetry, setEventRetry] = useState(0);
  const context = eventContext || eventRead?.event;
  const scopedEvent = context?.public_id === route.event && Number.isSafeInteger(context?.id) && context.id > 0 ? context : null;
  const inContext = row => scopedEvent && row.event_id === scopedEvent.id &&
    (!row.event_public_id || row.event_public_id === scopedEvent.public_id);
  const [catalogue, setCatalogue] = useState(null);
  const matchedEvent = row => {
    if (inContext(row)) return scopedEvent;
    const event = catalogue?.get(row.event_id);
    return event && (!row.event_public_id || event.public_id === row.event_public_id) ? event : null;
  };
  const displayRecord = row => {
    const event = matchedEvent(row);
    if (!event) return row;
    return {...row, event_public_id: row.event_public_id || event.public_id,
      event_title: row.event_title || event.title, event_start_time: row.event_start_time || event.start_time,
      event_timezone: row.event_timezone || event.timezone || event.workflow?.timezone};
  };
  const canReviewManaged = row => {
    const event = matchedEvent(row);
    return Boolean(event?.workflow || event?.managed === true);
  };
  const view = organizer ? "manage" : "registrations";
  const detailHeading = useRef(null);
  const lastViewed = useRef("");
  const list = useRef(null);
  const [state, controller] = useController(
    runtime.store("records", {
      mode: organizer ? "organizer" : "my",
    }),
  );
  const needsCatalogue = !route.event && state.status === "ready" && state.records.some(row =>
    !row.event_title || !row.event_start_time || !row.event_timezone || organizer || row.id === selected);
  useEffect(() => {
    if (!needsCatalogue || catalogue || !(organizer ? runtime.api?.getOrganizerEvents : runtime.api?.getEvents)) return;
    const request = new AbortController();
    async function readPages(read) {
      const rows = new Map();
      let pages = 1;
      for (let page = 1; page <= pages && page <= 5; page++) {
        if (request.signal.aborted) return;
        const response = await read({page, pageSize: 100, signal: request.signal});
        if (request.signal.aborted) return;
        if (response.page !== page || !Number.isSafeInteger(response.total_pages) || !Array.isArray(response.data))
          throw new Error("Invalid event catalogue");
        pages = response.total_pages;
        for (const event of response.data) {
          if (organizer && event.organizer_id !== auth.user.id) throw new Error("Unverified event owner");
          if (Number.isSafeInteger(event.id) && event.id > 0 && /^[A-Za-z0-9_-]{21}$/.test(event.public_id))
            rows.set(event.id, rows.has(event.id) ? null : event);
        }
      }
      return rows;
    }
    const read = organizer
      ? runtime.withVerifiedAccount((token, actor) => readPages(options =>
          runtime.api.getOrganizerEvents(token, options, actor)), {roles: ["organizer"]})
      : readPages(options => runtime.api.getEvents(options));
    read.then(rows => { if (!request.signal.aborted) setCatalogue(rows); })
      .catch(() => { if (!request.signal.aborted) setCatalogue(new Map()); });
    return () => request.abort();
  }, [needsCatalogue, catalogue, organizer, runtime, auth.user?.id, auth.revision]);
  const needsEvent = /^[A-Za-z0-9_-]{21}$/.test(route.event || "") && !eventContext && state.status === "ready" &&
    state.records.some(row => (!selected || row.id === selected) && (!row.event_public_id || row.event_public_id === route.event && (!row.event_title || organizer || !!selected)));
  useEffect(() => {
    if (!needsEvent || !runtime.api?.getEvent) return;
    const request = new AbortController();
    runtime.api.getEvent(route.event, {signal: request.signal}).then(event => {
      if (request.signal.aborted) return;
      if (event?.public_id !== route.event || !Number.isSafeInteger(event.id) || event.id < 1)
        throw new Error("Unverified event reference");
      setEventRead({id: route.event, event: {...event, managed: Boolean(event.workflow)}});
    }).catch(() => {
      if (!request.signal.aborted) setEventRead({id: route.event, error: true});
    });
    return () => request.abort();
  }, [runtime, route.event, needsEvent, eventRetry]);
  const [confirm, setConfirm] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelMessage, setCancelMessage] = useState("");
  const uncertainCancel = useRef(new Set());
  const cancelFlight = useRef(false);
  const organizerCancel = async (record) => {
    if (cancelFlight.current || uncertainCancel.current.has(record.id)) return;
    cancelFlight.current = true;
    setCancelBusy(true);
    setCancelMessage("");
    try {
      const result = await runtime.withVerifiedAccount(
        (token) => runtime.api.organizerCancelRegistration(record.id, token),
        {
          roles: ["organizer"],
        },
      );
      if (
        result.id !== record.id ||
        result.event_id !== record.event_id ||
        result.participant_id !== record.participant_id ||
        result.created_by_user_id !== record.created_by_user_id ||
        result.status !== "cancelled"
      )
        throw new Error("Unknown cancellation result");
      setCancelMessage("Cancellation saved. Reading current records…");
      await controller.load();
      setCancelMessage(controller.state.status === "ready"
        ? "The server cancelled this registration. Current records have been read again."
        : "Cancellation saved. Refresh to read the latest status.");
    } catch (error) {
      const known = [400, 401, 403, 404, 409, 422, 429].includes(error.status);
      if (!known) uncertainCancel.current.add(record.id);
      setCancelMessage(
        known
          ? error.message
          : "The action result is unknown. Do not send it again. Refresh the records and ask the organiser to check.",
      );
    } finally {
      cancelFlight.current = false;
      setCancelBusy(false);
    }
  };
  useEffect(() => {
    controller.accountChanged();
    controller.load(selected ? "" : undefined);
  }, [controller, auth.user?.id, auth.revision]);
  useEffect(() => {
    if (selected) {
      if (lastViewed.current !== selected) detailHeading.current?.focus();
      lastViewed.current = selected;
    } else if (lastViewed.current && list.current) {
      const button = list.current.querySelector(`[data-view-registration="${lastViewed.current}"]`);
      if (button) {
        button.focus();
        lastViewed.current = "";
      }
    }
  }, [selected, state.status]);
  const busy = controller.busy || cancelBusy;
  const [lastRead, setLastRead] = useState(null);
  useEffect(() => {
    if (state.status === "ready") setLastRead(new Date());
  }, [state.status, state.records]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && state.status === "ready" && !busy && !confirm)
        controller.load(selected ? "" : undefined);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [controller, busy, confirm, selected, state.status]);
  const timestamp = lastRead && state.status === "ready" && <p className="small muted">{tr("Last read")} &middot; <time
    dateTime={lastRead.toISOString()}>{lastRead.toLocaleTimeString(locale())}</time></p>;
  const candidate = state.status === "ready" && state.records.find(row =>
    row.id === selected && (organizer || row.created_by_user_id === auth.user?.id));
  const matchingEvent = !route.event || (candidate?.event_public_id
    ? candidate.event_public_id === route.event : inContext(candidate || {}));
  const listed = matchingEvent && candidate;
  useEffect(() => {
    if (organizer && listed) controller.detail(listed.id);
  }, [organizer, controller, listed]);
  const [memberRead, setMemberRead] = useState(null);
  const readMember = !organizer && listed && runtime.api?.getOwnedRegistrationDetail;
  useEffect(() => {
    let current = true;
    if (readMember) {
      runtime.withVerifiedAccount(token => runtime.api.getOwnedRegistrationDetail(selected, token),
        {roles: ["user"]}).then(record => {
        if (record?.id !== selected || record.created_by_user_id !== auth.user?.id ||
            record.event_id !== listed.event_id || record.participant_id !== listed.participant_id)
          throw new Error("The registration details could not be verified.");
        if (current) setMemberRead({listed, record});
      }).catch(() => {
        if (current) setMemberRead({listed, error: true});
      });
    }
    return () => { current = false; };
  }, [runtime, selected, listed, readMember, auth.user?.id, auth.revision]);
  const [groupRead, setGroupRead] = useState(null);
  const groupScope = [auth.user?.id, auth.revision, selected].join(":");
  const groupRecord = listed && (organizer
    ? state.detail?.id === selected && state.detail
    : readMember ? memberRead?.listed === listed && memberRead.record : listed);
  const needsGroupNames = !!(groupRecord?.age_group_code || groupRecord?.income_band_code);
  useEffect(() => {
    if (!selected || !auth.user || !needsGroupNames) return;
    const request = new AbortController();
    loadRegistrationOptions({signal: request.signal}).then(options => {
      if (!request.signal.aborted) setGroupRead({scope: groupScope, options});
    }).catch(() => {
      if (!request.signal.aborted) setGroupRead({scope: groupScope, options: null});
    });
    return () => request.abort();
  }, [selected, groupScope, needsGroupNames]);
  const groupOptions = groupRead?.scope === groupScope ? groupRead.options : null;
  if (selected) {
    const memberDetail = readMember ? memberRead?.listed === listed && memberRead.record : listed;
    const rawDetail = listed && (organizer ? state.detail?.id === selected && state.detail : memberDetail);
    const detail = rawDetail && displayRecord({...listed, ...rawDetail});
    const publicId = detail?.event_public_id || listed?.event_public_id;
    const managedReview = detail && publicId && canReviewManaged(detail);
    const memberBooking = !organizer && auth.user?.role === "user" && !auth.checking && !auth.identityBlocked &&
      readMember && managedReview && validRegistrationId(detail.id) && /^[A-Za-z0-9_-]{21}$/.test(publicId);
    return <section className="form-surface record-detail" aria-labelledby="application-detail-title">
      <h1 id="application-detail-title" ref={detailHeading} tabIndex={-1}>{tr("Application details")}</h1>
      <button className="button button-quiet" onClick={() => {
        if (window.history.state?.fromApplicationList) window.history.back();
        else navigate(view, {event: route.event});
      }}>{tr("Back to applications")}</button>
      <Notice error={state.status === "error" || state.detailStatus === "error"}>
        {state.message || state.detailMessage}
      </Notice>
      {state.status === "ready" && !listed && (candidate && !candidate.event_public_id && route.event && needsEvent && !scopedEvent
        ? (eventRead?.id === route.event && eventRead.error
          ? <Notice error>{tr("Event details are unavailable.")} <button className="text-button" onClick={() => setEventRetry(n => n + 1)}>{tr("Retry")}</button></Notice>
          : <p role="status">{tr("Loading event details\u2026")}</p>)
        : <Notice error>{tr("This application is unavailable.")}</Notice>)}
      <button className="button button-quiet" disabled={busy || state.status === "loading"} onClick={() => controller.load("")}>{tr("Refresh")}</button>
      {timestamp}
      {readMember && memberRead?.listed !== listed && <p role="status">{tr("Loading registration details\u2026")}</p>}
      {readMember && memberRead?.listed === listed && memberRead.error && <Notice error>{tr("The registration details could not be verified.")}</Notice>}
      {detail && <>
        <h2>{detail.event_title || listed.event_title || tr("Community event application")}</h2>
        {!organizer && <div className="participant-detail-summary">
          <BookingStatus record={detail} Status={Status}/>
          {detail.event_start_time && <p>{tr("Event date")} · {recordDate(detail.event_start_time, detail.event_timezone)}</p>}
        </div>}
        <ApplicationMetadata organizer={organizer}><dl className="receipt">
          <dt>{tr("Reference")}</dt>
          <dd>{detail.id}</dd>
          <dt>{tr("Event reference")}</dt>
          <dd>{detail.event_id}</dd>
          <dt>{tr("Participant")}</dt>
          <dd>
            {[detail.first_name, detail.last_name]
              .filter(Boolean)
              .join(" ") || tr("Name unavailable")}
          </dd>
          <dt>{tr("Status")}</dt>
          <dd>
            <BookingStatus record={detail} Status={Status}/>
          </dd>
          <dt>{tr("Income group (optional)")}</dt>
          <dd>{storedIncomeLabel(detail, groupOptions)}</dd>
          <dt>{tr("Channel")}</dt>
          <dd>{channelLabel(detail.channel, titleCase)}</dd>
          <dt>{tr("Submitted on")}</dt><dd>{recordDate(detail.created_at, detail.event_timezone)}</dd>
          {detail.event_start_time && <><dt>{tr("Event date")}</dt><dd>{recordDate(detail.event_start_time, detail.event_timezone)}</dd></>}
          {[
            ["Age group", detail.age_group_code && storedAgeLabel(detail, groupOptions)], ["Date of birth", detail.date_of_birth],
            ["Gender", detail.gender && titleCase(detail.gender)], ["Phone", detail.phone],
            ["Address", !organizer && detail.address], ["National ID", !organizer && detail.national_id],
            ["Marital status", detail.marriage_status && titleCase(detail.marriage_status)],
            ["Medical record", !organizer && detail.medical_record], ["Source", detail.source_kind && channelLabel(detail.source_kind, titleCase)],
          ].filter(([,value]) => value != null && value !== "" && value !== false).map(([label,value]) =>
            <React.Fragment key={label}><dt>{tr(label)}</dt><dd>{value}</dd></React.Fragment>)}
        </dl></ApplicationMetadata>
        {(organizer || detail.status !== "waiting" || !readMember) && <RecordOutcome record={detail} />}
        {!organizer && readMember && memberDetail && typeof detail.can_cancel === "boolean" && auth.user?.role === "user" && validRegistrationId(detail.id) &&
          <ParticipantWaitlist key={detail.id + ':' + auth.revision} runtime={runtime} auth={auth} registrationId={detail.id}
            navigate={navigate} initialOutcome={detail} eventTimeZone={detail.event_timezone} onChanged={() => controller.load("")}/>}
        {memberBooking && <Link view="operations" params={{event: publicId, registration: detail.id}}
          className="button button-small">{tr("Continue saved application")}</Link>}
        <CopyApplication key={detail.id} record={detail} titleCase={titleCase} readAt={lastRead}/>
        {organizer && detail.status === "pending" && managedReview && validRegistrationId(detail.id) && (
          <Link view="operations" params={{ event: publicId, registration: detail.id }}
            className="button button-small">
            {tr("Review application")}
          </Link>
        )}
        {organizer && !managedReview && detail.status === "pending" && <button className="button button-small"
          disabled={controller.locked(detail.id)} onClick={() => controller.approve(detail.id)}>{tr("Approve")}</button>}
        <Notice error={state.actionError}>{state.actionMessage}</Notice>
        <PrivateDocuments
          runtime={runtime}
          recordId={detail.id}
          contextLabel={[detail.event_title, detail.id].filter(Boolean).join(" / ")}
          files={detail.supporting_documents || []}
        />
      </>}
    </section>;
  }
  const eventKey = row => row.event_public_id || String(row.event_id);
  const decorated = state.records.map(displayRecord);
  if (!organizer) decorated.sort((a,b) => Number(b.offer?.state === "offered" && Date.parse(b.offer.expires_at) > Date.now()) - Number(a.offer?.state === "offered" && Date.parse(a.offer.expires_at) > Date.now()));
  const records = organizer && eventFilter ? decorated.filter(row => eventKey(row) === eventFilter) : decorated;
  const eventOptions = new Map(decorated.map(row => [eventKey(row), row.event_title || String(row.event_id)]));
  return (
    <section className="registrations">
      {organizer && <label className="field"><span>{tr("Filter by event")}</span><select value={eventFilter}
        onChange={e => {
          const next = e.target.value;
          setEventFilter(next);
          navigate(view, next ? {event: next} : {});
        }}><option value="">{tr("All events")}</option>
        {eventFilter && !eventOptions.has(eventFilter) && <option value={eventFilter}>{eventFilter}</option>}
        {[...eventOptions].map(([id,title]) => <option value={id} key={id}>{title}</option>)}
      </select></label>}
      <div className="registration-filters">
        <label className="registration-status-filter" htmlFor="registrations-status-filter">
          <span>{tr("Status")}</span>
          <select id="registrations-status-filter" value={state.filter} disabled={busy}
            onChange={event => {setConfirm(null); controller.load(event.target.value);}}>
            {["", "pending", "approved", "waiting", "rejected", "cancelled"].map(status =>
              <option key={status} value={status}>{status ? titleCase(status) : tr("All")}</option>)}
          </select>
        </label>
        <button className="refresh-records" disabled={busy} onClick={() => controller.load()}>
          <Icon name="calendar" size={16} />{tr("Refresh")}
        </button>
      </div>
      <Notice error={state.status === "error"}>{state.message}</Notice>
      {timestamp}
      <Notice error={state.actionError}>{state.actionMessage}</Notice>
      <Notice>{cancelMessage}</Notice>
      {state.status === "loading" && (
        <div className="loading-state">
          <span className="spinner" />
          {tr("Reading your registrations\u2026")}
        </div>
      )}
      {eventFilter === route.event && needsEvent && !scopedEvent &&
        (eventRead?.id === route.event && eventRead.error
          ? <p role="alert">{tr("Event details are unavailable.")} <button className="text-button" onClick={() => setEventRetry(n => n + 1)}>{tr("Retry")}</button></p>
          : <p role="status">{tr("Loading event details\u2026")}</p>)}
      {state.status === "ready" && !records.length && !(eventFilter === route.event && needsEvent && !scopedEvent) && (
        <div className="empty-state">
          <Icon name="ticket" size={38} />
          <h2>{tr("No registrations here yet")}</h2>
          <p>
            {state.filter
              ? tr("Try a different status.")
              : tr("Find an event and start your next community moment.")}
          </p>
          {!organizer && (
            <Link view="events" className="button">
              {tr("Browse events")}
              <Icon name="arrow" size={17} />
            </Link>
          )}
        </div>
      )}
      <div className="registration-list" ref={list}>
        {records.map((record) => (
          <article className="registration-row" key={record.id}>
            <div className="record-main">
              <h3 id={"booking-heading-" + record.id}>
                {organizer
                  ? [record.first_name, record.last_name]
                      .filter(Boolean)
                      .join(" ") || tr("Participant application")
                  : record.event_title || tr("Community event application")}
              </h3>
              <BookingStatus record={record} Status={Status}/>
              {organizer ? <>
                <p className="record-reference">{tr("Application reference")} · <span>{record.id}</span></p>
                <p className="small muted">{tr("Submitted on")} &middot; {recordDate(record.created_at, record.event_timezone)} · {channelLabel(record.channel, titleCase)}</p>
              </> : <details className="participant-record-meta">
                <summary>{i18nLanguage() === "ms" ? "Butiran permohonan" : "Application details"}</summary>
                <p className="record-reference">{tr("Application reference")} · <span>{record.id}</span></p>
                <p className="small muted">{tr("Submitted on")} &middot; {recordDate(record.created_at, record.event_timezone)} · {channelLabel(record.channel, titleCase)}</p>
              </details>}
              {record.event_start_time && <p>{tr("Event date")} &middot; {recordDate(record.event_start_time, record.event_timezone)}</p>}
              {organizer && record.event_title && <p>{record.event_title}</p>}
              {(organizer || record.status !== "waiting") && <RecordOutcome record={record} />}
              {!organizer && record.status === "waiting" && validRegistrationId(record.id) &&
                <ParticipantWaitlist key={record.id + ':' + auth.revision} compact runtime={runtime} auth={auth}
                  registrationId={record.id} initialOutcome={record} eventTimeZone={record.event_timezone} navigate={navigate} onChanged={() => controller.load()}/>}

            </div>
            <div className="record-actions" aria-labelledby={"booking-heading-" + record.id}>
              <button
                    className="button button-small"
                    disabled={busy}
                    data-view-registration={record.id}
                    onClick={() => {
                      navigate(view, {event: record.event_public_id, registration: record.id}, {fromApplicationList: true});
                    }}
                  >
                    {tr("View")}
                  </button>
              {!organizer && typeof record.can_cancel === "boolean" && <Link view="whatsapp" params={{registration:record.id}} className="button button-quiet button-small">WhatsApp</Link>}
              {organizer && record.status === "pending" && record.event_public_id && canReviewManaged(record) && validRegistrationId(record.id) && (
                <Link view="operations" params={{event: record.event_public_id, registration: record.id}}
                  className="button button-quiet button-small">{tr("Review application")}</Link>)}
              <CancellationAction record={record} managed={matchedEvent(record) ? canReviewManaged(record) : null}
                runtime={runtime} auth={auth} controller={controller} organizer={organizer} busy={busy}
                uncertain={uncertainCancel.current.has(record.id)} onCancel={row => organizer ? organizerCancel(row) : controller.cancel(row.id, {confirmed:true})}/>

            </div>

          </article>
        ))}
      </div>
      <p className="small muted registration-footnote">
        {organizer
          ? tr(
              "Only applications returned for your organizer account are shown.",
            )
          : tr("Guest applications are not linked to your account.")}
      </p>
    </section>
  );
}
