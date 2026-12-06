import React, { useEffect, useState } from "react";
import OrganizerWaitlistPolicy from "./OrganizerWaitlistPolicy.jsx";
import { tr, locale } from "./i18n/index.js";
import { validatedQuota } from "../../live/api.mjs";
import { formatEventTime } from "./shell-event-time.js";
import "./organizer.css";

const selectedEventKey = "rose.organizer.selected-event";
function rememberedEvent() {
  try {
    return sessionStorage.getItem(selectedEventKey);
  } catch {
    return null;
  }
}

function Gate({ auth, navigate, children }) {
  return auth.user?.role === "organizer" ? (
    children
  ) : (
    <div className="empty-state">
      <h2>{tr("Organizer account required.")}</h2>
      <button className="button" onClick={() => navigate("login")}>
        {tr("Log in")}
      </button>
    </div>
  );
}
export function OrganizerEvents({ runtime, auth, navigate, home = false, selectedEvent }) {
  return (
    <>
      <div className="page-heading">
        <div>
          {!home && <p className="eyebrow">{tr("ORGANIZER WORKSPACE")}</p>}
          <h1>{tr(home ? "Organizer home" : "Your events")}</h1>
          {!home && <p className="muted">
            {tr("Only events owned by your current organizer account are returned by the server.")}
          </p>}
        </div>
        <button className={home ? "button button-quiet" : "button"} onClick={() => navigate("create")}>
          {tr("Create event")}
        </button>
      </div>
      <Gate auth={auth} navigate={navigate}>
        <OwnedEventList runtime={runtime} auth={auth} navigate={navigate} home={home} selectedEvent={selectedEvent} />
      </Gate>
    </>
  );
}
function OwnedEventList({ runtime, auth, navigate, home, selectedEvent }) {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({
    loading: true,
    data: null,
    error: "",
  });
  const [pending, setPending] = useState(null);
  const [pendingError, setPendingError] = useState(false);
  const selected = selectedEvent || rememberedEvent();
  useEffect(() => {
    if (!home) return;
    let current = true;
    setPending(null);
    setPendingError(false);
    runtime.withVerifiedAccount(
      (token) => runtime.api.getOrganizerRegistrations(token, { status: "pending" }),
      { roles: ["organizer"] },
    ).then(rows => {
      if (current) setPending(rows);
    }).catch(() => {
      if (current) setPendingError(true);
    });
    return () => { current = false; };
  }, [runtime, home, reload]);
  useEffect(() => {
    let current = true;
    setState({
      loading: true,
      data: null,
      error: "",
    });
    runtime
      .withVerifiedAccount(
        async (token, actor) => {
          const data = await runtime.api.getOrganizerEvents(token, { page, pageSize: 6 }, actor);
          if (!home || page !== 1 || !selected || data.data.some(event => event.public_id === selected))
            return data;
          // The selected event may sit on a later page. Only pin an owned result.
          const event = await runtime.api.getEvent(selected).catch(() => null);
          return event?.public_id === selected && event.organizer_id === actor.id
            ? { ...data, data: [event, ...data.data] }
            : data;
        },
        {
          roles: ["organizer"],
        },
      )
      .then((data) => {
        if (current)
          setState({
            loading: false,
            data,
            error: "",
          });
      })
      .catch((error) => {
        if (current)
          setState({
            loading: false,
            data: null,
            error: error.message,
          });
      });
    return () => {
      current = false;
    };
  }, [runtime, page, reload, home, selected]);
  const pendingByEvent = new Map();
  for (const row of pending || []) pendingByEvent.set(row.event_id, (pendingByEvent.get(row.event_id) || 0) + 1);
  const events = state.data?.data || [];
  const ordered = home ? [...events].sort((a, b) =>
    Number(b.public_id === selected) - Number(a.public_id === selected) ||
    (pendingByEvent.get(b.id) || 0) - (pendingByEvent.get(a.id) || 0)) : events;
  // Private preview is always re-fetched at the destination. Match only this
  // owner's visible managed events, never undefined internal IDs.
  const reviewable = home && !state.loading && !state.error && !pendingError
    ? (pending || []).filter(r => r.status === "pending" && /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(r.id))
      .map(row => ({row, event: events.find(e => e.workflow && (row.event_public_id
        ? row.event_public_id === e.public_id : e.id != null && row.event_id === e.id))}))
      .filter(x => x.event)
      .sort((a,b) => (Date.parse(a.row.created_at) || Infinity) - (Date.parse(b.row.created_at) || Infinity)
        || a.row.id.localeCompare(b.row.id))[0] : null;
  const openEvent = (view, event, registration) => {
    try {
      sessionStorage.setItem(selectedEventKey, event.public_id);
    } catch {
      // Navigation works with browser storage disabled.
    }
    navigate(view, { event: event.public_id, ...(registration ? {registration} : {}) });
  };
  return (
    <section>
      {state.loading && (
        <div className="loading-state" role="status">
          {tr("Loading your events…")}
        </div>
      )}
      {state.error && (
        <div className="notice notice-error" role="alert">
          {tr(state.error)}
          <button
            className="text-button"
            onClick={() => setReload((value) => value + 1)}
          >
            {tr("Try reading again")}
          </button>
        </div>
      )}
      {home && <div className="notice organizer-home-pending">
        <h2>{tr("Pending applications")}</h2>
        {pendingError ? <p role="status">{tr("Pending applications could not be read.")}{" "}
          <button className="text-button" type="button" onClick={() => setReload(value => value + 1)}>
            {tr("Try reading again")}
          </button>
        </p> : reviewable ? <div className="pending-shortcut">
          <div><strong>{reviewable.row.first_name} {reviewable.row.last_name}</strong><br/>{reviewable.event.title}</div>
          <button className="button" onClick={() => openEvent("operations",reviewable.event,reviewable.row.id)}>
            {tr("Open pending application")}
          </button>
        </div> : pending ? <p>{pending.length
          ? tr("Applications awaiting review: {{count}}", { count: pending.length })
          : tr("No applications are awaiting review.")}</p>
          : <p role="status">{tr("Loading pending applications…")}</p>}
      </div>}
      <div className={home ? "registration-list organizer-home-events" : "registration-list"}>
        {ordered.map((event) => {
          const quota = validatedQuota(event.quota);
          return (
            <article className="registration-row" key={event.public_id}>
              <div className="record-main">
                <h2>{event.title}</h2>
                <p className="small muted">
                  {event.location} ·{" "}
                  {formatEventTime(event)}
                </p>
                {home && event.public_id === selected && <p className="small">{tr("Selected event")}</p>}
                {home && pendingByEvent.has(event.id) && <p className="small">{tr("Applications awaiting review: {{count}}", {
                  count: pendingByEvent.get(event.id),
                })}</p>}
                <p className="small muted">
                  {tr("Status")}:{" "}
                  {tr(
                    event.status.charAt(0).toUpperCase() +
                      event.status.slice(1),
                  )}
                </p>
                {quota ? (
                  <p className="small">
                    {tr("Approved")}: {quota.total.approved}/
                    {quota.total.capacity} · {tr("Waiting")}:{" "}
                    {quota.waitingCount}
                  </p>
                ) : (
                  <p className="small muted">
                    {tr("Current availability is unavailable.")}
                  </p>
                )}
              </div>
              {!home && !event.workflow && <OrganizerWaitlistPolicy key={auth.user.id + event.public_id} runtime={runtime} user={auth.user} eventId={event.public_id} />}
              <div className="record-actions">
                <button className="button button-small" onClick={() => openEvent(event.workflow ? "operations" : "manage", event)}>
                  {tr("Review event applications")}
                </button>
                <button
                  className="button button-quiet button-small"
                  onClick={() => openEvent("event", event)}
                >
                  {tr("View event")}
                </button>
                <button
                  className="button button-small"
                  onClick={() => openEvent("edit", event)}
                >
                  {tr("Edit event")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {state.data && !state.data.data.length && (
        <div className="empty-state">
          <h2>{tr("No events found")}</h2>
        </div>
      )}
      {state.data && (
        <div className="pagination">
          <span>
            {tr("Page")} {page} {tr("of")} {state.data.total_pages}
          </span>
          <div>
            <button
              className="button button-quiet button-small"
              disabled={page === 1}
              onClick={() => setPage((value) => value - 1)}
            >
              {tr("Previous page")}
            </button>
            <button
              className="button button-quiet button-small"
              disabled={page >= state.data.total_pages}
              onClick={() => setPage((value) => value + 1)}
            >
              {tr("Next page")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
export function OrganizerAnalytics({ runtime, auth, navigate }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{tr("ORGANIZER WORKSPACE")}</p>
          <h1>{tr("Registration overview")}</h1>
          <p className="muted">
            {tr(
              "Recorded registrations for your own events. These are not attendance, outreach or conversion statistics.",
            )}
          </p>
        </div>
      </div>
      <Gate auth={auth} navigate={navigate}>
        <Analytics runtime={runtime} />
      </Gate>
    </>
  );
}
function Analytics({ runtime }) {
  const [state, setState] = useState({
    loading: true,
    data: null,
    error: "",
  });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setState({
      loading: true,
      data: null,
      error: "",
    });
    runtime
      .withVerifiedAccount(
        (token, actor) => runtime.api.getAnalytics(token, actor),
        {
          roles: ["organizer"],
        },
      )
      .then((data) => {
        if (current)
          setState({
            loading: false,
            data,
            error: "",
          });
      })
      .catch((error) => {
        if (current)
          setState({
            loading: false,
            data: null,
            error: error.message,
          });
      });
    return () => {
      current = false;
    };
  }, [runtime, reload]);
  const data = state.data;
  const count = (value) => new Intl.NumberFormat(locale()).format(value);
  return (
    <section className="analytics-workspace">
      <button
        className="button button-quiet button-small"
        onClick={() => setReload((value) => value + 1)}
      >
        {tr("Refresh")}
      </button>
      {state.loading && (
        <div className="loading-state" role="status">
          {tr("Reading recorded statistics…")}
        </div>
      )}
      {state.error && (
        <div className="notice notice-error" role="alert">
          {tr(state.error)}
        </div>
      )}
      {data && (
        <>
          <p className="small muted">
            {tr("As of")}:{" "}
            {new Intl.DateTimeFormat(locale(), {
              dateStyle: "medium",
              timeStyle: "long",
            }).format(new Date(data.as_of_utc))}
          </p>
          <div className="analytics-totals">
            <div>
              <strong>{count(data.totals.events)}</strong>
              <span>{tr("Your events")}</span>
            </div>
            <div>
              <strong>{count(data.totals.registrations)}</strong>
              <span>{tr("Recorded registrations")}</span>
            </div>
          </div>
          <div className="analytics-sections">
            {[
              ["by_status", "By status"],
              ["by_channel", "By channel"],
            ].map(([key, label]) => (
              <section key={key}>
                <h2>{tr(label)}</h2>
                {Object.entries(data[key]).map(([name, value]) => (
                  <div className="analytics-bar" key={name}>
                    <span>
                      {tr(name.charAt(0).toUpperCase() + name.slice(1))}
                    </span>
                    <div>
                      <i
                        style={{
                          width: `${(value / Math.max(1, data.totals.registrations)) * 100}%`,
                        }}
                      />
                    </div>
                    <strong>{count(value)}</strong>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <section className="analytics-events">
            <h2>{tr("By event")}</h2>
            {data.events.map((event) => (
              <div className="analytics-event" key={event.public_id}>
                <span>{event.title}</span>
                <strong>{count(event.registrations)}</strong>
              </div>
            ))}
          </section>
          <div className="notice">
            <strong>
              {tr("Source")}: {data.source}
            </strong>
            <p>{tr(data.definition)}</p>
            <p className="small">
              {tr(
                "Counts are read from the server for the currently verified organizer. No sample data replaces a failed read.",
              )}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
