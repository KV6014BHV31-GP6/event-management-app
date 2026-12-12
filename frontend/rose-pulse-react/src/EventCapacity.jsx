import React, { useEffect, useState } from "react";
import { validatedQuota } from "../../live/api.mjs";
import { tr } from "./i18n/index.js";

const count = n => Number.isSafeInteger(n) && n >= 0;
function validPool(value) {
  return value && count(value.approved) && count(value.capacity) &&
    count(value.offer_holds ?? 0) && value.approved + (value.offer_holds ?? 0) <= value.capacity;
}

function eventQuota(event) {
  const quota = validatedQuota(event?.quota);
  return quota && validPool(quota.online) && validPool(quota.offline) ? quota : null;
}

// An invitation occupies a place, but is never a confirmation. A waiting
// total across both pools cannot tell us whether an online place is free.
export function onlineFull(event) {
  const value = eventQuota(event)?.online;
  return value ? value.approved + (value.offer_holds ?? 0) === value.capacity ||
    value.available === 0 : event?.online_quota === 0;
}

export function CapacityPool({pool, value, compact = false}) {
  if (!validPool(value)) return null;
  const {approved, capacity, offer_holds: holds = 0, available, allocatable} = value;
  const remaining = capacity - approved - holds;
  const hasAvailable = count(available) && available <= remaining;
  const hasAllocation = count(allocatable) && allocatable <= (hasAvailable ? available : remaining);
  const label = tr(pool === "online" ? "Online places" : "Offline places");
  const confirmed = tr("{{count}} of {{total}} confirmed", {count:approved, total:capacity});
  const awaiting = holds ? tr("{{count}} awaiting reply", {count:holds}) : "";
  const fraction = n => capacity ? (100 * n / capacity) + "%" : "0%";
  return <div className="capacity-pool" role="group" aria-label={label}>
    <div className="capacity-line">
      <span>{compact ? tr(pool === "online" ? "Online" : "Offline") : label}</span>
      <strong>{compact ? <><span className="sr-only">{confirmed}</span>
        <span aria-hidden="true">{approved} / {capacity}</span></> : confirmed}</strong>
    </div>
    <div className="capacity-track" aria-hidden="true">
      <span style={{width:fraction(approved)}} />
      {holds > 0 && <span className="capacity-held" style={{width:fraction(holds)}} />}
    </div>
    {(awaiting || hasAllocation || (!compact && hasAvailable)) &&
      <div className="capacity-notes">
        {awaiting && <span className="capacity-hold-label">{awaiting}</span>}
        {!compact && hasAvailable && <span>{tr("{{count}} available", {count:available})}</span>}
        {hasAllocation && <span>{tr("Available to allocate: {{places}}", {places:allocatable})}</span>}
      </div>}
  </div>;
}

export function EventCapacity({event, compact = false}) {
  const quota = eventQuota(event);
  if (!quota) return compact ? null : <p className="muted">{tr("Current availability is unavailable.")}</p>;
  return <div className={compact ? "event-capacity compact" : "event-capacity"}>
    <div className="capacity-header">
      {compact ? <span>{tr("Confirmed")}</span> : <h3>{tr("Registration availability")}</h3>}
      {(!compact || quota.waitingCount > 0) &&
        <span className="waiting-count">{tr("Waiting")} <b>{quota.waitingCount}</b></span>}
    </div>
    {["online","offline"].map(pool =>
      <CapacityPool key={pool} pool={pool} value={quota[pool]} compact={compact}/>)}
  </div>;
}

export function applicationAvailability(event, now) {
  const status = (event.workflow?.state || event.status)?.toLowerCase();
  if (status === "cancelled" || event.status === "cancelled") return "Cancelled";
  if (event.registration_state === "ended" || event.status?.toLowerCase() === "completed" || Date.parse(event.end_time) <= now) return "Event ended";
  if (status === "postponed") return "Postponed";
  if (event.registration_state === "closed" || event.status?.toLowerCase() !== "active" || (event.workflow && event.workflow.state !== "published")) return "Applications closed";
  if ((event.registration_state === "upcoming" && !event.workflow?.registration_opens_at) ||
      Date.parse(event.workflow?.registration_opens_at) > now) return "Registration has not opened";
  if (Date.parse(event.workflow?.registration_closes_at) < now) return "Applications closed";
  return "Applications open";
}
export function useAvailability(event) {
  const [now, setNow] = useState(Date.now);
  const opens = event?.workflow?.registration_opens_at, closes = event?.workflow?.registration_closes_at, end = event?.end_time;
  useEffect(() => {
    const update = () => setNow(Date.now());
    const next = [Date.parse(opens), Date.parse(closes) + 1, Date.parse(end)].filter(t => t > now);
    const timer = next.length ? window.setTimeout(update, Math.min(2147483647, Math.max(1, Math.min(...next) - Date.now()))) : null;
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [opens, closes, end, now]);
  return event && applicationAvailability(event, now);
}
