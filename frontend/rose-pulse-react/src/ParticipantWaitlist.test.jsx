import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {ParticipantWaitlist} from './ParticipantWaitlist.jsx';
import {demoTransport} from './demo-transport.js';

const registrationId = '01K00000000000000000000001';
const user = {id:'synthetic-user',role:'user'};
const runtime = {withVerifiedAccount: fn => fn('synthetic-token',user)};
const data = {version:2,editable:true,auto_confirm:false,allow_auto_confirm:true,offer:null,offer_expired:false};
const response = value => ({ok:true,json:async()=>value});
afterEach(()=>{cleanup();vi.restoreAllMocks();localStorage.clear();});
it('saves explicit participant consent with the version read from the server', async()=>{
 const fetch=vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data)).mockResolvedValueOnce(response({...data,version:3,auto_confirm:true}));
 render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
 expect(await screen.findByText(/Your queue position stays the same/)).toBeVisible();
 expect(screen.getByText(/automatically confirmed place needs no reply/)).toBeVisible();
 expect(screen.getByText(/accept it before the deadline/)).toBeVisible();
 expect(screen.getByText('Your choice applies to this application once saved.')).toBeVisible();
 const toggle = screen.getByRole('switch',{name:'Confirm my place automatically when allowed'});
 const save = screen.getByRole('button',{name:'Save preference'});
 expect(toggle).not.toBeChecked();
 expect(save).toBeDisabled();
 expect(toggle).toHaveAccessibleDescription(/Your queue position stays the same/);
 fireEvent.click(toggle);
 expect(screen.getByText('Save to apply this change.')).toBeVisible();
 expect(fetch.mock.calls.some(([,options]) => options.method === 'PUT')).toBe(false);
 fireEvent.click(save);
 expect(await screen.findByText('Preference saved.')).toBeVisible();
 fireEvent.click(toggle);
 expect(screen.queryByText('Preference saved.')).toBeNull();
 expect(screen.getByText('Save to apply this change.')).toBeVisible();
 expect(JSON.parse(fetch.mock.calls.find(([,options]) => options.method === 'PUT')[1].body)).toEqual({expected_version:2,auto_confirm:true});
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
    expect(screen.getByText('A place is being held for you')).toBeVisible();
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
  vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data)).mockResolvedValueOnce(response(result));
  render(<ParticipantWaitlist runtime={runtime} auth={{user,revision:1}} registrationId={registrationId}/>);
  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(screen.getByRole('button',{name:'Save preference'}));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Preference saved.')).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
});

it('ignores the previous booking’s delayed save after changing registration', async () => {
  let finish;
  vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(response(data))
    .mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}))
    .mockResolvedValueOnce(response(data));
  const args = {runtime, auth:{user, revision:1}};
  const view = render(<ParticipantWaitlist {...args} registrationId={registrationId}/>);
  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(screen.getByRole('button',{name:'Save preference'}));
  expect(screen.getByRole('button',{name:'Saving…'})).toBeDisabled();
  view.rerender(<ParticipantWaitlist {...args} registrationId="01K00000000000000000000002"/>);
  expect(await screen.findByRole('switch')).not.toBeChecked();
  await act(async () => finish(response({...data,version:3,auto_confirm:true})));
  expect(screen.getByRole('switch')).not.toBeChecked();
  expect(screen.queryByText('Preference saved.')).toBeNull();
});
