import React from 'react';
import {expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import JourneyWorkspace from './JourneyWorkspace.jsx';

const eventId = 'ABCDEFGHIJKLMNOPQRSTU';
const eventPath = '/events/' + eventId;
const regId = '01K00000000000000000000001';
const registrationPath = '/registrations/' + regId;
const organizer = {id: 'synthetic-owner', role: 'organizer'};
const managed = {
  event: {id: 24, public_id: eventId, title: 'Synthetic garden workshop', overview: 'Synthetic overview',
    location: 'Demo room', start_time: '2027-01-10T01:00:00Z', end_time: '2027-01-10T02:00:00Z',
    online_quota: 8, offline_quota: 4, image_files: []},
  workflow: {version: 2, state: 'draft', timezone: 'Asia/Kuala_Lumpur',
    registration_opens_at: '2027-01-01T00:00:00Z', registration_closes_at: '2027-01-09T00:00:00Z',
    checkin_opens_at: '2027-01-10T00:30:00Z', checkin_closes_at: '2027-01-10T02:00:00Z', policy: {}},
};
const pool = {approved: 0, offer_holds: 0, available: 4, capacity: 4};
const stats = {event_public_id: eventId, counts: {pending: 0, approved: 0, waiting: 0, offer_holds: 0, applications: 0},
  quota: {online: pool, offline: pool}, attribution: {direct: 0, unknown: 0, leader_referral: 0},
  instruction: {text: ''}, alert: {state: 'normal'}, as_of_utc: '2027-01-10T00:00:00Z'};
const documents = ['alpha', 'beta'].map(id => ({id, name: id + '.pdf', mime_type: 'application/pdf', size: 128}));
const detail = (actions, files = []) => ({registration: {id: regId, first_name: 'Demo', last_name: 'Guest',
  phone: '00000001', supporting_documents: files, event_public_id: eventId}, event_public_id: eventId, version: 2,
  booking_state: 'pending', review: {state: 'awaiting_review', reason: ''}, allowed_actions: actions});
const json = (data, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => data});
const applied = (body, kind, resource_id, effects = {}) => json({contract_version: body.contract_version,
  operation_id: body.operation_id, outcome: 'applied', kind, resource_id, effects});

function mount(handle, props = {}, actor = organizer, api = {}) {
  const calls = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options = {}) => {
    const call = {path: url.replace('/api/v2/operations', ''), method: options.method || 'GET',
      body: options.body && JSON.parse(options.body)};
    calls.push(call);
    return handle(call);
  });
  const runtime = {withVerifiedAccount: fn => fn('synthetic-auth', actor),
    api: {getOrganizerRegistrations: vi.fn(async () => []), ...api}};
  const navigate = vi.fn();
  render(<JourneyWorkspace runtime={runtime} auth={{user: actor, revision: 1}} navigate={navigate} {...props} />);
  return {calls, navigate};
}
function change(form, name, value) {
  fireEvent.change(form.elements.namedItem(name), {target: {value}});
}
function fillCreate(form) {
  // Pick an event zone different from the test browser even when the suite runs in Malaysia.
  const inMalaysia = new Date('2027-01-10T09:00:00').getTimezoneOffset() === -480;
  const zone = inMalaysia ? 'Asia/Tokyo' : 'Asia/Kuala_Lumpur';
  const values = {title: 'Synthetic garden workshop', overview: 'Synthetic overview', location: 'Demo room',
    start_time: '2027-01-10T09:00', end_time: '2027-01-10T10:00', registration_opens_at: '2027-01-01T09:00',
    registration_closes_at: '2027-01-09T09:00', checkin_opens_at: '2027-01-10T08:30',
    checkin_closes_at: '2027-01-10T10:00', timezone: zone};
  for (const [key, value] of Object.entries(values)) change(form, key, value);
  return inMalaysia ? '2027-01-10T00:00:00.000Z' : '2027-01-10T01:00:00.000Z';
}

