import React, { useEffect, useRef, useState } from "react";
import "./participant.css";
import "./booking-polish.css";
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

function ReviewReason({record, reason}) {
  const message = reason || record.correction_reason || record.review_reason;
  if (!message && record.status !== "rejected" && record.review_state !== "correction_requested") return null;
  return <p>{tr("Review reason")} · {message || tr("No reason provided")}</p>;
}

function WaitingPosition({record}) {
  const position = record.waitlist_position ?? record.waiting_position;
  return record.status === "waiting" && !record.offer_expired && !record.offer &&
    Number.isSafeInteger(position) && position > 0
    ? <p>{tr("Waiting list position")} · {position}</p> : null;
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

// The operations endpoint reports booking_state, while the record list uses status.
function BookingStatus({record, booking = record.status, review, offer = record.offer, staff}) {
  const waiting = ["waiting", "waitlisted", "offered"].includes(booking);
  const held = waiting && (booking === "offered" || offer?.state === "offered");
  const expiry = held ? Date.parse(offer?.expires_at) : NaN;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(expiry) || expiry <= now) return;
    const update = () => setNow(Date.now());
    const timer = window.setTimeout(update, Math.min(expiry - Date.now() + 1, 2147483647));
    window.addEventListener("focus", update);
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", update); };
  }, [expiry, now]);
  let label = tr("Unknown"), tone = "unknown";
  if (waiting) {
    tone = "waiting";
    if (record.offer_expired || (held && expiry <= now)) label = tr("Offer expired");
    else if (held) label = Number.isFinite(expiry) ? tr("Place on hold") : tr("Refresh to check the offer");
    else label = staff && booking === "waiting" ? tr("Waiting") : tr("Waiting list");
  } else if (booking === "pending") {
    tone = "pending";
    label = (review?.state ?? record.review_state) === "correction_requested" || record.correction_reason
      ? tr("Correction requested") : tr("Pending review");
  } else if (booking === "approved" || booking === "confirmed") {
    tone = "approved";
    label = record.confirmation_method === "automatic" ? tr("Automatically confirmed")
      : booking === "approved" && staff && !record.confirmation_method ? tr("Approved") : tr("Confirmed");
  } else if (booking === "cancelled" || booking === "rejected") {
    tone = booking;
    label = booking === "cancelled" ? tr("Cancelled") : tr("Rejected");
  }
  return <span className={"status status-" + tone}>{label}</span>;
}

function TimelineDate({value, zone}) {
  const label = recordDate(value, zone);
  return label === tr("Unavailable") ? null : <time dateTime={value}>{label}</time>;
}

export function BookingSummary({record, booking = record.status, review, reason, offer = record.offer, zone = record.event_timezone, staff = false}) {
  const submitted = recordDate(record.created_at, zone) !== tr("Unavailable");
  const reviewed = (review?.state ?? record.review_state) === "eligible" &&
    ["waiting", "waitlisted", "offered", "approved", "confirmed"].includes(booking);
  const pending = booking === "pending" && (review?.state ?? record.review_state) !== "correction_requested" && !record.correction_reason;
  const currentDate = booking === "cancelled" ? record.cancelled_at :
    ["waiting", "waitlisted"].includes(booking) && !offer && !record.offer_expired ? record.waitlisted_at : null;
  return <section className="booking-summary review-result" aria-label={tr("Booking updates")}>
    <ol className="booking-timeline">
      {submitted && <li><span>{tr("Submitted on")}</span><TimelineDate value={record.created_at} zone={zone}/></li>}
      {reviewed && <li><span>{tr("Review passed")}</span><TimelineDate value={record.reviewed_at} zone={zone}/></li>}
      <li aria-current="step">
        <BookingStatus {...{record, booking, review, offer, staff}}/>
        {currentDate && <TimelineDate value={currentDate} zone={zone}/>}
        <ReviewReason record={record} reason={review?.reason || reason}/>
        <WaitingPosition record={record}/>
        {!staff && pending && <p>{tr("Waiting for the organiser to review your application.")}</p>}
        {record.arrived === true && <p>{tr("Checked in")}</p>}
      </li>
    </ol>
  </section>;
}

