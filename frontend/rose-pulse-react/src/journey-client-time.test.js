import {describe, expect, it, vi} from 'vitest';
import {createJourneyClient} from './journey-api.js';
import {zonedInputToIso, isoToZonedInput, formatEventDateTime} from './event-time.js';

const authorize = fn => fn(null, {id: 'guest'});
const path = '/events/demo/applications';
const store = 'rose.demo.synthetic.operations.guest';
const authorizedReceipt = id => ({
  ok: true, json: async () => ({
    contract_version: 'rose.demo-journey.v1', operation_id: id, outcome: 'applied',
    kind: 'application_create', resource_id: '01K00000000000000000000001',
    effects: {registration_id: '01K00000000000000000000001', status: 'pending'},
  }),
});

it('recovers the same operation after closing the original guest tab', async () => {
  let header;
  const first = createJourneyClient({authorize, fetchImpl: async (_, options) => {
    header = options.headers['X-Application-Key'];
    throw new TypeError('lost acknowledgement');
  }});
  await expect(first.mutate(path, {})).rejects.toThrow();
  const [pending] = first.pending('guest');
  expect(JSON.stringify(pending)).not.toContain(header);
  sessionStorage.clear();
  const next = createJourneyClient({authorize, fetchImpl: async (url, options) => {
    expect(url).toBe('/api/v2/operations/receipts/' + pending.body.operation_id);
    expect(options.method).toBe('GET');
    expect(options.headers['X-Application-Key']).toBe(header);
    return authorizedReceipt(pending.body.operation_id);
  }});
  await next.reconcile(pending.body.operation_id);
  expect(next.pending('guest')).toEqual([]);
  expect(localStorage.getItem(store)).not.toContain(header);
});

