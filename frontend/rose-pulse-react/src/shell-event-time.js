import { locale, tr } from "./i18n/index.js";

export function eventTimeZone(event) {
  return event.workflow?.timezone || event.timezone || "Asia/Kuala_Lumpur";
}

export function formatEventTime(event, timestamp = event.start_time, { includeZone = true, fullZone = false } = {}) {
  if (!timestamp) return tr("Unavailable");
  const timeZone = eventTimeZone(event);
  try {
    const instant = new Date(timestamp);
    const date = new Intl.DateTimeFormat(locale(), {
      day: "numeric", month: "short", year: "numeric", timeZone,
    }).format(instant);
    const time = new Intl.DateTimeFormat(locale(), {
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
    }).format(instant);
    if (!includeZone) return date + ", " + time;
    const zoneLabel = fullZone ? timeZone : timeZone === "Asia/Kuala_Lumpur" ? "MYT" :
      new Intl.DateTimeFormat(locale(), {timeZone, timeZoneName: "short"}).formatToParts(instant)
        .find(part => part.type === "timeZoneName")?.value || timeZone;
    return date + ", " + time + " · " + zoneLabel;
  } catch {
    return tr("Unavailable");
  }
}

export function formatEventSchedule(event, { fullZone = false } = {}) {
  if (!event.end_time) return formatEventTime(event, event.start_time, { fullZone });
  const start = Date.parse(event.start_time);
  const end = Date.parse(event.end_time);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return tr("Unavailable");

  const timeZone = eventTimeZone(event);
  const zoneLabel = !fullZone && timeZone === "Asia/Kuala_Lumpur" ? "MYT" : timeZone;
  const language = locale();
  try {
    const range = new Intl.DateTimeFormat(language, {
      dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone,
    });
    const endpointOptions = {
      day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone,
    };
    let endpoints;
    try {
      endpoints = new Intl.DateTimeFormat(language, { ...endpointOptions, timeZoneName: "shortOffset" });
    } catch {
      endpoints = new Intl.DateTimeFormat(language, { ...endpointOptions, timeZoneName: "short" });
    }
    const zoneAt = instant => endpoints.formatToParts(instant).find(part => part.type === "timeZoneName")?.value;
    if (zoneAt(start) !== zoneAt(end)) {
      return `${endpoints.format(start)} – ${endpoints.format(end)} · ${zoneLabel}`;
    }
    const times = range.formatRange ? range.formatRange(start, end) : `${range.format(start)} – ${range.format(end)}`;
    return `${times} · ${zoneLabel}`;
  } catch {
    return tr("Unavailable");
  }
}
