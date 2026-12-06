import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, fireEvent, render, screen} from '@testing-library/react';
import JourneyWorkspace from './JourneyWorkspace.jsx';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(['idle', 'focus', 'pageshow', 'visibilitychange'])('clears private guest details on expiry (%s)', async mode => {
  vi.useFakeTimers();
  const id = '01K00000000000000000000001';
  const deadline = Date.now() + 60_000;
  const response = data => ({ok:true, status:200, json:async () => data});
  vi.spyOn(globalThis, 'fetch').mockImplementation(async path => {
    if (path.endsWith('/challenges')) return response({challenge_id:id, demo_access_token:'synthetic'});
    if (path.endsWith('/verify')) return response({registration_id:id, grant_token:'synthetic', expires_at:new Date(deadline).toISOString()});
    return response({registration:{id, first_name:'Private', last_name:'Guest', supporting_documents:[]},
      booking_state:'confirmed', review:{state:'eligible'}, version:3, allowed_actions:['cancel']});
  });
  render(<JourneyWorkspace runtime={{}} auth={{user:null, revision:1}} initialGuestLookup />);
  const fill = (name, value) => fireEvent.change(screen.getByLabelText(name), {target:{value}});
  const click = name => act(async () => { fireEvent.click(screen.getByRole('button', {name})); });
  fill('Registration reference', id);
  fill('Phone', '0000000001');
  await click('Request verification code');
  fill('Verification code', '123456');
  await click('Verify code');
  expect(screen.getByText('Private Guest')).toBeVisible();
  await act(async () => {
    if (mode === 'idle') vi.advanceTimersByTime(60_000);
    else {
      vi.setSystemTime(deadline);
      (mode === 'visibilitychange' ? document : window).dispatchEvent(new Event(mode));
    }
  });
  expect(screen.queryByText('Private Guest')).toBeNull();
  expect(screen.getByLabelText('Phone')).toHaveValue('');
  expect(screen.getByText('Guest access expired. Request a new verification code.')).toBeVisible();
});