it.each(['expired', 'unavailable'])('retains unresolved reference while retiring %s recovery', async state => {
  let now = Date.now();
  const fetchImpl = vi.fn(async () => {throw new Error('lost');});
  const client = createJourneyClient({authorize, fetchImpl, now: () => now});
  await expect(client.mutate(path, {name: 'synthetic-only'})).rejects.toThrow();
  const [row] = JSON.parse(localStorage.getItem(store));
  const {application_key: secret, ...legacy} = row;
  if (state === 'expired') now += 24 * 60 * 60 * 1000;
  else localStorage.setItem(store, JSON.stringify([legacy]));
  const [marker] = client.pending('guest');
  expect(marker.recovery_status).toBe(state);
  expect(marker.body).toEqual({operation_id: row.body.operation_id});
  expect(localStorage.getItem(store)).not.toContain(secret);
  expect(localStorage.getItem(store)).not.toContain('synthetic-only');
  await expect(client.reconcile(marker.body.operation_id)).rejects.toThrow(/staff/);
  await expect(client.replayExact(marker.body.operation_id)).rejects.toThrow();
  await expect(client.mutate(path, {})).rejects.toThrow(/unresolved/);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('migrates a surviving legacy tab key and removes it after durable save', async () => {
  const id = crypto.randomUUID();
  const keyName = 'rose.demo.application-key.' + id;
  const secret = 'A'.repeat(43);
  sessionStorage.setItem(keyName, secret);
  localStorage.setItem(store, JSON.stringify([{path, body: {operation_id: id},
    anonymous_application: true, created_at: new Date().toISOString()}]));
  const client = createJourneyClient({authorize, fetchImpl: async (_, opts) => {
    expect(opts.headers['X-Application-Key']).toBe(secret);
    return authorizedReceipt(id);
  }});
  expect(client.pending('guest')[0].body.operation_id).toBe(id);
  expect(sessionStorage.getItem(keyName)).toBeNull();
  await client.reconcile(id);
  expect(client.pending('guest')).toEqual([]);
});

it.each(['headers', 'body'])('bounds a stalled write waiting for %s and retains its original ID', async phase => {
  let signal;
  const never = new Promise(() => {});
  const fetchImpl = vi.fn(async (_, options) => {
    signal = options.signal;
    return phase === 'body' ? {ok: true, json: () => never} : never;
  });
  const client = createJourneyClient({authorize, fetchImpl, timeoutMs: 25});
  await expect(client.mutate(path, {})).rejects.toThrow(/timed out/);
  expect(signal.aborted).toBe(true);
  expect(client.pending('guest')[0].body.operation_id).toBeTruthy();
  await expect(client.mutate(path, {})).rejects.toThrow(/unresolved/);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('bounds a stalled read and propagates explicit cancellation', async () => {
  const fetchImpl = vi.fn(async () => ({ok: true, json: () => new Promise(() => {})}));
  const client = createJourneyClient({fetchImpl, timeoutMs: 25});
  await expect(client.publicGet('/anything')).rejects.toThrow(/Try reading again/);
  const controller = new AbortController();
  const result = client.publicGet('/anything', {signal: controller.signal});
  controller.abort();
  await expect(result).rejects.toThrow(/cancelled/);
  expect(fetchImpl.mock.calls.every(([, opts]) => opts.signal.aborted)).toBe(true);
});

describe('event-zone local input', () => {
  it.each([
    ['Asia/Kuala_Lumpur', '2026-07-10T09:15', '2026-07-10T01:15:00.000Z'],
    ['America/New_York', '2026-07-10T09:15', '2026-07-10T13:15:00.000Z'],
    ['Australia/Lord_Howe', '2026-06-10T09:15:35.125', '2026-06-09T22:45:35.125Z'],
  ])('round-trips %s wall time independently of host zone', (zone, wall, iso) => {
    expect(zonedInputToIso(wall, zone)).toBe(iso);
    expect(isoToZonedInput(iso, zone)).toBe(wall);
    expect(formatEventDateTime(iso, zone, 'en-GB')).toMatch(/09:15/);
  });
  it.each([
    ['2026-03-08T02:20', 'America/New_York', /does not exist/],
    ['2026-11-01T01:20', 'America/New_York', /occurs twice/],
    ['2026-04-05T01:45', 'Australia/Lord_Howe', /occurs twice/],
    ['2026-02-30T10:00', 'UTC', /valid date/],
    ['2026-01-15T09:00', 'Mars/Colony', /valid event time zone/],
  ])('rejects %s in %s', (wall, zone, error) => {
    expect(() => zonedInputToIso(wall, zone)).toThrow(error);
  });
});
it('keeps the original event create pending when its applied receipt names a different event', async () => {
  const fetchImpl = vi.fn(async (_url, options) => {
    const body = JSON.parse(options.body);
    return {ok: true, json: async () => ({contract_version: body.contract_version, operation_id: body.operation_id,
      outcome: 'applied', kind: 'event_create', resource_id: 'ABCDEFGHIJKLMNOPQRSTU',
      effects: {event_public_id: 'ABCDEFGHIJKLMNOPQRSTV', state: 'draft'}})};
  });
  const client = createJourneyClient({authorize: fn => fn('synthetic-token', {id: 'owner'}), fetchImpl});
  await expect(client.mutate('/events', {})).rejects.toThrow(/receipt/);
  const [pending] = client.pending('owner');
  expect(pending.body.operation_id).toBe(JSON.parse(fetchImpl.mock.calls[0][1].body).operation_id);
  await expect(client.mutate('/events', {})).rejects.toThrow(/unresolved/);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it('immediately redacts an anonymous application when the server reports recovery expiry', async () => {
  const now = Date.now();
  let recoveryKey;
  const fetchImpl = vi.fn(async (_url, options) => {
    if (options.method === 'POST') {
      recoveryKey = options.headers['X-Application-Key'];
      throw new Error('lost');
    }
    return {ok: false, status: 410, json: async () => ({detail: {code: 'RECOVERY_EXPIRED'}})};
  });
  const client = createJourneyClient({authorize, fetchImpl, now: () => now});
  await expect(client.mutate(path, {name: 'synthetic-canary'})).rejects.toThrow();
  const [original] = client.pending('guest');
  await expect(client.reconcile(original.body.operation_id)).rejects.toMatchObject({status: 410, code: 'RECOVERY_EXPIRED'});
  expect(client.pending('guest')[0]).toMatchObject({recovery_status: 'expired', body: {operation_id: original.body.operation_id}});
  expect(localStorage.getItem(store)).not.toContain(recoveryKey);
  expect(localStorage.getItem(store)).not.toContain('synthetic-canary');
  await expect(client.reconcile(original.body.operation_id)).rejects.toThrow(/staff/);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it('binds an unresolved authenticated offer decision to the selected registration', async () => {
  const registrationReference = '01K00000000000000000000001';
  const fetchImpl = vi.fn(async () => {throw new Error('lost');});
  const client = createJourneyClient({authorize: fn => fn('synthetic-token', {id: 'synthetic-user'}), registrationReference, fetchImpl});
  await expect(client.mutate('/offers/held/accept', {}, 2)).rejects.toThrow('lost');
  const [row] = client.pending('synthetic-user');
  expect(row.registration_id).toBe(registrationReference);
  expect(row.path).toBe('/offers/held/accept');
  expect(row.guest_registration_id).toBeUndefined();
});
