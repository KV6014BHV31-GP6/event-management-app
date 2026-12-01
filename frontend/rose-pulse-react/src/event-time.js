const DEFAULT_ZONE = 'Asia/Kuala_Lumpur';

function formatter(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    throw new Error('Choose a valid event time zone.');
  }
}

function wallTime(format, date) {
  const parts = Object.fromEntries(format.formatToParts(date).map(({type, value}) => [type, value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

function instant(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/i.test(value) || !Number.isFinite(Date.parse(value)))
    throw new Error('Enter a valid date and time.');
  return new Date(value);
}

export function isoToZonedInput(value, timeZone = DEFAULT_ZONE) {
  if (!value) return '';
  const date = instant(value);
  const wall = wallTime(formatter(timeZone), date);
  return date.getUTCMilliseconds() ? wall + date.toISOString().slice(19, 23)
    : wall.endsWith(':00') ? wall.slice(0, 16) : wall;
}

export function zonedInputToIso(value, timeZone = DEFAULT_ZONE) {
  if (!value) return value;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!match) throw new Error('Enter a valid date and time.');
  const wall = match[1] + ':' + (match[2] || '00');
  const naive = Date.parse(wall + 'Z');
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 19) !== wall)
    throw new Error('Enter a valid date and time.');

  // Sample both sides of nearby offset transitions. Verify each candidate against
  // the original wall clock to distinguish a skipped time from a repeated time.
  const format = formatter(timeZone);
  const candidates = new Set();
  for (const days of [-2, 0, 2]) {
    const probe = naive + days * 86_400_000;
    const offset = Date.parse(wallTime(format, probe) + 'Z') - probe;
    const candidate = naive - offset;
    if (wallTime(format, candidate) === wall) candidates.add(candidate);
  }
  if (candidates.size === 0) throw new Error('This local time does not exist in the event time zone. Choose another time.');
  if (candidates.size > 1) throw new Error('This local time occurs twice in the event time zone. Choose another time.');
  return new Date([...candidates][0] + Number((match[3] || '').padEnd(3, '0'))).toISOString();
}

export function formatEventDateTime(value, timeZone = DEFAULT_ZONE, locale = 'en') {
  if (!value) return '';
  formatter(timeZone);
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short', timeZone}).format(instant(value));
}
