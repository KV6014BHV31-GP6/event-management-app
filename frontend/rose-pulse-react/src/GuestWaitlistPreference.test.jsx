import React from 'react';
import {act, render, screen, waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect, it, vi} from 'vitest';
import {GuestWaitlistPreference} from './GuestWaitlistPreference.jsx';
import {guestWaitlistRequest} from './waitlist-api.js';
import {changeLanguage} from './i18n/index.js';

const id = '01K00000000000000000000001';
const grant = {registration_id:id, grant_token:'synthetic-guest-grant'};
const preference = {version:2, editable:true, auto_confirm:false, allow_auto_confirm:true};
const response = data => ({ok:true, json:async () => data});
const label = 'Confirm my place automatically when allowed';

it('reads, saves and reads back a guest preference without a signed-in account', async () => {
  let stored = {...preference};
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
    expect(path).toBe('/api/v2/waitlist/registrations/' + id);
    expect(options.headers['X-Guest-Grant']).toBe(grant.grant_token);
    expect(options.headers.Authorization).toBeUndefined();
    if (options.method === 'PUT') {
      const data = JSON.parse(options.body);
      expect(data.expected_version).toBe(stored.version);
      stored = {...stored, version:stored.version + 1, auto_confirm:data.auto_confirm};
    }
    return response({...stored});
  });
  const user = userEvent.setup();
  const first = render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  expect(await screen.findByRole('switch', {name:label})).not.toBeChecked();
  await user.click(screen.getByRole('switch', {name:label}));
  await screen.findByText('Saved');
  expect(screen.getByRole('switch', {name:label})).toBeChecked();
  first.unmount();
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  expect(await screen.findByRole('switch', {name:label})).toBeChecked();
  await user.click(screen.getByRole('switch', {name:label}));
  await screen.findByText('Saved');
  expect(stored.auto_confirm).toBe(false);
  expect(fetch.mock.calls.filter(([, options]) => options.method === 'PUT')).toHaveLength(2);
});

it.each([
  [{...grant, registration_id:'another-booking'}, id],
  [null, id],
  [{...grant, expires_at:'2020-01-01T00:00:00Z'}, id],
  [grant, '../another-booking'],
])('does not send an invalid or differently scoped guest grant', async (access, ref) => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  await expect(guestWaitlistRequest(access, ref)).rejects.toThrow('Verify this booking');
  expect(fetch).not.toHaveBeenCalled();
});

it('requires a fresh read after a conflicting save and uses its version', async () => {
  let reads = 0, writes = 0;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => {
    if (options.method === 'GET') return response({...preference, version:++reads + 1});
    writes++;
    if (writes === 1) return {ok:false, status:409};
    expect(JSON.parse(options.body)).toEqual({expected_version:3, auto_confirm:true});
    return response({...preference, version:4, auto_confirm:true});
  });
  const user = userEvent.setup();
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  await user.click(await screen.findByRole('switch', {name:label}));
  await screen.findByRole('alert');
  expect(screen.getByRole('switch')).not.toBeChecked();
  expect(writes).toBe(1);
  expect(reads).toBe(2);
  await user.click(await screen.findByRole('switch', {name:label}));
  await screen.findByText('Saved');
  expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['GET','PUT','GET','PUT']);
});

it('ignores an old guest save after a different booking is selected', async () => {
  let finishSave;
  const secondId = '01K00000000000000000000002';
  const secondGrant = {registration_id:secondId, grant_token:'second-synthetic-grant'};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => {
    if (options.method === 'PUT') return new Promise(resolve => {finishSave = resolve;});
    return response(preference);
  });
  const user = userEvent.setup();
  const view = render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  await user.click(await screen.findByRole('switch', {name:label}));
  await waitFor(() => expect(finishSave).toBeTypeOf('function'));
  view.rerender(<GuestWaitlistPreference grant={secondGrant} registrationId={secondId}/>);
  expect(await screen.findByRole('switch', {name:label})).not.toBeChecked();
  await act(async () => finishSave(response({...preference, version:3, auto_confirm:true})));
  expect(screen.getByRole('switch', {name:label})).not.toBeChecked();
  expect(screen.queryByText('Saved')).toBeNull();
});

it('does not offer changes when the server marks the preference read-only', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({...preference, editable:false}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  await waitFor(() => expect(screen.queryByText('Checking your preference…')).toBeNull());
  expect(screen.queryByRole('switch')).toBeNull();
});

it('keeps an existing offer separate from automatic confirmation consent', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({...preference, offer:{state:'offered'}}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  await waitFor(() => expect(screen.queryByText('Checking your preference…')).toBeNull());
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', {name:'Accept place'})).toBeNull();
});

it('renders the guest preference in Malay and respects invitation-only policy', async () => {
  await changeLanguage('ms');
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({...preference, allow_auto_confirm:false}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  expect(await screen.findByText('Acara ini kini menghantar jemputan.')).toBeVisible();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('button', {name:'Simpan pilihan'})).toBeNull();
});

it('supports a keyboard-only guest change with immediate feedback', async () => {
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(response(preference))
    .mockResolvedValueOnce(response({...preference,version:3,auto_confirm:true}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  const user = userEvent.setup();
  const toggle = await screen.findByRole('switch',{name:label});
  await user.tab();
  expect(toggle).toHaveFocus();
  await user.keyboard(' ');
  expect(toggle).toBeChecked();
  expect(toggle).toHaveAccessibleDescription('If a place opens, no reply is needed.');
  expect(await screen.findByText('Saved')).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps a guest change pending offline and rechecks the same grant without retrying the write', async () => {
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(response(preference))
    .mockRejectedValueOnce(new TypeError('network')).mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(response({...preference, version:3,auto_confirm:true}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  const user = userEvent.setup();
  const toggle = await screen.findByRole('switch');
  await user.click(toggle);
  expect(await screen.findByRole('alert')).toHaveTextContent('Save not confirmed.');
  expect(toggle).toBeDisabled();
  expect(toggle).toBeChecked();
  await user.click(screen.getByRole('button', {name:'Check latest result'}));
  expect(await screen.findByText('Saved')).toBeVisible();
  expect(toggle).toBeEnabled();
  expect(fetch.mock.calls.map(([,options])=>options.method)).toEqual(['GET','PUT','GET','GET']);
  expect(fetch.mock.calls.every(([,options])=>options.headers['X-Guest-Grant'] === grant.grant_token)).toBe(true);
});

it('lets a guest withdraw existing consent when the policy changes to invitation-only', async () => {
  const value = {...preference, auto_confirm:true, allow_auto_confirm:false};
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(response(value))
    .mockResolvedValueOnce(response({...value,auto_confirm:false,version:3}));
  render(<GuestWaitlistPreference grant={grant} registrationId={id}/>);
  const toggle = await screen.findByRole('switch');
  expect(toggle).toBeChecked();
  await userEvent.setup().click(toggle);
  expect(await screen.findByText('Saved')).toBeVisible();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({expected_version:2,auto_confirm:false});
});