export function ShellRegistrationList({ organizer, runtime, auth, route, navigate, useController, Notice, Link, Icon, titleCase, eventContext }) {
  const selected = route.registration;
  const [eventFilter, setEventFilter] = useState(route.event || "");
  const [search, setSearch] = useState("");
  const searchInput = useRef(null);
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
  const loading = state.status === "loading";
  const busy = controller.busy || cancelBusy || loading;
  // Only the same verified list can stay visible, inert, during a background read.
  // Never cache a private detail, carry rows over an account change or retain failures.
  const scope = !selected && !auth.checking && !auth.identityBlocked && auth.user?.id &&
    JSON.stringify([auth.user.id, auth.user.role, auth.revision, view, route.event, state.filter]);
  const [lastList, setLastList] = useState(null);
  useEffect(() => {
    if (scope && state.status === "ready") setLastList({scope, rows: state.records});
    else if (!scope || state.status !== "loading") setLastList(null);
  }, [state.status, state.records, scope]);
  const refreshing = Boolean(loading && scope && lastList?.scope === scope && lastList.rows.length);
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
  const timestamp = organizer && lastRead && (state.status === "ready" || refreshing) && <p className="small muted">{tr("Last read")} &middot; <time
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
    return <section className="form-surface record-detail booking-detail" aria-labelledby="application-detail-title">
      <h1 id="application-detail-title" ref={detailHeading} tabIndex={-1}>{tr("Application details")}</h1>
      <div className="booking-toolbar">
        <button className="text-button" onClick={() => {
          if (window.history.state?.fromApplicationList) window.history.back();
          else navigate(view, {event: route.event});
        }}><Icon name="back" size={16}/>{tr("Back to applications")}</button>
        <button className="button button-quiet button-small" disabled={busy} onClick={() => controller.load("")}>{tr("Refresh")}</button>
      </div>
      <Notice error={state.status === "error" || state.detailStatus === "error"}>
        {state.message || state.detailMessage}
      </Notice>
      {state.status === "ready" && !listed && (candidate && !candidate.event_public_id && route.event && needsEvent && !scopedEvent
        ? (eventRead?.id === route.event && eventRead.error
          ? <Notice error>{tr("Event details are unavailable.")} <button className="text-button" onClick={() => setEventRetry(n => n + 1)}>{tr("Retry")}</button></Notice>
          : <p role="status">{tr("Loading event details\u2026")}</p>)
        : <Notice error>{tr("This application is unavailable.")}</Notice>)}
      {timestamp}
      {readMember && memberRead?.listed !== listed && <p role="status">{tr("Loading registration details\u2026")}</p>}
      {readMember && memberRead?.listed === listed && memberRead.error && <Notice error>{tr("The registration details could not be verified.")}</Notice>}
      {detail && <>
        <h2>{detail.event_title || listed.event_title || tr("Community event application")}</h2>
        {detail.event_start_time && <p className="booking-date">{tr("Event date")} · {recordDate(detail.event_start_time, detail.event_timezone)}</p>}
        <BookingSummary record={detail} staff={organizer}/>
        {detail.status === "waiting" && (organizer || !readMember) && detail.offer?.state === "offered" &&
          <OfferExpiry expiresAt={detail.offer.expires_at} zone={detail.event_timezone}/>}
        {memberBooking && <Link view="operations" params={{event: publicId, registration: detail.id}}
          className="button button-small">{tr("Continue saved application")}</Link>}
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
          <dt>{tr("Income group (optional)")}</dt>
          <dd>{storedIncomeLabel(detail, groupOptions)}</dd>
          <dt>{tr("Channel")}</dt>
          <dd>{channelLabel(detail.channel, titleCase)}</dd>
          {[
            ["Age group", detail.age_group_code && storedAgeLabel(detail, groupOptions)], ["Date of birth", detail.date_of_birth],
            ["Gender", detail.gender && titleCase(detail.gender)], ["Phone", detail.phone],
            ["Address", !organizer && detail.address], ["National ID", !organizer && detail.national_id],
            ["Marital status", detail.marriage_status && titleCase(detail.marriage_status)],
            ["Medical record", !organizer && detail.medical_record], ["Source", detail.source_kind && channelLabel(detail.source_kind, titleCase)],
          ].filter(([,value]) => value != null && value !== "" && value !== false).map(([label,value]) =>
            <React.Fragment key={label}><dt>{tr(label)}</dt><dd>{value}</dd></React.Fragment>)}
        </dl></ApplicationMetadata>
        {!organizer && readMember && memberDetail && typeof detail.can_cancel === "boolean" && auth.user?.role === "user" && validRegistrationId(detail.id) &&
          <ParticipantWaitlist key={detail.id + ':' + auth.revision} runtime={runtime} auth={auth} registrationId={detail.id}
            navigate={navigate} initialOutcome={detail} eventTimeZone={detail.event_timezone} onChanged={() => controller.load("")}/>}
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
  const visibleRows = refreshing ? lastList.rows : state.records;
  const decorated = visibleRows.map(displayRecord);
  if (!organizer) decorated.sort((a,b) => Number(b.offer?.state === "offered" && Date.parse(b.offer.expires_at) > Date.now()) - Number(a.offer?.state === "offered" && Date.parse(a.offer.expires_at) > Date.now()));
  const query = organizer ? search.trim().toLocaleLowerCase(locale()) : "";
  const records = decorated.filter(row => {
    if (organizer && eventFilter && eventKey(row) !== eventFilter) return false;
    return !query || [row.first_name, row.last_name, row.id].filter(Boolean).join(" ").toLocaleLowerCase(locale()).includes(query);
  });
  const eventOptions = new Map(decorated.map(row => [eventKey(row), row.event_title || String(row.event_id)]));
  return (
    <section className="registrations booking-list">
      <div className="registration-filters">
      {organizer && <label className="registration-status-filter booking-event-filter"><span>{tr("Filter by event")}</span><select value={eventFilter}
        onChange={e => {
          const next = e.target.value;
          setEventFilter(next);
          navigate(view, next ? {event: next} : {});
        }}><option value="">{tr("All events")}</option>
        {eventFilter && !eventOptions.has(eventFilter) && <option value={eventFilter}>{eventFilter}</option>}
        {[...eventOptions].map(([id,title]) => <option value={id} key={id}>{title}</option>)}
      </select></label>}
      {organizer && <label className="registration-status-filter booking-search">
        <span>{tr("Name or reference")}</span>
        <input type="search" autoComplete="off" ref={searchInput} value={search} onChange={e => setSearch(e.target.value)}/>
      </label>}
        <label className="registration-status-filter" htmlFor="registrations-status-filter">
          <span>{tr("Status")}</span>
          <select id="registrations-status-filter" value={state.filter} disabled={busy}
            onChange={event => {setConfirm(null); controller.load(event.target.value);}}>
            {["", "pending", "approved", "waiting", "rejected", "cancelled"].map(status =>
              <option key={status} value={status}>{status ? titleCase(status) : tr("All")}</option>)}
          </select>
        </label>
        <button className="refresh-records" aria-busy={loading} disabled={busy} onClick={() => controller.load()}>
          {loading ? <span className="spinner" aria-hidden="true"/> : <Icon name="calendar" size={16}/>}
          {tr("Refresh")}
        </button>
      </div>
      <Notice error={state.status === "error"}>{["error", "blocked"].includes(state.status) && state.message}</Notice>
      {organizer && (state.status === "ready" || refreshing) && <div className="booking-list-meta">
        <small role="status">{tr("Bookings shown")} · {records.length}</small>
        {timestamp}
      </div>}
      <Notice error={state.actionError}>{state.actionMessage}</Notice>
      <Notice>{cancelMessage}</Notice>
      {refreshing && <span className="sr-only" role="status">{tr("Reading your registrations…")}</span>}
      {loading && !refreshing && (
        <div className="booking-loader" role="status">
          <span>{tr("Reading your registrations\u2026")}</span>
          <div aria-hidden="true"/><div aria-hidden="true"/>
        </div>
      )}
      {eventFilter === route.event && needsEvent && !scopedEvent &&
        (eventRead?.id === route.event && eventRead.error
          ? <p role="alert">{tr("Event details are unavailable.")} <button className="text-button" onClick={() => setEventRetry(n => n + 1)}>{tr("Retry")}</button></p>
          : <p role="status">{tr("Loading event details\u2026")}</p>)}
      {state.status === "ready" && !records.length && !(eventFilter === route.event && needsEvent && !scopedEvent) && (
        <div className="empty-state">
          <Icon name="ticket" size={38} />
          <h2>{query || eventFilter || state.filter ? tr("No matching applications") : tr("No registrations here yet")}</h2>
          {query ? <button type="button" className="text-button" onClick={() => {
            setSearch(""); searchInput.current?.focus();
          }}>{tr("Clear search")}</button>
            : state.filter ? <p>{tr("Try a different status.")}</p>
            : !organizer && <p>{tr("Find an event and start your next community moment.")}</p>}
          {!organizer && (
            <Link view="events" className="button">
              {tr("Browse events")}
              <Icon name="arrow" size={17} />
            </Link>
          )}
        </div>
      )}
      <div className="registration-list" ref={list} aria-busy={loading} inert={refreshing}>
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
              <BookingStatus record={record} staff={organizer}/>
              {organizer && record.event_title && <p>{record.event_title}</p>}
              {record.event_start_time && <p>{tr("Event date")} &middot; {recordDate(record.event_start_time, record.event_timezone)}</p>}
              <WaitingPosition record={record}/>
              {organizer && record.status === "waiting" && record.offer?.state === "offered" &&
                <OfferExpiry expiresAt={record.offer.expires_at} zone={record.event_timezone}/>}
              <details className="participant-record-meta">
                <summary>{i18nLanguage() === "ms" ? "Butiran permohonan" : "Application details"}</summary>
                <p className="record-reference">{tr("Application reference")} · <span>{record.id}</span></p>
                <p className="small muted">{tr("Submitted on")} &middot; {recordDate(record.created_at, record.event_timezone)} · {channelLabel(record.channel, titleCase)}</p>
              </details>
              <ReviewReason record={record}/>
              {!organizer && record.status === "waiting" && validRegistrationId(record.id) &&
                <ParticipantWaitlist key={record.id + ':' + auth.revision} compact reloadKey={visibleRows} runtime={runtime} auth={auth}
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
