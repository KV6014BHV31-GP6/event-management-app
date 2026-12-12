import React from 'react';
import {render, screen, fireEvent, waitFor} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import OrganizerWaitlistPolicy from './OrganizerWaitlistPolicy.jsx';
import {waitlistRequest} from './waitlist-api.js';
vi.mock('./waitlist-api.js', () => ({waitlistRequest: vi.fn()}));
const runtime = {}, user = {id:'synthetic-organizer'};
const policy = {version: 2, allow_auto_confirm:false, offer_minutes:60, editable:true};
afterEach(() => vi.resetAllMocks());
it('reads policy and saves the chosen setting with the observed version', async () => {
  waitlistRequest.mockResolvedValueOnce(policy).mockResolvedValueOnce({...policy, version:3, allow_auto_confirm:true});
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  await screen.findByText('Offer hold (minutes): 60');
  fireEvent.change(screen.getByLabelText('Choose policy'), {target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'Save policy'}));
  await screen.findByText('Saved');
  expect(waitlistRequest).toHaveBeenLastCalledWith(runtime,user,'/events/event123',{allow_auto_confirm:true,expected_version:2});
  expect(screen.getByRole('button',{name:'Save policy'})).toBeDisabled();
});
it('requires a fresh read after an uncertain or stale write', async () => {
  waitlistRequest.mockResolvedValueOnce(policy).mockRejectedValueOnce(new Error('timeout'));
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  await screen.findByLabelText('Choose policy');
  fireEvent.change(screen.getByLabelText('Choose policy'), {target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'Save policy'}));
  await screen.findByText('Save not confirmed.');
  expect(screen.queryByRole('button',{name:'Save policy'})).toBeNull();
  expect(waitlistRequest).toHaveBeenCalledTimes(2);
});
it('does not permit edits after the event closes', async () => {
  waitlistRequest.mockResolvedValueOnce({...policy, editable:false});
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  await screen.findByText('This event policy can no longer be changed.');
  expect(screen.getByLabelText('Choose policy')).toBeDisabled();
});
it('defers reads until expansion and checks uncertain results without a second write', async () => {
  waitlistRequest.mockResolvedValueOnce(policy).mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce({...policy, version:3, allow_auto_confirm:true});
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  expect(waitlistRequest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  fireEvent.change(await screen.findByLabelText('Choose policy'), {target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'Save policy'}));
  fireEvent.click(await screen.findByRole('button',{name:'Check latest result'}));
  expect(await screen.findByLabelText('Choose policy')).toHaveValue('auto');
  expect(screen.queryByText('Saved')).toBeNull();
  expect(waitlistRequest.mock.calls.filter(args => args[3])).toHaveLength(1);
  expect(waitlistRequest).toHaveBeenLastCalledWith(runtime,user,'/events/event123');
});
it('drops stale data on conflict and reloads the new version only on retry', async () => {
  waitlistRequest.mockResolvedValueOnce(policy).mockRejectedValueOnce({status:409})
    .mockResolvedValueOnce({...policy,version:5});
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  fireEvent.change(await screen.findByLabelText('Choose policy'), {target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'Save policy'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('The policy changed.');
  expect(screen.queryByLabelText('Choose policy')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Retry'}));
  expect(await screen.findByLabelText('Choose policy')).toHaveValue('offer');
  expect(waitlistRequest).toHaveBeenCalledTimes(3);
});
it('does not expose a prior event while a policy response is in flight', async () => {
  let resolve;
  waitlistRequest.mockReturnValueOnce(new Promise(done=>{resolve=done;}));
  const view=render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  await waitFor(() => expect(waitlistRequest).toHaveBeenCalledTimes(1));
  view.rerender(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event456"/>);
  resolve(policy);
  await Promise.resolve();
  expect(screen.queryByLabelText('Choose policy')).toBeNull();
  expect(waitlistRequest).toHaveBeenCalledTimes(1);
});
it('never treats the old version as proof that a timed-out save failed', async () => {
  waitlistRequest.mockResolvedValueOnce(policy).mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(policy).mockResolvedValueOnce({...policy, version:3, allow_auto_confirm:true});
  render(<OrganizerWaitlistPolicy runtime={runtime} user={user} eventId="event123"/>);
  fireEvent.click(screen.getByText('Waitlist allocation policy'));
  fireEvent.change(await screen.findByLabelText('Choose policy'), {target:{value:'auto'}});
  fireEvent.click(screen.getByRole('button',{name:'Save policy'}));
  fireEvent.click(await screen.findByRole('button',{name:'Check latest result'}));
  const retry = await screen.findByRole('button',{name:'Check latest result'});
  expect(screen.queryByLabelText('Choose policy')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByLabelText('Choose policy')).toHaveValue('auto');
  expect(waitlistRequest.mock.calls.filter(args => args[3])).toHaveLength(1);
});