it.each([false, true])('opens the created event after authoritative readback (first read fails: %s)', async failFirst => {
  let reads = 0;
  const {calls, navigate} = mount(({path, method, body}) => {
    if (method === 'POST' && path === '/events') return applied(body, 'event_create', eventId, {event_public_id: eventId, state: 'draft'});
    if (method === 'GET' && path === eventPath) {
      reads++;
      return failFirst && reads === 1 ? json({detail: {message: 'Synthetic read failure'}}, 503) : json(managed);
    }
    throw new Error('Unexpected request ' + method + ' ' + path);
  }, {createOnly: true, openEventWorkspace: true});
  const form = await screen.findByRole('form', {name: 'Create draft'});
  const expected = fillCreate(form);
  await userEvent.click(within(form).getByRole('button', {name: 'Create draft'}));
  if (failFirst) {
    const retry = await screen.findByRole('button', {name: 'Refresh saved information'});
    expect(navigate).not.toHaveBeenCalled();
    await userEvent.click(retry);
  }
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('operations', {event: eventId}));
  const posts = calls.filter(call => call.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0].body.data.event.start_time).toBe(expected);
  expect(reads).toBe(failFirst ? 2 : 1);
});

it('opens the edit section and displays the original instant in the event zone', async () => {
  mount(({path}) => path === eventPath ? json(managed) : json(stats),
    {initialEvent: eventId, openEventWorkspace: true, initialMode: 'edit'});
  const form = await screen.findByRole('form', {name: 'Edit event'});
  expect(form.closest('details')).toHaveAttribute('open');
  expect(form.elements.namedItem('start_time')).toHaveValue('2027-01-10T09:00');
});

it('requires an intentional review decision and a reason only for rejection or correction', async () => {
  const {calls} = mount(() => json(detail(['approve','reject','request_correction'])), {initialRegistration: regId});
  const form = await screen.findByRole('form', {name: 'Review application'});
  const decision = form.elements.namedItem('decision');
  const reason = form.elements.namedItem('reason');
  expect(decision).toHaveValue('');
  expect(form.checkValidity()).toBe(false);
  for (const [choice, required] of [['approve',false], ['reject',true], ['request_correction',true]]) {
    await userEvent.selectOptions(decision, choice);
    expect(reason.required).toBe(required);
    expect(form.checkValidity()).toBe(!required);
  }
  const field = form.elements.namedItem('correction_field');
  expect(field).toBeRequired();
  expect(field).toHaveValue('');
  change(form, 'reason', 'Please confirm the synthetic contact number.');
  expect(form.checkValidity()).toBe(false);
  await userEvent.selectOptions(field, 'phone');
  expect(form.checkValidity()).toBe(true);
  await userEvent.selectOptions(decision, 'approve');
  expect(form.elements.namedItem('correction_field')).toBeNull();
  expect(calls.every(call => call.method === 'GET')).toBe(true);
});

it.each([[documents, ['beta']], [[documents[0]], []]])('sends the complete selection after an explicit removal', async (files, retained) => {
  const {calls} = mount(({method, path, body}) => {
    if (path === registrationPath) return json(detail(['correct'], files));
    if (method === 'POST' && path === registrationPath + '/correction') return applied(body, 'registration_correction', regId);
    throw new Error('Unexpected request ' + path);
  }, {initialRegistration: regId}, {id: 'synthetic-user', role: 'user'});
  const form = await screen.findByRole('form', {name: 'Submit correction'});
  await userEvent.click(within(form).getByRole('button', {name: 'Remove file 1'}));
  change(form, 'note', 'Synthetic correction');
  await userEvent.click(within(form).getByRole('button', {name: 'Submit correction'}));
  await waitFor(() => expect(calls.filter(call => call.method === 'POST')).toHaveLength(1));
  expect(calls.find(call => call.method === 'POST').body.data.file_ids).toEqual(retained);
});

