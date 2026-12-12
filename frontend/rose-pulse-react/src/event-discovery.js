import { locale } from './i18n/index.js';
import { fixtureContent } from './event-fixture-content.js';

// Historical fixture IDs are explicit. New managed records carry workflow metadata.
export const COMMUNITY_EVENT_IDS = new Set(Object.keys(fixtureContent));
export const EXERCISE_EVENT_IDS = new Set([
  '-AmZswKlKz_Z5Qrzir9US', 'G-jh8E9o09Kb6IeT_rBK8',
  'PNCaYBFI9ZWLPgyV9XU_C', // Public test-room record verified on 2026-12-12.
]);
export const eventGroup = event => EXERCISE_EVENT_IDS.has(event.public_id) ? 'demo'
  : COMMUNITY_EVENT_IDS.has(event.public_id) || event.workflow ? 'community' : 'other';
const priority = {community: 0, other: 1, demo: 2};
const startDate = event => {
  const value = Date.parse(event.start_time);
  return Number.isFinite(value) ? value : Infinity;
};
export function isPastEvent(event, now = Date.now()) {
  const end = Date.parse(event.end_time);
  return Number.isFinite(end) && end <= now;
}
export function discoveryView(records, group = 'all', now = Date.now()) {
  return records.filter(event => {
    const category = eventGroup(event);
    if (group === 'demo') return category === 'demo';
    if (group === 'past') return category !== 'demo' && isPastEvent(event, now);
    return category !== 'demo' && !isPastEvent(event, now) && (group === 'all' || category === group);
  }).sort((a, b) => (startDate(a) - startDate(b)) * (group === 'past' ? -1 : 1) ||
    priority[eventGroup(a)] - priority[eventGroup(b)]);
}
export const publicDiscovery = records => records.filter(event => eventGroup(event) !== 'demo');

const bootstrapVenue = {
  dev_synthetic_event_1: 'Community hall 1',
  dev_synthetic_event_2: 'Community hall 2',
  dev_synthetic_event_3: 'Community hall 3',
};
const fixtureNotice = " Synthetic demonstration event; no real appointment or medical service is offered. Images are AI-generated demonstration artwork.";
export function eventPresentation(event) {
  const fixture = Object.hasOwn(fixtureContent, event.public_id) && fixtureContent[event.public_id];
  if (fixture) {
    const copy = { ...event };
    const language = locale() === 'ms-MY' ? 'ms' : 'en';
    const overviewWithNotice = event.overview?.endsWith(fixtureNotice);
    const fields = Object.entries(fixture);
    const matches = ([key, [english]]) => copy[key] ===
      (key === 'overview' && overviewWithNotice ? english + fixtureNotice : english);
    for (const [key, values] of fields)
      if (matches([key, values])) copy[key] = values[language === 'ms' ? 1 : 0];
    if (fields.every(([key, [english, malay]]) => copy[key] === (language === 'ms' ? malay : english)))
      return { ...copy, contentLanguage: language };
    return { ...copy, originalContent: true };
  }
  // Known demo imports include a disclosure in the description. The shell
  // carries it once for everyone. Do not alter organiser-authored wording.
  const suffix = [fixtureNotice, ' Fictional event. AI-generated images.']
    .find(text => event.overview?.endsWith(text));
  if (suffix) event = {...event, overview: event.overview.slice(0, -suffix.length)};
  const venue = Object.hasOwn(bootstrapVenue, event.public_id) && bootstrapVenue[event.public_id];
  if (venue && event.location === 'Demo ' + venue.toLowerCase())
    return { ...event, location: venue };
  return { ...event, originalContent: true };
}

// Search both what is displayed in the current language and original event fields.
export function matchesDiscovery(event, keyword) {
  const query = String(keyword || '').trim().toLocaleLowerCase();
  if (!query) return true;
  const shown = eventPresentation(event);
  return [event.title, event.overview, event.location, shown.title, shown.overview, shown.location]
    .some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(query));
}

// Read every matching server page before grouping; a failed page fails the whole read.
export async function readDiscovery(api, options) {
  const first = await api.getEvents(options);
  const pages = new Map();
  if (first.page >= 1 && first.page <= first.total_pages) pages.set(first.page, first.data);
  for (let page = 1; page <= first.total_pages; page++) {
    if (pages.has(page)) continue;
    const next = await api.getEvents({...options, page});
    pages.set(page, next.data);
  }
  const records = [...pages.entries()].sort(([a], [b]) => a - b).flatMap(([, rows]) => rows);
  const unique = [...new Map(records.map(event => [event.public_id, event])).values()];
  if (unique.length !== first.total_count || (first.total_count === 0 && first.data.length !== 0)) {
    // Unstable server page boundaries can duplicate a row and omit another.
    // One bounded read can establish completeness; never loop or show partial success.
    const snapshot = await api.getEvents({...options, page: 1, pageSize: 100});
    const snapshotRows = [...new Map(snapshot.data.map(event => [event.public_id, event])).values()];
    if (!Number.isSafeInteger(snapshot.total_count) || snapshot.total_count > 100 ||
        snapshotRows.length !== snapshot.total_count) {
      throw new Error("Unable to read the complete event list. Please refresh and try again.");
    }
    return {...first, total_count: snapshot.total_count, records: orderRecords(snapshotRows), complete: true};
  }
  return {...first, records: orderRecords(unique), complete: true};
}

function orderRecords(records) {
  return records.sort((a, b) => priority[eventGroup(a)] - priority[eventGroup(b)]);
}
