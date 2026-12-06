import { locale, tr } from "./i18n/index.js";

export function eventTimeZone(event) {
  return event.workflow?.timezone || event.timezone || "Asia/Kuala_Lumpur";
}

export function formatEventTime(event, timestamp = event.start_time, { includeZone = true } = {}) {
  if (!timestamp) return tr("Unavailable");
  const timeZone = eventTimeZone(event);
  try {
    const date = new Intl.DateTimeFormat(locale(), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(timestamp));
    return includeZone ? `${date} (${timeZone})` : date;
  } catch {
    return tr("Unavailable");
  }
}

export function formatEventSchedule(event, { fullZone = false } = {}) {
  const start = formatEventTime(event, event.start_time, { includeZone: !event.end_time });
  if (!event.end_time) return start;
  const end = formatEventTime(event, event.end_time);
  if (start === tr("Unavailable") || end === tr("Unavailable")) return tr("Unavailable");
  const zone = eventTimeZone(event);
  const range = new Intl.DateTimeFormat(locale(), {
    dateStyle: "medium", timeStyle: "short", timeZone: zone,
  });
  if (!range.formatRange || Date.parse(event.end_time) < Date.parse(event.start_time)) return `${start} – ${end}`;
  const times = range.formatRange(new Date(event.start_time), new Date(event.end_time));
  return `${times} · ${!fullZone && zone === "Asia/Kuala_Lumpur" ? "MYT" : zone}`;
}