it('refreshes assignment and quota after revocation and retries a failed stats read without sending again', async () => {
  let revoked = false;
  let failStats = true;
  const {calls} = mount(({path, method, body}) => {
    if (path.includes('accounts?scope=assignable_leaders')) return json({accounts:[{id:'demo-leader', username:'Assigned leader',role:'leader',active:true}]});
    if (method === 'POST' && path === eventPath + '/leaders/demo-leader') {
      revoked = true;
      return applied(body, 'leader_assignment', 'demo-leader');
    }
    if (path === eventPath) return json(managed);
    if (path === eventPath + '/stats') {
      if (revoked && failStats) {failStats = false; return json({detail: {message: 'Synthetic failed statistics'}}, 503);}
      return json(stats);
    }
    if (path === eventPath + '/leaders') return json({leaders: [
      {leader_id: 'demo-leader', active: !revoked, reserved_quota: revoked ? 0 : 2, version: revoked ? 3 : 2},
    ]});
    throw new Error('Unexpected request ' + path);
  }, {initialEvent: eventId, openEventWorkspace: true});
  const summary = await screen.findByText('Leader assignments and referral', {selector: 'summary'});
  await userEvent.click(summary);
  const panel = within(summary.parentElement);
  await panel.findByText(/Assigned leader/, {selector:'article p'});
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
  await userEvent.click(await panel.findByRole('button', {name: 'Revoke assignment'}));
  const retry = await screen.findByRole('button', {name: 'Refresh saved information'});
  expect(screen.queryByText(/Details updated\./)).toBeNull();
  expect(panel.getByRole('button', {name: 'Activate assignment'})).toBeInTheDocument();
  await userEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole('button', {name: 'Refresh saved information'})).toBeNull());
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
  expect(calls.filter(call => call.path === eventPath + '/stats')).toHaveLength(3);
  expect(calls.filter(call => call.path === eventPath + '/leaders').length).toBeGreaterThanOrEqual(2);
});

it('preserves username and role after a server refusal and clears the temporary password', async () => {
  const {calls} = mount(() => json({detail: {code: 'INVALID_INPUT', message: 'Synthetic account refused'}}, 422));
  await userEvent.click(screen.getByText('Manage accounts', {selector: 'summary'}));
  const form = screen.getByRole('form', {name: 'Add account'});
  change(form, 'username', 'synthetic-leader');
  change(form, 'password', 'Synthetic-Test-Only-442');
  change(form, 'role', 'leader');
  await userEvent.click(within(form).getByRole('button', {name: 'Add account'}));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Synthetic account refused'));
  expect(form.elements.namedItem('username')).toHaveValue('synthetic-leader');
  expect(form.elements.namedItem('role')).toHaveValue('leader');
  expect(form.elements.namedItem('password')).toHaveValue('');
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
});

it.each(['event', 'account'])('locks the submitted %s form and keeps saving feedback scoped to it', async kind => {
  let release;
  const posted = new Promise(resolve => { release = resolve; });
  const {calls} = mount(async ({method, path, body}) => {
    if (method === 'POST') {
      await posted;
      return kind === 'event' ? applied(body, 'event_create', eventId, {event_public_id: eventId, state: 'draft'})
        : json({detail: {code: 'INVALID_INPUT', message: 'Synthetic account refused'}}, 422);
    }
    if (path === eventPath) return json(managed);
    if (path === '/accounts') return json({accounts:[]});
    throw new Error('Unexpected request ' + path);
  }, kind === 'event' ? {createOnly: true} : {});
  if (kind === 'account') await userEvent.click(screen.getByText('Manage accounts', {selector: 'summary'}));
  const title = kind === 'event' ? 'Create draft' : 'Add account';
  const form = screen.getByRole('form', {name: title});
  if (kind === 'event') fillCreate(form);
  else {
    change(form, 'username', 'synthetic-pending');
    change(form, 'password', 'Synthetic-Test-Only-442');
  }
  await userEvent.click(within(form).getByRole('button', {name: title}));
  await waitFor(() => expect(calls.filter(call => call.method === 'POST')).toHaveLength(1));
  expect(form).toHaveAttribute('aria-busy', 'true');
  expect(form.querySelector('fieldset')).toBeDisabled();
  expect(within(form).getByRole('status')).toHaveTextContent(/saving/i);
  expect([...document.querySelectorAll('form[aria-busy="true"]')]).toEqual([form]);
  fireEvent.submit(form);
  await act(async () => release());
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
  await waitFor(() => expect(document.querySelector('form[aria-busy="true"]')).toBeNull());
});

it.each([['organizer', 'edit'], ['leader', 'event']])('opens the supported legacy event route for %s', async (role, route) => {
  const page = {page: 1, total_pages: 1, total_count: 1, data: [{public_id: eventId, title: 'Synthetic legacy event'}]};
  const api = {getOrganizerEvents: vi.fn(async () => page), getEvents: vi.fn(async () => page)};
  const {calls, navigate} = mount(({path}) => { if(role === 'leader' && path.endsWith('/me/leader-events')) return json({events:[{...page.data[0], workflow:null}]}); throw new Error('Unexpected managed request');},
    {openEventWorkspace: true}, {id: 'synthetic-' + role, role}, api);
  if (role === 'organizer') await userEvent.click(screen.getByRole('button', {name: 'Choose an event'}));
  const option = await screen.findByRole('option', {name: 'Synthetic legacy event'});
  await userEvent.selectOptions(option.parentElement, eventId);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(route, {event: eventId});
  expect(calls.filter(call => call.path.startsWith(eventPath))).toHaveLength(0);
});

