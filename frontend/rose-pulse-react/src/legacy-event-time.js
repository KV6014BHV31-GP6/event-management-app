import { ApiError } from "../../live/api.mjs";
import { eventFormValues } from "../../live/edit-event.mjs";
import { eventTimeZone } from "./shell-event-time.js";

const timeFields = ["start_time", "end_time"];
const day = 86400000;

function minuteFormatter(event) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: eventTimeZone(event), hourCycle: "h23", year: "numeric",
      month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
  } catch {
    throw new ApiError("validation", "The event timezone is unavailable.");
  }
}

function minuteInZone(instant, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({type, value}) => [type, value]));
  return parts.year.padStart(4, "0") + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
}

function instantForMinute(input, formatter) {
  const nominal = Date.parse(input + ":00Z");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input) || !Number.isFinite(nominal))
    throw new ApiError("validation", "Enter a valid local date and time.");
  // Check offsets on both sides of any daylight-saving or date-line transition.
  const candidates = new Set();
  for (const shift of [-day, 0, day]) {
    const sample = nominal + shift;
    const offset = Date.parse(minuteInZone(sample, formatter) + ":00Z") - sample;
    const candidate = nominal - offset;
    if (minuteInZone(candidate, formatter) === input) candidates.add(candidate);
  }
  if (candidates.size !== 1)
    throw new ApiError("validation", "Choose an unambiguous time that exists in the event timezone.");
  return [...candidates][0];
}

export function legacyEventFormValues(event) {
  const values = eventFormValues(event);
  const formatter = minuteFormatter(event);
  for (const key of timeFields) values[key] = minuteInZone(new Date(event[key]), formatter);
  return values;
}

export function legacyEventControllerValues(values, event) {
  const next = {...values};
  const original = legacyEventFormValues(event);
  const formatter = minuteFormatter(event);
  const browserFormatter = new Intl.DateTimeFormat("en-GB", {
    year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23",
  });
  const before = eventFormValues(event);
  for (const key of timeFields) {
    if (!Object.hasOwn(next, key)) continue;
    if (next[key] === original[key]) {
      delete next[key]; // The server keeps its original seconds and fractional seconds.
      continue;
    }
    const instant = instantForMinute(next[key], formatter);
    const browserMinute = minuteInZone(instant, browserFormatter);
    if (Date.parse(browserMinute) !== instant || browserMinute === before[key])
      throw new ApiError("validation", "This edit cannot be represented in your browser timezone. Choose another time.");
    next[key] = browserMinute;
  }
  return next;
}
