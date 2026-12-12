import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {ParticipantWaitlist} from './ParticipantWaitlist.jsx';
import {demoTransport} from './demo-transport.js';

const registrationId = '01K00000000000000000000001';
const user = {id:'synthetic-user',role:'user'};
const runtime = {withVerifiedAccount: fn => fn('synthetic-token',user)};
const data = {version:2,editable:true,auto_confirm:false,allow_auto_confirm:true,offer:null,offer_expired:false};
const calls = fetch => fetch.mock.calls.filter(([path]) => path.startsWith('/api/v2/'));
const response = value => ({ok:true,json:async()=>value});
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});
it('saves only an explicit participant choice immediately and uses the current version', async()=>{
 const fetch=vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
   .mockResolvedValueOnce(response({...data,version:3,auto_confirm:true}))
   .mockResolvedValueOnce(response({...data,version:4}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 const toggle = await screen.findByRole('switch',{name:'Confirm my place automatically when allowed'});
 expect(toggle).not.toBeChecked();
 expect(toggle).toHaveAccessibleDescription('If offered a place, reply before the deadline.');
 expect(screen.queryByRole('button',{name:'Save preference'})).toBeNull();
 expect(calls(fetch)).toHaveLength(1);
 fireEvent.click(toggle);
 expect(await screen.findByText('Saved')).toBeVisible();
 expect(toggle).toBeChecked();
 expect(toggle).toHaveAccessibleDescription('If a place opens, no reply is needed.');
 expect(screen.queryByText(/reply before the deadline/)).toBeNull();
 fireEvent.click(toggle);
 expect(screen.queryByText('Saved')).toBeNull();
 expect(await screen.findByText('Saved')).toBeVisible();
 expect(toggle).not.toBeChecked();
 expect(fetch.mock.calls.filter(([,options]) => options.method === 'PUT').map(([,options]) => JSON.parse(options.body)))
   .toEqual([{expected_version:2,auto_confirm:true},{expected_version:3,auto_confirm:false}]);
});
it('shows expired offers and does not offer decisions',async()=>{
 vi.spyOn(demoTransport,'fetch').mockResolvedValue(response({...data,offer_expired:true}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 expect(await screen.findByText(/Your offer has expired/)).toBeVisible();
 expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it('sends a scoped offer decision and blocks retries after an uncertain result',async()=>{
 const offer={id:'bd098229-a1c0-430d-a7e2-72e1a2c1ac11',registration_id:registrationId,state:'offered',version:1,expires_at:'2099-01-01T00:00:00Z'};
 const fetch=vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response({...data,offer})).mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValue(response({...data,offer}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 expect(await screen.findByText('Declining this place cancels this application.')).toBeVisible();
 fireEvent.click(await screen.findByRole('button',{name:'Accept place'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('result is unknown');
 const posted=fetch.mock.calls.find(([,options]) => options.method === 'POST');
 expect(posted[0]).toBe('/api/v2/operations/offers/'+offer.id+'/accept');
 const body=JSON.parse(posted[1].body);
 expect(body).toMatchObject({contract_version:'rose.demo-journey.v1',expected_version:1,data:{}});
 expect(body.operation_id).toMatch(/^[0-9a-f-]{36}$/);
 fireEvent.click(screen.getByRole('button',{name:'Refresh waiting list'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Accept place'})).toBeDisabled());
});

it('updates a compact offer to expired when its deadline passes without a refresh', async () => {
  vi.useFakeTimers();
  try {
    const deadline = new Date(Date.now() + 5000).toISOString();
    const offer = {id:'bd098229-a1c0-430d-a7e2-72e1a2c1ac11',registration_id:registrationId,state:'offered',version:1,expires_at:deadline};
    vi.spyOn(demoTransport,'fetch').mockResolvedValue(response({...data,offer}));
    await act(async () => {render(<ParticipantWaitlist compact runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);});
    expect(screen.getByText('Place on hold')).toBeVisible();
    await act(async () => {vi.advanceTimersByTime(6000);});
    expect(screen.getByText(/Your offer has expired/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  } finally {vi.useRealTimers();}
});

it.each([
  {...data, auto_confirm:true},
  {...data, version:3, auto_confirm:false},
  {version:3, auto_confirm:true}
])('never reports a mismatched or incomplete consent response as saved', async result => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data)).mockResolvedValueOnce(response(result))
    .mockRejectedValueOnce(new TypeError('readback unavailable'));
  render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
  fireEvent.click(await screen.findByRole('switch'));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Saved')).toBeNull();
  expect(screen.getByRole('switch')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Check latest result'})).toBeVisible();
});

it('ignores the previous booking’s delayed save after changing registration', async () => {
  let finish;
  vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
    .mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}))
    .mockResolvedValueOnce(response(data));
  const args = {runtime, auth:{user, revision:1}};
  const view = render(<ParticipantWaitlist {...args} registrationId={registrationId}/>);
  fireEvent.click(await screen.findByRole('switch'));
  expect(screen.getByText('Saving…')).toBeVisible();
  expect(screen.getByRole('switch')).toBeDisabled();
  view.rerender(<ParticipantWaitlist {...args} registrationId="01K00000000000000000000002"/>);
  expect(await screen.findByRole('switch')).not.toBeChecked();
  await act(async () => finish(response({...data,version:3,auto_confirm:true})));
  expect(screen.getByRole('switch')).not.toBeChecked();
  expect(screen.queryByText('Saved')).toBeNull();
});

it('checks an uncertain PUT before reporting a confirmed readback, without new writes', async()=>{
 let complete;
 const fetch = vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
   .mockRejectedValueOnce(new TypeError('connection lost'))
   .mockImplementationOnce(() => new Promise(resolve => {complete=resolve;}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 const toggle = await screen.findByRole('switch');
 fireEvent.click(toggle);
 expect(await screen.findByText('Checking…')).toBeVisible();
 expect(screen.queryByText('If a place opens, no reply is needed.')).toBeNull();
 expect(toggle).toBeChecked();
 expect(toggle).toBeDisabled();
 expect(toggle.closest('[data-update-pending]')).toHaveAttribute('data-update-pending','true');
 fireEvent.click(toggle);
 await act(async () => complete(response({...data, version:3,auto_confirm:true})));
 expect(screen.getByText('Saved')).toBeVisible();
 expect(toggle).toBeChecked();
 expect(toggle).toBeEnabled();
 expect(calls(fetch).map(([,options])=>options.method)).toEqual(['GET','PUT','GET']);
});

it('keeps an unresolved change pending on unadvanced reads until a later GET settles it', async()=>{
 const fetch = vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
   .mockResolvedValueOnce({ok:false,status:504})
   .mockResolvedValueOnce(response(data))
   .mockResolvedValueOnce(response({...data,version:5,auto_confirm:false}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 const toggle = await screen.findByRole('switch');
 fireEvent.click(toggle);
 expect(await screen.findByRole('alert')).toHaveTextContent('Save not confirmed.');
 expect(toggle).toBeChecked();
 expect(toggle).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Check latest result'}));
 await waitFor(() => expect(toggle).toBeEnabled());
 expect(toggle).not.toBeChecked();
 expect(screen.queryByText('Saved')).toBeNull();
 expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Showing the current setting.');
 expect(calls(fetch).map(([,options])=>options.method)).toEqual(['GET','PUT','GET','GET']);
});

it('rolls back an explicitly refused choice and clears private values when access is revoked', async()=>{
 vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
   .mockResolvedValueOnce({ok:false,status:422}).mockResolvedValueOnce({ok:false,status:403});
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 const toggle = await screen.findByRole('switch');
 fireEvent.click(toggle);
 expect(await screen.findByRole('alert')).toHaveTextContent('Failed');
 expect(toggle).not.toBeChecked();
 expect(toggle).toBeEnabled();
 fireEvent.click(toggle);
 await waitFor(() => expect(screen.queryByRole('switch')).toBeNull());
 expect(screen.getByRole('alert')).toHaveTextContent('Could not load');
});

const held = {id:'bd098229-a1c0-430d-a7e2-72e1a2c1ac22', registration_id:registrationId,
  state:'offered',version:2,expires_at:'2099-03-01T10:00:00Z'};
it.each([
  {offer:{...held,registration_id:'someone-else'}},
  {offer:{...held,version:'2'}},
  {offer:{...held,expires_at:'not-a-date'}},
  {offer:{...held,state:'accepted'}},
  {offer:held,allowed_actions:['decline_offer']},
  {offer:held,editable:false},
  {offer:held,booking_state:'cancelled'},
  {offer:held,status:'approved'},
  {offer:held,offer_expired:true},
  {offer:held,confirmation_method:'automatic'},
])('does not enable stale, mismatched or disallowed offer decisions', async details=>{
 const fetch = vi.spyOn(demoTransport,'fetch').mockResolvedValue(response({...data,...details}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 await waitFor(() => expect(screen.queryByText('Checking your booking…')).toBeNull());
 const accept = screen.queryByRole('button',{name:'Accept place'});
 if (accept) expect(accept).toBeDisabled();
 expect(screen.queryByRole('switch')).toBeNull();
 expect(calls(fetch)).toHaveLength(1);
 if (details.confirmation_method) expect(screen.getByRole('status')).toHaveTextContent('Confirmed');
});

it('clears scoped data immediately on account change even during a pending write',async()=>{
 let finish;
 const fetch=vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
   .mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
 const {rerender}=render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 fireEvent.click(await screen.findByRole('switch'));
 rerender(<ParticipantWaitlist runtime={runtime} auth={{user:{...user,id:'other'},revision:2}} registrationId={registrationId}/>);
 expect(screen.queryByRole('switch')).toBeNull();
 await act(async () => finish(response({...data,version:3,auto_confirm:true})));
 expect(screen.queryByText('Saved')).toBeNull();
 expect(calls(fetch)).toHaveLength(2);
});

it.each([true,false])('requires an offer receipt bound to the current registration (matching %s)', async matching=>{
 const onChanged = vi.fn();
 const fetch = vi.spyOn(demoTransport,'fetch').mockImplementation(async (path,options)=>{
   if (options.method === 'GET') return response({...data,offer:held});
   const request=JSON.parse(options.body);
   return response({contract_version:request.contract_version,operation_id:request.operation_id,outcome:'applied',
     kind:'offer_accept',resource_id:held.id,effects:{registration_id:matching ? registrationId : 'other',status:'approved'}});
 });
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId} onChanged={onChanged}/>);
 const accept = await screen.findByRole('button',{name:'Accept place'});
 fireEvent.click(accept);
 if (matching) {
   expect(await screen.findByText(/Decision saved/)).toBeVisible();
   expect(onChanged).toHaveBeenCalledTimes(1);
 } else {
   expect(await screen.findByRole('alert')).toHaveTextContent('result is unknown');
   expect(onChanged).not.toHaveBeenCalled();
   fireEvent.click(screen.getByRole('button',{name:'Refresh waiting list'}));
   expect(await screen.findByRole('button',{name:'Accept place'})).toBeDisabled();
 }
 expect(fetch.mock.calls.filter(([,options]) => options.method === 'POST')).toHaveLength(1);
});