it('rejects a check-in window starting exactly at event end before sending a create request', async () => {
  const {calls} = mount(() => {throw new Error('Unexpected request');}, {createOnly: true});
  const form = screen.getByRole('form', {name: 'Create draft'});
  fillCreate(form);
  change(form, 'checkin_opens_at', '2027-01-10T10:00');
  change(form, 'checkin_closes_at', '2027-01-10T11:00');
  await userEvent.click(within(form).getByRole('button', {name: 'Create draft'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/check-in window/i);
  expect(calls.some(call => call.method === 'POST')).toBe(false);
});

it('reopens the authorized registration receipt with readback name and current status without posting', async () => {
  const record = detail([]);
  record.registration.status = 'approved';
  record.booking_state = 'approved';
  record.event_title = 'Synthetic workshop';
  const {calls} = mount(({path}) => {
    if (path === registrationPath) return json(record);
    throw new Error('Unexpected request ' + path);
  }, {initialRegistration: regId, initialEvent: eventId}, {id: 'synthetic-user', role: 'user'});
  const open = await screen.findByRole('button', {name: 'Open application receipt'});
  for (let attempt = 0; attempt < 2; attempt++) {
    await userEvent.click(open);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Demo Guest');
    expect(dialog).toHaveTextContent(regId);
    expect(dialog).toHaveTextContent(/Current status/);
    expect(dialog).toHaveTextContent(/Confirmed/i);
    await userEvent.click(within(dialog).getByRole('button', {name: 'Close'}));
  }
  expect(calls.map(({method, path}) => [method, path])).toEqual([['GET', registrationPath]]);
});

it('reads the approved booking and shows both server pool snapshots after review', async () => {
  let approved = false;
  const before = {...stats, quota: {online: {...pool, approved: 2, capacity: 12, remaining_total: 9, offer_holds: 1},
    offline: {...pool, approved: 1, capacity: 8, remaining_total: 7}}};
  const after = {...stats, quota: {online: {...pool, approved: 4, capacity: 14, remaining_total: 8, offer_holds: 2},
    offline: {...pool, approved: 1, capacity: 7, remaining_total: 6}}};
  const option = {id: regId, event_id: managed.event.id, first_name: 'Demo', last_name: 'Guest', status: 'pending'};
  const {calls} = mount(({path, method, body}) => {
    if (path === eventPath) return json(managed);
    if (path === eventPath + '/stats') return json(approved ? after : before);
    if (path === registrationPath) {
      const data = detail(approved ? [] : ['approve']);
      data.booking_state = approved ? 'approved' : 'pending';
      data.registration.status = data.booking_state;
      return json(data);
    }
    if (path === registrationPath + '/review' && method === 'POST') {
      approved = true;
      return applied(body, 'registration_review', regId, {status: 'approved', registration_id: regId});
    }
    throw new Error('Unexpected request ' + path);
  }, {initialEvent: eventId, openEventWorkspace: true}, organizer, {getOrganizerRegistrations: async () => [option]});
  await userEvent.click(screen.getByRole('button', {name: 'Review applications'}));
  const participant = await screen.findByRole('option', {name: /Demo Guest/});
  await userEvent.selectOptions(participant.parentElement, regId);
  const form = await screen.findByRole('form', {name: 'Review application'});
  await userEvent.selectOptions(form.elements.namedItem('decision'), 'approve');
  await userEvent.click(within(form).getByRole('button', {name: 'Review application'}));
  const summary = await screen.findByText('Places before and after refresh', {selector: 'summary'});
  await userEvent.click(summary);
  expect(summary.closest('details')).toHaveAttribute('open');
  const [online, offline] = summary.closest('details').querySelectorAll('p');
  expect(online).toHaveTextContent(/Confirmed: 2 \u2192 4.*Offer holds: 1 \u2192 2.*Total places: 12 \u2192 14.*Available: 9 \u2192 8/i);
  expect(offline).toHaveTextContent(/Total places: 8 \u2192 7.*Available: 7 \u2192 6/i);
  expect(screen.getByText(/^Changes saved\./)).toHaveTextContent(/Confirmed.*Details updated/i);
  const booking = screen.getByRole('region', {name: 'Booking updates'});
  expect(booking.querySelector('[aria-current="step"] .status')).toHaveTextContent(/^Confirmed$/i);
  expect(calls.filter(call => call.path === registrationPath && call.method === 'GET')).toHaveLength(2);
});

it('displays an offered place expiry in its event zone and requests refresh at the deadline', async () => {
  vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']});
  try {
    vi.setSystemTime(new Date('2027-01-10T01:00:00Z'));
    const record = detail([]);
    record.event_timezone = 'Asia/Kuala_Lumpur';
    record.registration.status = 'waiting';
    record.booking_state = 'offered';
    record.review = {state:'eligible'};
    record.allowed_actions = ['accept_offer', 'decline_offer'];
    record.offer = {id: 'synthetic-offer', state: 'offered', registration_id: regId, expires_at: '2027-01-10T01:02:00Z', version: 1};
    const {calls} = mount(() => json(record), {initialRegistration: regId}, {id: 'synthetic-user', role: 'user'});
    await act(async () => {});
    const expiry = screen.getByText(/Offer expires:/i);
    expect(screen.getByRole('button',{name:'Accept place'})).toBeEnabled();
    expect(expiry).toHaveTextContent(/9:02.*MYT.*2 minutes remaining/i);
    act(() => vi.advanceTimersByTime(60_000));
    expect(expiry).toHaveTextContent(/1 minutes? remaining/i);
    act(() => vi.advanceTimersByTime(60_000));
    expect(expiry).toHaveTextContent('Refresh this booking to check the offer.');
    expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
    expect(calls.map(({method, path}) => [method, path])).toEqual([['GET', registrationPath]]);
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])('submits managed edit times from top-level policy in the event zone (server refusal: %s)', async refuse => {
  const record = {...managed,
    workflow: {version: 7, state: 'draft', timezone: 'Asia/Kuala_Lumpur',
      registration_opens_at: managed.workflow.registration_opens_at, registration_closes_at: managed.workflow.registration_closes_at},
    policy: {checkin_opens_at: '2027-01-10T00:30:00Z', checkin_closes_at: '2027-01-10T02:00:00Z'}};
  let updated;
  const {calls} = mount(({method, path, body}) => {
    if (path === eventPath) return json(updated || record);
    if (path === eventPath + '/stats') return json(stats);
    if (path === eventPath + '/edit' && method === 'POST') {
      if (refuse) return json({detail: {code: 'INVALID_INPUT', message: 'Check-in closes does not match the event policy.'}}, 422);
      const data = body.data;
      updated = {...record, event: {...record.event, ...data.event},
        workflow: {...record.workflow, version: 8, registration_opens_at: data.registration_opens_at,
          registration_closes_at: data.registration_closes_at},
        policy: {checkin_opens_at: data.checkin_opens_at, checkin_closes_at: data.checkin_closes_at}};
      return applied(body, 'event_edit', eventId, {event_public_id: eventId});
    }
    throw new Error('Unexpected request ' + path);
  }, {initialEvent: eventId, openEventWorkspace: true, initialMode: 'edit'});
  const form = await screen.findByRole('form', {name: 'Edit event'});
  const submit = within(form).getByRole('button', {name: 'Edit event'});
  await waitFor(() => expect(submit).toBeEnabled());
  expect(form.elements.namedItem('checkin_opens_at')).toHaveValue('2027-01-10T08:30');
  expect(form.elements.namedItem('checkin_closes_at')).toHaveValue('2027-01-10T10:00');
  const edits = {start_time: '2027-01-11T10:00', end_time: '2027-01-11T12:00',
    registration_opens_at: '2027-01-02T09:00', registration_closes_at: '2027-01-10T18:00',
    checkin_opens_at: '2027-01-11T09:30', checkin_closes_at: '2027-01-11T11:45'};
  for (const [name, value] of Object.entries(edits)) change(form, name, value);
  await userEvent.click(submit);
  if (refuse) {
    expect(await screen.findByRole('alert')).toHaveTextContent('Check-in closes does not match the event policy.');
    for (const [name, value] of Object.entries(edits)) expect(form.elements.namedItem(name)).toHaveValue(value);
    expect(submit).toBeEnabled();
  } else {
    await screen.findByText(/Details updated\./);
    expect(screen.getByRole('form', {name: 'Edit event'}).elements.namedItem('checkin_closes_at')).toHaveValue(edits.checkin_closes_at);
  }
  const posts = calls.filter(call => call.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({path: eventPath + '/edit', body: {expected_version: 7, data: {
    timezone: 'Asia/Kuala_Lumpur', event: {start_time: '2027-01-11T02:00:00.000Z', end_time: '2027-01-11T04:00:00.000Z'},
    registration_opens_at: '2027-01-02T01:00:00.000Z', registration_closes_at: '2027-01-10T10:00:00.000Z',
    checkin_opens_at: '2027-01-11T01:30:00.000Z', checkin_closes_at: '2027-01-11T03:45:00.000Z'}}});
});

it('returns the assigned leader from the exact application to its own event workspace', async () => {
  const actor = {id: 'synthetic-entry-leader', role: 'leader'};
  const {calls, navigate} = mount(({path}) => {
    if (path === registrationPath) return json(detail([]));
    if (path === eventPath) return json(managed);
    if (path.endsWith('/stats')) return json(stats);
    return json([]);
  }, {initialEvent: eventId, initialRegistration: regId, openEventWorkspace: true}, actor);
  await screen.findByText(regId,{selector:'.review-reference p'});
  await userEvent.click(screen.getByRole('button', {name: 'Leader workspace', exact: true}));
  expect(navigate).toHaveBeenCalledWith('leader', {event: eventId});
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(0);
  expect(calls.some(call => call.path === registrationPath && call.method === 'GET')).toBe(true);
});

it.each(['different registration', 'expired', 'unreadable expiry', 'no permission', 'auto-confirmed', 'wrong account'])(
  'never exposes an active decision for an invalid or superseded offer (%s)', async scenario => {
    const record = detail(['accept_offer','decline_offer']);
    record.registration.status = 'waiting';
    record.booking_state = 'offered';
    record.review = {state:'eligible'};
    record.offer = {id:'test-offer',state:'offered',registration_id:regId,expires_at:'2099-07-01T12:00:00Z',version:3};
    if (scenario === 'different registration') record.offer.registration_id = regId + '2';
    if (scenario === 'expired') record.offer.expires_at = '2020-07-01T12:00:00Z';
    if (scenario === 'unreadable expiry') delete record.offer.expires_at;
    if (scenario === 'no permission') record.allowed_actions = [];
    if (scenario === 'wrong account') record.registration.participant_user_id = 'other-user';
    if (scenario === 'auto-confirmed') {
      record.registration.status = 'approved';
      record.registration.confirmation_method = 'automatic';
      record.booking_state = 'confirmed';
    }
    const {calls} = mount(() => json(record), {initialRegistration:regId}, {id:'synthetic-user',role:'user'});
    await screen.findByRole('heading',{name:'Demo Guest'});
    expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
    if (scenario === 'auto-confirmed') expect(screen.getByText('Automatically confirmed')).toBeVisible();
    expect(calls.map(({method,path}) => [method,path])).toEqual([['GET',registrationPath]]);
  },
);

it('loads assignment records only when expanded and retries a failed lookup without a write', async () => {
  let reads = 0;
  const {calls} = mount(({path}) => {
    if (path === eventPath + '/leaders') {
      if (++reads === 1) return json({detail:{message:'Service unavailable'}},503);
      return json({leaders:[]});
    }
    if (path.includes('accounts?scope=assignable_leaders')) return json({accounts:[]});
    throw new Error('Unexpected request');
  }, {initialEvent:eventId});
  const panel = screen.getByText('Leader assignments and referral', {selector:'summary'});
  expect(calls).toHaveLength(0);
  await userEvent.click(panel);
  const section = within(panel.closest('details'));
  await userEvent.click(await section.findByRole('button',{name:'Retry'}));
  await section.findByText('No leader assignments yet.');
  expect(reads).toBe(2);
  expect(calls.every(call=>call.method === 'GET')).toBe(true);
  expect(calls).toHaveLength(3);
});
