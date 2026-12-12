import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import JourneyWorkspace from './JourneyWorkspace.jsx';
import { changeLanguage, tr } from './i18n/index.js';
const response = data => ({
  ok: true,
  status: 200,
  json: async () => data
});
const scrollIntoView = vi.fn();
const applicationReference = '01K00000000000000000000001';
const publicEvent = {
  title: 'Synthetic community activity',
  public_id: '123456789012345678901',
  start_time: '2026-11-18T01:00:00Z',
  end_time: '2026-11-18T02:00:00Z',
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  delete Element.prototype.scrollIntoView;
});
function fillApplication(form) {
  for (const [label, value] of [
    ['First name', 'Siti'], ['Last name', 'Demo'], ['Phone', '00000001'],
    ['National ID', 'SIM-0001'], ['Age group', '18_29'],
  ]) fireEvent.change(within(form).getByLabelText(label), {target: {value}});
  fireEvent.click(within(form).getByRole('radio', {name: 'Male'}));
}
function deferApplication() {
  let finish;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((_, options) => new Promise(resolve => {
    const body = JSON.parse(options.body);
    finish = () => resolve(response({
      contract_version: body.contract_version,
      operation_id: body.operation_id,
      outcome: 'applied',
      kind: 'application_create',
      resource_id: applicationReference,
      effects: {registration_id: applicationReference, status: 'pending'},
    }));
  }));
  return {fetch, finish: () => finish()};
}
it('catches invalid application phone validation in the workspace without sending a POST', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch');
  render(<JourneyWorkspace runtime={{}} auth={{ user: null, revision: 1 }} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} navigate={() => {}} />);
  const form = screen.getByRole('form', { name: 'Submit application' });
  for (const [label, value] of [['First name', 'Siti'], ['Last name', 'Demo'], ['Phone', '0'.repeat(21)], ['National ID', 'SIM-INVALID-PHONE']])
    fireEvent.change(within(form).getByLabelText(label), { target: { value } });
  fireEvent.change(within(form).getByLabelText('Age group'), { target: { value: '18_29' } });
  fireEvent.submit(form);
  expect(await screen.findByRole('alert')).toHaveTextContent('Check the participant fields and their maximum lengths.');
  expect(fetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  expect(localStorage.length).toBe(0);
});
it('submits null income and unknown attribution without a participant source selector', async () => {
  const {fetch, finish} = deferApplication();
  render(<JourneyWorkspace runtime={{}} auth={{
    user: null,
    revision: 1
  }} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} navigate={() => {}} />);
  const form = screen.getByRole('form', {
    name: 'Submit application'
  });
  const user = userEvent.setup();
  fillApplication(form);
  expect(within(form).queryByRole('group', {name: 'Source'})).toBeNull();
  const submit = within(form).getByRole('button', {name: 'Submit application'});
  await user.click(submit);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(submit).toBeDisabled();
  expect(scrollIntoView).not.toHaveBeenCalled();
  await user.click(submit);
  fireEvent.submit(form);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [path, options] = fetch.mock.calls[0];
  expect(path).toBe('/api/v2/operations/events/123456789012345678901/applications');
  expect(JSON.parse(options.body).data).toEqual({
    application: {
      first_name: 'Siti',
      last_name: 'Demo',
      phone: '00000001',
      national_id: 'SIM-0001',
      gender: 'male',
      age_group_code: '18_29',
      income_band_code: null
    },
    source: {
      kind: 'unknown',
      referral_code: null
    }
  });
  await act(async () => finish());
  expect(screen.queryByText("Saved and refreshed with the latest information.")).not.toBeInTheDocument();
  const dialog = await screen.findByRole('dialog', {name: 'Application submitted successfully'});
  expect(dialog).toHaveTextContent(applicationReference);
  expect(dialog).toHaveTextContent(publicEvent.title);
  expect(dialog).toHaveTextContent('Pending');
  expect(dialog).not.toHaveTextContent('SIM-0001');
  const close = within(dialog).getByRole('button', {name: 'Close'});
  expect(close).toHaveFocus();
  await user.click(close);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const receipt = screen.getByRole('region', {name: 'Pending review'});
  expect(receipt).toHaveAccessibleDescription(`Keep your application reference: ${applicationReference} Applications do not reserve a place.`);
  expect(receipt).toHaveFocus();
  await user.click(within(receipt).getByRole('button', {name:'Open application receipt'}));
  const reopened = await screen.findByRole('dialog');
  expect(reopened).toHaveTextContent(applicationReference);
  await user.click(within(reopened).getByRole('button', {name:'Close'}));
  expect(screen.queryByRole('form', {name: 'Submit application'})).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('focuses a refused application result and retains entered values', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: false,
    status: 422,
    json: async () => ({detail: {code: 'INVALID_INPUT', message: 'The operation was refused. Read the current record.'}}),
  });
  render(<JourneyWorkspace runtime={{}} auth={{user: null, revision: 1}} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} navigate={() => {}} />);
  const form = screen.getByRole('form', {name: 'Submit application'});
  fillApplication(form);
  const idField = within(form).getByLabelText('National ID');
  expect(idField).toHaveAccessibleDescription(/Use up to 50 characters/);
  expect(within(form).getByText('Up to 50 characters')).toBeVisible();
  const submit = within(form).getByRole('button', {name: 'Submit application'});
  await userEvent.click(submit);
  const error = await screen.findByRole('alert');
  expect(error).toHaveTextContent('The operation was refused. Read the current record.');
  await waitFor(() => expect(error).toHaveFocus());
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({block: 'center'});
  expect(scrollIntoView.mock.contexts[0]).toBe(error);
  expect(within(form).getByLabelText('First name')).toHaveValue('Siti');
  expect(within(form).getByLabelText('National ID')).toHaveValue('SIM-0001');
  expect(submit).toBeEnabled();
  expect(screen.queryByRole('heading', {name: 'Pending review'})).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it.each(['actor', 'revision', 'event'])('ignores the completed application after the %s changes', async context => {
  const {fetch, finish} = deferApplication();
  const actor = {id: 'synthetic-applicant', role: 'user'};
  const event = '123456789012345678901';
  const runtime = {withVerifiedAccount: fn => fn('synthetic-token', actor)};
  const props = {runtime, auth: {user: actor, revision: 1}, initialEvent: event, initialPublicEvent: publicEvent, navigate: () => {}};
  const view = render(<JourneyWorkspace {...props} />);
  const form = screen.getByRole('form', {name: 'Submit application'});
  fillApplication(form);
  await userEvent.click(within(form).getByRole('button', {name: 'Submit application'}));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  const updated = {
    actor: {auth: {user: {...actor, id: 'other-synthetic-applicant'}, revision: 1}},
    revision: {auth: {user: actor, revision: 2}},
    event: {initialEvent: '123456789012345678902'},
  }[context];
  view.rerender(<JourneyWorkspace {...props} {...updated} />);
  const browse = screen.getByRole('button', {name: 'Browse events'});
  browse.focus();
  await act(async () => finish());
  await waitFor(() => expect(localStorage.getItem('rose.demo.synthetic.operations.synthetic-applicant')).toBe('[]'));
  expect(browse).toHaveFocus();
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', {name: 'Pending review'})).not.toBeInTheDocument();
});
it('selects a named registration and gates review/correction to server allowed actions', async () => {
  const reg = {
    id: 'reg',
    first_name: 'Siti',
    last_name: 'Demo',
    status: 'pending',
    supporting_documents: []
  };
  const runtime = {
    withVerifiedAccount: fn => fn('token', {
      id: 'owner'
    }),
    api: {
      getOrganizerRegistrations: vi.fn(async () => [reg])
    }
  };
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({
    registration: reg,
    version: 3,
    review: {
      state: 'awaiting_review',
      reason: ''
    },
    booking_state: 'pending',
    offer: null,
    allowed_actions: ['reject', 'request_correction', 'cancel']
  }));
  render(<JourneyWorkspace runtime={runtime} auth={{
    user: {
      id: 'owner',
      role: 'organizer'
    },
    revision: 1
  }} navigate={() => {}} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', {
    name: 'Choose a registration'
  }));
  await waitFor(() => expect(screen.getByRole('option', {
    name: /Siti Demo · Pending review/
  })).toBeInTheDocument());
  await user.selectOptions(screen.getByLabelText('Participant'), 'reg');
  const form = await screen.findByRole('form', {
    name: 'Review application'
  });
  expect(within(form).queryByRole('option', {
    name: 'approve'
  })).not.toBeInTheDocument();
  expect(within(form).getByRole('option', {
    name: 'reject'
  })).toBeInTheDocument();
  expect(screen.queryByRole('form', {
    name: 'Submit correction'
  })).not.toBeInTheDocument();
  expect(screen.getByText('No supporting documents.')).toBeInTheDocument();
});
it('clears private registration content immediately on actor change and ignores delayed read', async () => {
  let resolve;
  const later = new Promise(r => resolve = r);
  const runtime = {
    withVerifiedAccount: fn => fn('token', {
      id: 'owner'
    }),
    api: {
      getOrganizerRegistrations: vi.fn(async () => [{
        id: 'reg',
        first_name: 'Siti',
        last_name: 'Demo',
        status: 'pending'
      }])
    }
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => later);
  const view = render(<JourneyWorkspace runtime={runtime} auth={{
    user: {
      id: 'owner',
      role: 'organizer'
    },
    revision: 1
  }} navigate={() => {}} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', {
    name: 'Choose a registration'
  }));
  await waitFor(() => expect(screen.getByRole('option', {
    name: /Siti Demo · Pending review/
  })).toBeInTheDocument());
  await user.selectOptions(screen.getByLabelText('Participant'), 'reg');
  view.rerender(<JourneyWorkspace runtime={runtime} auth={{
    user: {
      id: 'different',
      role: 'user'
    },
    revision: 2
  }} navigate={() => {}} />);
  resolve(response({
    registration: {
      first_name: 'SECRET',
      last_name: 'LATE'
    },
    review: {
      state: 'awaiting_review'
    },
    booking_state: 'pending',
    allowed_actions: []
  }));
  await waitFor(() => expect(screen.queryByText('SECRET LATE')).not.toBeInTheDocument());
});
it('resolves an active public referral and sends it independently of the entry operator',async()=>{
 const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async(path,options)=>{if(path.includes('/referrals/'))return response({event_public_id:'123456789012345678901',active:true,attribution_kind:'leader_referral',leader_display_name:'Synthetic Leader'});const body=JSON.parse(options.body);return response({contract_version:body.contract_version,operation_id:body.operation_id,outcome:'applied',kind:'application_create',resource_id:applicationReference,effects:{registration_id:applicationReference,status:'pending'}});});
 render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} initialRef="opaque-ref" navigate={()=>{}}/>);await screen.findByText(/Referred by.*Synthetic Leader/);const form=screen.getByRole('form',{name:'Submit application'});expect(within(form).queryByRole('group',{name:'Source'})).not.toBeInTheDocument();const user=userEvent.setup();for(const [label,value] of [['First name','Siti'],['Last name','Demo'],['Phone','00000001'],['National ID','SIM-0001']])await user.type(within(form).getByLabelText(label),value);fireEvent.change(within(form).getByLabelText('Age group'),{target:{value:'18_29'}});await user.click(within(form).getByRole('radio',{name:'Female'}));await user.click(within(form).getByRole('button',{name:'Submit application'}));await screen.findByRole('region',{name:'Pending review'});const body=JSON.parse(fetch.mock.calls.find(([,options])=>options.method==='POST')[1].body);expect(body.data.source).toEqual({kind:'leader_referral',referral_code:'opaque-ref'});expect(body.data.application).not.toHaveProperty('operator_id');expect(within(screen.getByRole('dialog')).getByText(applicationReference)).toBeInTheDocument();
});
it.each([
  {active: false, event_public_id: publicEvent.public_id},
  {active: true, event_public_id: 'other-event'},
])('blocks an unresolved referral without reclassifying it as direct: %o', async result => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({
    attribution_kind: 'leader_referral', leader_display_name: 'Synthetic Leader', ...result,
  }));
  render(<JourneyWorkspace runtime={{}} auth={{user: null, revision: 1}}
    initialEvent={publicEvent.public_id} initialPublicEvent={publicEvent}
    initialRef="fixture-referral" navigate={() => {}} />);
  await screen.findByRole('alert');
  const form = screen.getByRole('form', {name: 'Submit application'});
  fillApplication(form);
  expect(within(form).getByRole('button', {name: 'Submit application'})).toBeDisabled();
  fireEvent.submit(form);
  expect(fetch.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
});
it('does not fall back to Guest after a failed authenticated identity',()=>{render(<JourneyWorkspace runtime={{}} auth={{user:null,hasToken:true,identityBlocked:true,revision:1}} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} navigate={()=>{}}/>);expect(within(screen.getByRole('form',{name:'Submit application'})).getByRole('button',{name:'Submit application'})).toBeDisabled();expect(screen.queryByRole('form',{name:'Get lookup code'})).not.toBeInTheDocument();});

const attributionEvent = '123456789012345678901';
const attributionActor = {id:'synthetic-owner',role:'organizer'};
const eventBreakdown = () => ({
  scope:'event',basis:'all_applications',
  leaders:[
    {leader_id:'synthetic-leader-a',leader_display_name:'Synthetic Leader A',applications:3},
    {leader_id:'synthetic-leader-b',leader_display_name:null,applications:1},
  ],
  unattributed_applications:2,
});
const attributionStats = (leader_breakdown=eventBreakdown()) => ({
  as_of_utc:'2026-11-03T12:00:00Z',
  counts:{applications:6,approved:2,pending:1,waiting:1,rejected:1,cancelled:1},
  quota:{online:{approved:2,capacity:10,offer_holds:0,available:8},offline:{approved:0,capacity:5,offer_holds:0,available:5}},
  attribution:{direct:1,leader_referral:4,unknown:1},
  alert:{state:'normal',threshold:0.2,observed_ratio:0.2},instruction:{text:''},
  ...(leader_breakdown===undefined?{}:{leader_breakdown}),
});
function attributionRuntime(actor=attributionActor) {
  return {withVerifiedAccount:fn=>fn('synthetic-token',actor)};
}
async function readAttribution(stats,actor=attributionActor) {
  const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(response(stats));
  const runtime=attributionRuntime(actor);
  const view=render(<JourneyWorkspace runtime={runtime} auth={{user:actor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByText(tr('Demand, quota and instructions')));

  await screen.findByText(`${tr('Leader instruction')}: ${tr('No instruction yet')}`);
  return {fetch,runtime,user,view};
}
it.each([
  ['en', 'Correction requested', 'offer holds', 'Attribution: direct 1 · leader referral 4 · unknown 1'],
  ['ms', 'Pembetulan diminta', 'tempat ditahan untuk tawaran', 'Sumber rujukan: langsung 1 · rujukan ketua 4 · tidak diketahui 1'],
])('renders the %s statistics labels with the supplied counts', async (language, correction, holds, sources) => {
  await changeLanguage(language);
  const stats = attributionStats();
  stats.counts.correction_requested = 1;
  stats.counts.offer_holds = 1;
  await readAttribution(stats);
  expect(screen.getByText(correction).parentElement).toHaveTextContent('1' + correction);
  expect(screen.getByText(holds).parentElement).toHaveTextContent('1' + holds);
  expect(screen.getByText(sources)).toBeInTheDocument();
  expect(scrollIntoView).not.toHaveBeenCalled();
});
it('leader attribution: shows owner event rows',async()=>{
  const {fetch}=await readAttribution(attributionStats());
  const table=await screen.findByRole('table',{name:'Recorded Leader attribution — this event'});
  expect(within(table).getByRole('columnheader',{name:'Leader'})).toBeInTheDocument();
  expect(within(table).getByRole('columnheader',{name:'Applications'})).toBeInTheDocument();
  expect(within(table).getByRole('row',{name:'Synthetic Leader A 3'})).toBeInTheDocument();
  expect(within(table).getByRole('row',{name:'Leader name unavailable 1'})).toBeInTheDocument();
  expect(within(table).getByRole('row',{name:'Unattributed applications 2'})).toBeInTheDocument();
  expect(within(table).getByRole('row',{name:'All event applications 6'})).toBeInTheDocument();
  expect(screen.getByText('Counts include applications in every status, not confirmed places or attendance.')).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].method).toBe('GET');
});

const selfBreakdown = (applications=2,label='Synthetic Leader A') => ({
  scope:'self',basis:'all_applications',
  leaders:[{leader_id:'synthetic-leader-a',leader_display_name:label,applications}],
  unattributed_applications:null,
});
const selfActor = {id:'synthetic-leader-a',role:'leader'};
const unavailable = 'Recorded Leader attribution is unavailable for this summary.';
it.each([0,2])('leader attribution: shows only the current Leader self row with %i applications',async count=>{
  const {fetch}=await readAttribution(attributionStats(selfBreakdown(count)),selfActor);
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  const list=within(region).getByRole('list',{name:'Your recorded attribution'});
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  expect(list).toHaveTextContent(`Synthetic Leader A · Applications: ${count}`);
  expect(within(region).getByText('Only your recorded attribution is shown. This is not the complete event breakdown.')).toBeInTheDocument();
  expect(within(region).queryByRole('table')).not.toBeInTheDocument();
  expect(region).not.toHaveTextContent('Unattributed applications');
  expect(region).not.toHaveTextContent('synthetic-leader-b');
  expect(region).not.toHaveTextContent(unavailable);
  expect(within(region).queryByText('No applications are attributed to you in this summary.')!==null).toBe(count===0);
  expect(screen.queryByRole('button',{name:'Check before closing',hidden:true})).not.toBeInTheDocument();
  expect(screen.queryByRole('form',{name:'Finalize completed event',hidden:true})).not.toBeInTheDocument();
  expect(fetch.mock.calls.every(([,options])=>options.method==='GET')).toBe(true);
});

it.each([
  ['event-wide response',()=>eventBreakdown()],
  ['foreign self row',()=>({...selfBreakdown(),leaders:[{leader_id:'FOREIGN-LEADER-ID',leader_display_name:'FOREIGN LEADER NAME',applications:934}]})],
  ['extra foreign self row',()=>({...selfBreakdown(),leaders:[...selfBreakdown().leaders,{leader_id:'FOREIGN-LEADER-ID',leader_display_name:'FOREIGN LEADER NAME',applications:934}]})],
  ['missing self row',()=>({...selfBreakdown(),leaders:[]})],
  ['event unattributed count',()=>({...selfBreakdown(),unattributed_applications:934})],
])('leader attribution: hides %s from a Leader',async(_name,make)=>{
  await readAttribution(attributionStats(make()),selfActor);
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  expect(within(region).getByText(unavailable)).toBeInTheDocument();
  expect(region).not.toHaveTextContent(/FOREIGN|934|synthetic-leader-b|Synthetic Leader A/);
  expect(within(region).queryByRole('list')).not.toBeInTheDocument();
  expect(within(region).queryByRole('table')).not.toBeInTheDocument();
});

it('leader attribution: keeps legacy self data unavailable rather than inventing zero',async()=>{
  const stats=attributionStats();delete stats.leader_breakdown;
  await readAttribution(stats,selfActor);
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  expect(within(region).getByText(unavailable)).toBeInTheDocument();
  expect(within(region).queryByRole('list')).not.toBeInTheDocument();
  expect(region).not.toHaveTextContent('No applications are attributed to you in this summary.');
});

it.each([
  ['legacy absent',()=>undefined],
  ['null',()=>null],
  ['wrong basis',()=>({...eventBreakdown(),basis:'confirmed_bookings'})],
  ['wrong scope',()=>({...eventBreakdown(),scope:'self'})],
  ['non-array rows',()=>({...eventBreakdown(),leaders:{PRIVATE:'RAW PAYLOAD'}})],
  ['duplicate ID',()=>({...eventBreakdown(),leaders:[eventBreakdown().leaders[0],eventBreakdown().leaders[0]]})],
  ['negative count',()=>({...eventBreakdown(),unattributed_applications:-1})],
  ['fractional count',()=>({...eventBreakdown(),leaders:[{...eventBreakdown().leaders[0],applications:1.5}]})],
  ['unsafe count',()=>({...eventBreakdown(),unattributed_applications:Number.MAX_SAFE_INTEGER+1})],
  ['unsafe sum',()=>({...eventBreakdown(),leaders:[{...eventBreakdown().leaders[0],applications:Number.MAX_SAFE_INTEGER}],unattributed_applications:2})],
  ['null event bucket',()=>({...eventBreakdown(),unattributed_applications:null})],
  ['wrong total',()=>({...eventBreakdown(),unattributed_applications:3})],
  ['empty ID',()=>({...eventBreakdown(),leaders:[{leader_id:' ',leader_display_name:'PRIVATE NAME',applications:4}]})],
  ['object label',()=>({...eventBreakdown(),leaders:[{leader_id:'PRIVATE-ID',leader_display_name:{secret:'RAW PAYLOAD'},applications:4}]})],
])('leader attribution: marks %s unavailable without raw rows',async(_name,make)=>{
  const stats=attributionStats();const breakdown=make();
  if(breakdown===undefined)delete stats.leader_breakdown;else stats.leader_breakdown=breakdown;
  await readAttribution(stats);
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  expect(within(region).getByText(unavailable)).toBeInTheDocument();
  expect(within(region).queryByRole('table')).not.toBeInTheDocument();
  expect(region).not.toHaveTextContent(/PRIVATE|RAW PAYLOAD|Synthetic Leader A|synthetic-leader-b/);
  expect(region).not.toHaveTextContent('No applications are recorded for this event.');
});

it.each([
  ['empty event',[],0,0,true],
  ['zero assignment',[{leader_id:'synthetic-zero',leader_display_name:'Synthetic Zero',applications:0}],0,0,true],
  ['unattributed event',[],3,3,false],
])('leader attribution: distinguishes %s from unavailable',async(_name,leaders,bucket,total,empty)=>{
  const stats=attributionStats({scope:'event',basis:'all_applications',leaders,unattributed_applications:bucket});
  stats.counts.applications=total;
  await readAttribution(stats);
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  const table=within(region).getByRole('table');
  expect(within(table).getByRole('row',{name:`Unattributed applications ${bucket}`})).toBeInTheDocument();
  expect(within(table).getByRole('row',{name:`All event applications ${total}`})).toBeInTheDocument();
  expect(within(region).queryByText('No applications are recorded for this event.')!==null).toBe(empty);
  expect(region).not.toHaveTextContent(unavailable);
  if(leaders.length)expect(within(table).getByRole('row',{name:'Synthetic Zero 0'})).toBeInTheDocument();
});

it('leader attribution: escapes supplied labels and keeps a long missing-name reference as text',async()=>{
  const markup='<img src=x onerror="globalThis.attributionScriptRan=true">';
  const longId='synthetic-recorded-reference-'.repeat(8);
  const breakdown=eventBreakdown();breakdown.leaders[0].leader_display_name=markup;
  breakdown.leaders[1]={leader_id:longId,leader_display_name:'  ',applications:1};
  await readAttribution(attributionStats(breakdown));
  const region=screen.getByRole('region',{name:'Recorded Leader attribution'});
  expect(within(region).getByText(markup)).toBeInTheDocument();
  expect(region).not.toHaveTextContent(longId);
  expect(region.querySelector('img,script')).toBeNull();
  expect(globalThis.attributionScriptRan).toBeUndefined();
  expect(region).toHaveClass('journey-facts');
});

const attributionCurrentEvent = () => ({
  event:{public_id:attributionEvent,title:'Synthetic attribution event',overview:'Synthetic only',location:'Synthetic venue',
    start_time:'2026-11-03T08:00:00Z',end_time:'2026-11-03T10:00:00Z',online_quota:10,offline_quota:5,image_files:[]},
  workflow:{state:'completed',version:4,timezone:'Asia/Kuala_Lumpur',registration_opens_at:'2026-11-01T08:00:00Z',registration_closes_at:'2026-11-02T10:00:00Z'},
});
it.each(['en', 'ms'])('outbox uses canonical delivery truth and only offers failed retries in %s', async language => {
  await changeLanguage(language);
  const statuses = ['dry_run', 'accepted', 'delivered', 'unknown', 'cancelled', 'expired', 'processing', 'failed'];
  const messages = statuses.map((delivery_status, index) => ({
    id: `notification-${index}`, kind: 'reminder', state: 'failed', delivery_status,
    recipient_hint: 'Synthetic recipient', message: `Synthetic notification ${index}`, version: 1,
  }));
  messages.push({id: 'legacy', kind: 'reminder', state: 'demo_recorded', message: 'Legacy internal notification'});
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async path =>
    response(path.includes('/outbox?') ? {messages} : attributionCurrentEvent()));
  render(<JourneyWorkspace runtime={attributionRuntime()} auth={{user: attributionActor, revision: 1}}
    initialEvent={attributionEvent} navigate={() => {}} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', {name: tr('Open event')}));
  await screen.findByRole('heading', {name: 'Synthetic attribution event'});
  await user.click(screen.getByText(language === 'ms' ? 'Tawaran dan peringatan' : 'Offers and reminders'));
  await user.click(screen.getByText(language === 'ms' ? 'Pengurusan penghantaran' : 'Delivery management'));

  await screen.findByText(/Legacy internal notification/);
  expect(screen.getAllByText(new RegExp(tr('In app only')))).toHaveLength(2);
  expect(screen.getByRole('heading', {name: new RegExp(tr('Delivery awaiting confirmation'))})).toBeInTheDocument();
  const uncertain = screen.getAllByRole('heading', {name: new RegExp(tr('Delivery unknown'))});
  expect(uncertain).toHaveLength(2);
  expect(screen.queryByRole('heading', {name:new RegExp(tr('Delivered'))})).toBeNull();
  for (const heading of uncertain) expect(within(heading.closest('article')).queryByRole('button')).not.toBeInTheDocument();
  const retries = screen.getAllByRole('button', {name: tr('Retry failed Demo message')});
  expect(retries).toHaveLength(1);
  expect(retries[0].closest('article')).toHaveTextContent('Synthetic notification 7');
  expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
});
it.each(['preview','finalized','legacy'])('leader attribution: renders Owner %s closeout without recomputing history',async state=>{
  const stats=attributionStats();
  const closeout={version:4,state:state==='legacy'?'finalized':state,as_of_utc:'2026-11-03T10:01:00Z',
    totals:{applications:6,bookings:2,arrivals:1,no_show:1},attribution:stats.attribution,
    pending_attendance_count:0,active_offer_count:0,blockers:[],...(state==='legacy'?{}:{leader_breakdown:eventBreakdown()})};
  const original=JSON.stringify(closeout);
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async path=>response(path.endsWith('/closeout')?closeout:attributionCurrentEvent()));
  render(<JourneyWorkspace runtime={attributionRuntime()} auth={{user:attributionActor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByRole('heading',{name:'Synthetic attribution event'});
  await user.click(screen.getByText('Attendance and closeout'));

  const region=await screen.findByRole('region',{name:'Recorded Leader attribution'});
  if(state==='legacy'){
    expect(within(region).getByText(unavailable)).toBeInTheDocument();
    expect(within(region).queryByRole('table')).not.toBeInTheDocument();
  }else expect(within(region).getByRole('row',{name:'Synthetic Leader A 3'})).toBeInTheDocument();
  expect(screen.getByText(`As of: 2026-11-03T10:01:00Z · ${closeout.state}`)).toBeInTheDocument();
  const totals=region.parentElement.querySelector('.journey-metrics');
  expect(totals).toHaveTextContent('6applications2bookings1arrivals1no-shows');
  expect(JSON.stringify(closeout)).toBe(original);
  expect(fetch.mock.calls.map(([path])=>path)).toEqual([
    `/api/v2/operations/events/${attributionEvent}`,`/api/v2/operations/events/${attributionEvent}/closeout`,
  ]);
  expect(fetch.mock.calls.every(([,options])=>options.method==='GET')).toBe(true);
});

it.each(['actor','revision','event'])('leader attribution: clears loaded rows and rejects delayed stats after %s change',async change=>{
  const {fetch,view,runtime,user}=await readAttribution(attributionStats());
  expect(screen.getByText('Synthetic Leader A')).toBeInTheDocument();
  let resolve;const later=new Promise(r=>resolve=r);const json=vi.fn(async()=>attributionStats());
  fetch.mockReturnValueOnce(later);
  await user.click(screen.getByRole('button',{name:"Refresh statistics"}));
  const actor=change==='actor'?selfActor:attributionActor;
  view.rerender(<JourneyWorkspace runtime={change==='actor'?attributionRuntime(actor):runtime}
    auth={{user:actor,revision:change==='event'?1:2}}
    initialEvent={change==='event'?'123456789012345678902':attributionEvent} navigate={()=>{}}/>);
  expect(screen.queryByText('Synthetic Leader A')).not.toBeInTheDocument();
  resolve({ok:true,status:200,json});
  await waitFor(()=>expect(json).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('Synthetic Leader A')).not.toBeInTheDocument();
  expect(screen.queryByRole('region',{name:'Recorded Leader attribution',hidden:true})).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  ['en','Recorded Leader attribution — this event','Recorded Leader attribution is unavailable for this summary.','No applications are recorded for this event.','Your recorded attribution','No applications are attributed to you in this summary.','Leader name unavailable'],
  ['ms','Atribusi ketua yang direkodkan — acara ini','Atribusi ketua yang direkodkan tidak tersedia untuk ringkasan ini.','Tiada permohonan direkodkan untuk acara ini.','Atribusi anda yang direkodkan','Tiada permohonan diatribusi kepada anda dalam ringkasan ini.','Nama ketua tidak tersedia'],
])('leader attribution: renders scoped, unavailable and zero copy in %s',async(language,caption,missing,empty,listName,zero,fallback)=>{
  await changeLanguage(language);
  const {fetch,view,user}=await readAttribution(attributionStats());
  expect(screen.getByRole('table',{name:caption})).toBeInTheDocument();
  expect(screen.getByText(fallback)).toBeInTheDocument();
  const legacy=attributionStats();delete legacy.leader_breakdown;fetch.mockResolvedValue(response(legacy));
  await user.click(screen.getByRole('button',{name:tr('Read current statistics')}));
  expect(await screen.findByText(missing)).toBeInTheDocument();
  const noApplications=attributionStats({scope:'event',basis:'all_applications',leaders:[],unattributed_applications:0});noApplications.counts.applications=0;
  fetch.mockResolvedValue(response(noApplications));
  await user.click(screen.getByRole('button',{name:tr('Read current statistics')}));
  expect(await screen.findByText(empty)).toBeInTheDocument();
  view.unmount();
  await readAttribution(attributionStats(selfBreakdown(0,null)),selfActor);
  expect(screen.getByRole('list',{name:listName})).toHaveTextContent('0');
  expect(screen.getByText(zero)).toBeInTheDocument();
  expect(screen.getByRole('list',{name:listName})).toHaveTextContent(fallback);
},20000);


it('keeps the registration disclosure uniquely named and the quick action distinct', async () => {
  const actor = {id:'synthetic-label-owner',role:'organizer'};
  render(<JourneyWorkspace runtime={{withVerifiedAccount:fn=>fn('synthetic-token',actor)}} auth={{user:actor,revision:1}} navigate={()=>{}} />);
  const summary = screen.getByText(tr('Booking details'),{exact:true});
  expect(summary.tagName).toBe('SUMMARY');
  const shortcut = screen.getByRole('button',{name:tr('Review applications')});
  await userEvent.setup().click(shortcut);
  expect(summary.closest('details')).toHaveAttribute('open');
  expect(summary).toHaveFocus();
});


function booking(ref, first_name) {
  return {registration:{id:ref,first_name,last_name:'Guest',supporting_documents:[]},
    booking_state:'confirmed',review:{state:'eligible'},version:3,allowed_actions:['cancel']};
}

it.each(['success','failed verification','delayed previous read','mismatched read'])('R1 isolates successive guest lookups under %s', async scenario => {
  const [a,b]=[applicationReference,'01K00000000000000000000002'];
  let resolveA;
  let firstA=true;
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (path,request) => {
    if(path.endsWith('/guest-access/challenges')) {
      const ref=JSON.parse(request.body).registration_id;
      return response({challenge_id:ref,demo_access_token:'synthetic-challenge'});
    }
    if(path.endsWith('/verify')) {
      const ref=path.split('/').at(-2);
      if(ref===b && scenario==='failed verification')
        return {ok:false,status:403,json:async()=>({detail:{message:'Verification refused'}})};
      return response({registration_id:ref,grant_token:'scoped-'+ref});
    }
    if(path.endsWith('/registrations/'+a)) {
      expect(request.headers['X-Guest-Grant']).toBe('scoped-'+a);
      if(!firstA && scenario==='delayed previous read')
        return new Promise(resolve=>{resolveA=resolve;});
      firstA=false;
      return response(booking(a,'First'));
    }
    if(path.endsWith('/registrations/'+b)) {
      expect(request.headers['X-Guest-Grant']).toBe('scoped-'+b);
      return response(scenario==='mismatched read'?booking(a,'First'):booking(b,'Second'));
    }
    throw new Error('Unexpected request: '+path);
  });
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialGuestLookup navigate={vi.fn()} />);
  const user=userEvent.setup();
  const begin=async ref=>{
    await user.clear(screen.getByLabelText('Registration reference'));
    await user.type(screen.getByLabelText('Registration reference'),ref);
    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'),'0000000001');
    await user.click(screen.getByRole('button',{name:'Get lookup code'}));
    await screen.findByRole('form',{name:'Open application'});
    expect(screen.queryByText('First Guest')).not.toBeInTheDocument();
    expect(screen.queryByRole('form',{name:'Cancel booking'})).not.toBeInTheDocument();
  };
  const verify=async()=>{
    await user.clear(screen.getByLabelText('Lookup code'));
    await user.type(screen.getByLabelText('Lookup code'),'123456');
    await user.click(screen.getByRole('button',{name:'Open application'}));
  };
  const read=()=>user.click(screen.getByRole('button',{name:'Refresh booking'}));
  await begin(a);
  await verify();
  await screen.findByText('First Guest');
  expect(screen.getByRole('form',{name:'Cancel booking'})).toBeVisible();
  if(scenario==='delayed previous read') {
    await read();
    expect(resolveA).toBeTypeOf('function');
  }
  await begin(b);
  await verify();
  expect(screen.queryByText('First Guest')).not.toBeInTheDocument();
  if(scenario==='failed verification' || scenario==='mismatched read')
    expect(screen.queryByRole('form',{name:'Cancel booking'})).not.toBeInTheDocument();
  if(scenario==='failed verification') {
    await screen.findByText('Verification refused');
    expect(screen.queryByRole('button',{name:'Refresh booking'})).not.toBeInTheDocument();
  } else {
    if(scenario==='mismatched read') await screen.findByText('The registration details could not be verified.');
    else await screen.findByText('Second Guest');
    if(resolveA) await act(async()=>resolveA(response(booking(a,'Late first'))));
    expect(screen.queryByText('First Guest')).not.toBeInTheDocument();
    expect(screen.queryByText('Late first Guest')).not.toBeInTheDocument();
    if(scenario==='mismatched read') expect(screen.queryByRole('form',{name:'Cancel booking'})).not.toBeInTheDocument();
    else expect(screen.getByRole('form',{name:'Cancel booking'})).toBeVisible();
  }
  expect(fetch.mock.calls.filter(([,req])=>req.method==='POST').map(([path])=>path.split('/').at(-1)))
    .toEqual(['challenges','verify','challenges','verify']);
});

const outreachEventId='ABCDEFGHIJKLMNOPQRSTU';
const secondOutreachEventId='BCDEFGHIJKLMNOPQRSTUV';
const referralUrl='/?view=event&event='+outreachEventId+'&ref=approved-leader';
it('leader selects only assigned events including rehearsal and can open offline drafts', async () => {
  const actor={id:'leader-test',role:'leader'};
  const rehearsal={public_id:'-AmZswKlKz_Z5Qrzir9US',title:'Rehearsal',workflow:{state:'published'},reserved_quota:2};
  vi.spyOn(globalThis,'fetch').mockImplementation(async path => {
    if (path === '/api/v2/me/leader-events') return response({events:[rehearsal]});
    throw new Error('Unexpected request');
  });
  const navigate=vi.fn();
  render(<JourneyWorkspace runtime={{withVerifiedAccount:fn=>fn('test-token',actor)}} auth={{user:actor,revision:1}} openEventWorkspace navigate={navigate}/>);
  expect(await screen.findByRole('option',{name:'Rehearsal'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Offline drafts'}));
  expect(navigate).toHaveBeenCalledWith('offline',{event:''});
});
it('leader sees an explicit empty assignment state', async () => {
  const actor={id:'leader-test',role:'leader'};
  vi.spyOn(globalThis,'fetch').mockResolvedValue(response({events:[]}));
  render(<JourneyWorkspace runtime={{withVerifiedAccount:fn=>fn('test-token',actor)}} auth={{user:actor,revision:1}} openEventWorkspace navigate={()=>{}}/>);
  expect(await screen.findByText('No events are currently assigned to you. Ask an Organizer about an assignment.')).toBeInTheDocument();
});
function outreachFixture(mode) {
  const actor={id:'outreach-leader',role:'leader'};
  const event=public_id=>({event:{...publicEvent,public_id,location:'Community hall'},workflow:{version:1,state:'published'}});
  const reports=[{id:'report-1',leader_id:actor.id,channel:'flyer',quantity:2,reported_at:'2026-11-18T01:00:00Z',notes:'Saved outreach note'}];
  let reads=0, resolveLate;
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (path,request)=>{
    const match=path.match(/\/events\/([^/]+)(.*)/);
    if(!match) throw new Error('Unexpected request');
    const [,id,suffix]=match;
    if(suffix==='') return response(event(id));
    if(suffix==='/leaders') return response({leaders:[{active:true,leader_id:actor.id,public_url:referralUrl,reserved_quota:5}]});
    if(suffix==='/stats') return response({...attributionStats(),quota:{...attributionStats().quota,offline:{...attributionStats().quota.offline,allocatable_for_viewer:2,reserved_remaining_by_leader:{[actor.id]:1}}}});
    if(suffix==='/promotion') return response({
      state:mode==='draft'?'draft':'approved',approved_text:'Meet at the hall.',paused:false,
      flyer_data:{title:'Community workshop',location:'Community hall',start_time:publicEvent.start_time,
        end_time:publicEvent.end_time,timezone:'Asia/Kuala_Lumpur'},
    });
    if(suffix==='/outreach' && request.method==='POST') {
      const body=JSON.parse(request.body);
      return response({...body,contract_version:body.contract_version,kind:'outreach',outcome:'applied',
        resource_id:reports[0].id,effects:{report_id:reports[0].id}});
    }
    if(suffix==='/outreach') {
      if(id===secondOutreachEventId) return response({reports:[{...reports[0],notes:'Next event only'}]});
      reads++;
      if(reads===1) return response({reports:[]});
      if(reads===2 && mode==='failure') return {ok:false,status:503,json:async()=>({})};
      if(reads===2 && mode==='late') return new Promise(resolve=>{resolveLate=resolve;});
      return response({reports});
    }
    throw new Error('Unexpected suffix: '+suffix);
  });
  const runtime={withVerifiedAccount:fn=>fn('synthetic-account',actor)};
  const props={runtime,auth:{user:actor,revision:1},initialEvent:outreachEventId,openEventWorkspace:true,navigate:vi.fn()};
  return {fetch,props,resolveRead:()=>resolveLate?.(response({reports}))};
}

it('R4 includes the exact approved referral in the actual flyer print text', async()=>{
  const {props}=outreachFixture('print');
  const view=render(<JourneyWorkspace {...props}/>);
  const link=await screen.findByRole('link',{name:'Public event link'});
  expect(screen.getByText('Reserved places: 5')).toBeVisible();
  expect(screen.getByText(/Reserved places left: 1/)).toBeVisible();
  expect(new URL(link.href).searchParams.get('event')).toBe(outreachEventId);
  expect(new URL(link.href).searchParams.get('ref')).toBe('approved-leader');
  expect(view.container.querySelector('.flyer-print-url')).toHaveTextContent(link.href);
  expect(screen.getByRole('button',{name:'Print flyer'})).toBeInTheDocument();
});

it('R4 keeps the print address out of unapproved material', async()=>{
  const {props}=outreachFixture('draft');
  const view=render(<JourneyWorkspace {...props}/>);
  await screen.findByText('No outreach reports yet.');
  expect(view.container.querySelector('.flyer-print-url')).toBeNull();
  expect(screen.queryByRole('button',{name:'Print flyer'})).not.toBeInTheDocument();
});

it.each(['success','failure','late'])('R5 refreshes the scoped list after a confirmed save with %s', async mode=>{
  const {fetch,props,resolveRead}=outreachFixture(mode);
  const view=render(<JourneyWorkspace {...props}/>);
  await screen.findByText('No outreach reports yet.');
  const form=screen.getByRole('form',{name:'Report outreach'});
  fireEvent.change(within(form).getByLabelText('Date and time'),{target:{value:'2026-11-18T01:00'}});
  fireEvent.change(within(form).getByLabelText('Quantity'),{target:{value:'2'}});
  fireEvent.change(within(form).getByLabelText('Notes'),{target:{value:'Saved outreach note'}});
  fireEvent.submit(form);
  await screen.findByText('Outreach report saved.');
  if(mode==='failure') {
    await screen.findByText('Couldn’t load outreach reports. Select View outreach reports to try again.');
    expect(screen.getByText('Outreach report saved.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button',{name:'View outreach reports'}));
  }
  if(mode==='late') {
    await waitFor(()=>expect(fetch.mock.calls.filter(([p,r])=>p.endsWith('/outreach') && r.method==='GET')).toHaveLength(2));
    view.rerender(<JourneyWorkspace {...props} initialEvent={secondOutreachEventId}/>);
    await screen.findByText('Next event only');
    await act(async()=>resolveRead());
    expect(screen.queryByText('Saved outreach note')).not.toBeInTheDocument();
    expect(screen.queryByText('Outreach report saved.')).not.toBeInTheDocument();
  } else {
    await screen.findByText('Saved outreach note');
    expect(screen.queryByText('No outreach reports yet.')).not.toBeInTheDocument();
  }
  const methods=fetch.mock.calls.filter(([p])=>p.endsWith('/events/'+outreachEventId+'/outreach')).map(([,r])=>r.method);
  expect(methods).toEqual(mode==='failure'?['GET','POST','GET','GET']:['GET','POST','GET']);
});


async function readGuest(user, ref, name) {
  fireEvent.change(screen.getByLabelText('Registration reference'),{target:{value:ref}});
  fireEvent.change(screen.getByLabelText('Phone'),{target:{value:'0000000001'}});
  await user.click(screen.getByRole('button',{name:'Get lookup code'}));
  await screen.findByRole('form',{name:'Open application'});
  fireEvent.change(screen.getByLabelText('Lookup code'),{target:{value:'123456'}});
  await user.click(screen.getByRole('button',{name:'Open application'}));
  await screen.findByText(name+' Guest');
}

it('allows a guest booking mutation after OTP request and verification succeed in the regular workspace', async () => {
  await changeLanguage('en');
  const ref = applicationReference;
  let cancelled = false;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, request) => {
    if (path.endsWith('/guest-access/challenges'))
      return response({challenge_id:'synthetic-challenge', demo_access_token:'synthetic-token'});
    if (path.endsWith('/guest-access/challenges/synthetic-challenge/verify'))
      return response({registration_id:ref, grant_token:'synthetic-grant'});
    if (path.endsWith('/registrations/' + ref)) return response(cancelled
      ? {...booking(ref, 'First'), booking_state:'cancelled', allowed_actions:[]}
      : booking(ref, 'First'));
    if (path.endsWith('/registrations/' + ref + '/cancel')) {
      expect(request.headers['X-Guest-Grant']).toBe('synthetic-grant');
      const body = JSON.parse(request.body);
      expect(body.data.reason).toBe('Schedule changed');
      cancelled = true;
      return response({contract_version:body.contract_version, operation_id:body.operation_id,
        outcome:'applied', kind:'booking_cancel', resource_id:ref, effects:{registration_id:ref, status:'cancelled'}});
    }
    throw new Error('Unexpected request: ' + path);
  });
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialEvent={publicEvent.public_id}
    initialPublicEvent={publicEvent} navigate={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByText('Guest lookup', {selector:'summary'}));
  const requestForm = screen.getByRole('form', {name:'Get lookup code'});
  await user.type(within(requestForm).getByLabelText('Registration reference'), ref);
  await user.type(within(requestForm).getByLabelText('Phone'), '0000000001');
  await user.click(within(requestForm).getByRole('button', {name:'Get lookup code'}));
  const verifyForm = await screen.findByRole('form', {name:'Open application'});
  await user.type(within(verifyForm).getByLabelText('Lookup code'), '123456');
  await user.click(within(verifyForm).getByRole('button', {name:'Open application'}));
  await screen.findByText('First Guest');
  const cancelForm = screen.getByRole('form', {name:'Cancel booking'});
  await user.type(within(cancelForm).getByLabelText('Cancellation reason'), 'Schedule changed');
  await user.click(within(cancelForm).getByRole('button', {name:'Cancel booking'}));
  await waitFor(() => expect(fetch.mock.calls.some(([path, request]) =>
    path.endsWith('/registrations/' + ref + '/cancel') && request.method === 'POST')).toBe(true));
  expect(await screen.findByText(/Changes saved\./)).toBeInTheDocument();
  expect(screen.getByRole('region',{name:'Booking updates'}).querySelector('[aria-current="step"] .status')).toHaveTextContent('Cancelled');
  expect(screen.queryByText('Save or discard the unsaved form before another action.')).not.toBeInTheDocument();
});

it.each(['accept','decline'])('S1 recovers a consumed guest %s using the original operation receipt', async decision => {
  const a=applicationReference;
  const b='01K00000000000000000000002';
  const offer='test-held-offer';
  const journal=()=>JSON.parse(localStorage.getItem('rose.demo.synthetic.operations.guest')||'[]');
  let intent, granted, consumed=false;
  const calls=[];
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (path,request) => {
    if(path.endsWith('/guest-access/challenges'))
      return response({challenge_id:JSON.parse(request.body).registration_id,demo_access_token:'test-challenge'});
    if(path.endsWith('/verify')) {
      granted=path.split('/').at(-2);
      return response({registration_id:granted,grant_token:'test-grant-'+granted});
    }
    expect(request.headers['X-Guest-Grant']).toBe('test-grant-'+granted);
    if(path.endsWith('/registrations/'+granted)) {
      const data=booking(granted,granted===a?'First':'Second');
      if(granted===a&&!consumed)
        return response({...data, registration:{...data.registration, status:'waiting'}, booking_state:'offered',
          offer:{id:offer,state:'offered',version:3, registration_id:a, expires_at:'2099-01-01T00:00:00Z'},
          allowed_actions:['cancel','accept_offer','decline_offer']});
      if(granted===a&&decision==='decline') data.booking_state='cancelled';
      return response(data);
    }
    if(path.endsWith('/offers/'+offer+'/'+decision)) {
      intent=JSON.parse(request.body);
      calls.push(['POST',intent.operation_id]);
      consumed=true;
      return {ok:true,status:200,json:async()=>{throw new Error('unreadable acknowledgement');}};
    }
    if(path.endsWith('/receipts/'+intent?.operation_id)) {
      expect(granted).toBe(a);
      calls.push(['GET',intent.operation_id]);
      return response({contract_version:intent.contract_version,operation_id:intent.operation_id,outcome:'applied',
        kind:'offer_'+decision,resource_id:offer,effects:{registration_id:a,status:decision==='accept'?'approved':'cancelled'}});
    }
    throw new Error('Unexpected request '+path);
  });
  const view=render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialGuestLookup navigate={vi.fn()} />);
  const user=userEvent.setup();
  await readGuest(user, a,'First');
  await user.click(screen.getByRole('button',{name:decision==='accept'?'Accept place':'Decline place'}));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
  const saved=journal()[0];
  expect(saved.body).toEqual(intent);
  await user.click(screen.getByRole('button',{name:'Refresh booking'}));
  await waitFor(() => expect(screen.getByRole('region',{name:'Booking updates'}).querySelector('[aria-current="step"] .status'))
    .toHaveTextContent(decision === 'accept' ? 'Confirmed' : 'Cancelled'));
  expect(screen.queryByRole('button',{name:'Retry exact saved action'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Check latest result'})).toBeVisible();
  expect(saved.guest_registration_id).toBe(a);
  if(decision==='accept') {
    await readGuest(user, b,'Second');
    expect(view.container).not.toHaveTextContent(intent.operation_id);
    expect(screen.queryByRole('button',{name:'Check latest result'})).not.toBeInTheDocument();
    await readGuest(user, a,'First');
  }
  await user.click(screen.getByRole('button',{name:'Check latest result'}));
  await screen.findByText('Original receipt recovered. Read the current resource.');
  expect(calls).toEqual([['POST',intent.operation_id],['GET',intent.operation_id]]);
  expect(journal()).toHaveLength(0);
  expect(fetch.mock.calls.filter(([p,r])=>p.includes('/offers/')&&r.method==='POST')).toHaveLength(1);
});

it('S1 hides legacy offer identifiers and ignores a late receipt after a grant change', async () => {
  const a = applicationReference;
  const b = '01K00000000000000000000002';
  const row = {
    path: '/offers/legacy-held-a/accept', missing_receipts: 2,
    body: {contract_version: 'rose.demo-journey.v1', operation_id: 'legacy-operation-a', data: {}, expected_version: 3},
  };
  const journalKey = 'rose.demo.synthetic.operations.guest';
  localStorage.setItem(journalKey, JSON.stringify([row]));
  let deliverReceipt;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((path, request) => {
    if (path.endsWith('/challenges')) return Promise.resolve(response({
      challenge_id: JSON.parse(request.body).registration_id, demo_access_token: 'controlled-challenge',
    }));
    if (path.endsWith('/verify')) {
      const ref = path.split('/').at(-2);
      return Promise.resolve(response({registration_id: ref, grant_token: 'controlled-grant-' + ref}));
    }
    if (path.endsWith('/registrations/' + a)) return Promise.resolve(response(booking(a, 'First')));
    if (path.endsWith('/registrations/' + b)) return Promise.resolve(response(booking(b, 'Second')));
    if (path.endsWith('/receipts/' + row.body.operation_id) && request.method === 'GET') {
      expect(request.headers['X-Guest-Grant']).toBe('controlled-grant-' + a);
      return new Promise(resolve => { deliverReceipt = () => resolve(response({
        contract_version: row.body.contract_version, operation_id: row.body.operation_id, outcome: 'applied',
        kind: 'offer_accept', resource_id: 'legacy-held-a', effects: {registration_id: a, status: 'approved'},
      })); });
    }
    throw new Error('Unexpected request ' + path);
  });
  const props = {runtime: {}, auth: {user: null, revision: 1}, initialGuestLookup: true, navigate: vi.fn()};
  const view = render(<JourneyWorkspace {...props} />);
  const user = userEvent.setup();
  await readGuest(user, a, 'First');
  expect(view.container).not.toHaveTextContent('legacy-held-a');
  expect(view.container).not.toHaveTextContent('legacy-operation-a');
  expect(screen.queryByRole('button', {name: 'Retry exact saved action'})).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', {name: 'Check saved offer receipts'}));
  await waitFor(() => expect(deliverReceipt).toBeTypeOf('function'));

  view.rerender(<JourneyWorkspace {...props} auth={{user: null, revision: 2}} />);
  await readGuest(user, b, 'Second');
  await act(async () => deliverReceipt());
  expect(screen.getByText('Second Guest')).toBeVisible();
  expect(screen.queryByText('First Guest')).not.toBeInTheDocument();
  expect(screen.queryByText('Original receipt recovered. Read the current resource.')).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(journalKey))).toEqual([]);
  expect(fetch.mock.calls.filter(([path]) => /\/(offers|receipts)\//.test(path))
    .map(([path, request]) => [path, request.method]))
    .toEqual([['/api/v2/operations/receipts/' + row.body.operation_id, 'GET']]);
});

it('lets the organizer reach an owned event beyond the first page', async () => {
  const actor = {id:'synthetic-page-owner', role:'organizer'};
  const getOrganizerEvents = vi.fn(async (_token, options) => ({
    data: options.page === 1 ? Array.from({length:24}, (_,i)=>({public_id:`page-one-${i}`, title:`Event ${i+1}`, workflow:{state:'published'}})) :
      [{public_id:'page-two-event', title:'Event 25', workflow:{state:'published'}}], total_pages:2,
  }));
  const runtime = {withVerifiedAccount: fn => fn('synthetic',actor), api:{getOrganizerEvents}};
  const navigate = vi.fn();
  render(<JourneyWorkspace runtime={runtime} auth={{user:actor,revision:1}} navigate={navigate} openEventWorkspace/>);
  fireEvent.click(screen.getByRole('button',{name:'Choose an event'}));
  await screen.findByRole('option',{name:'Event 24'});
  fireEvent.click(screen.getByRole('button',{name:'Next page'}));
  await screen.findByRole('option',{name:'Event 25'});
  fireEvent.change(screen.getByLabelText('Event'),{target:{value:'page-two-event'}});
  expect(navigate).toHaveBeenCalledWith('operations',{event:'page-two-event'});
  expect(getOrganizerEvents).toHaveBeenLastCalledWith('synthetic',{page:2,pageSize:24},actor);
});


it('warns before guest form loss and carries the referral to login', async () => {
  const navigate = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response({event_public_id:'123456789012345678901',active:true,attribution_kind:'leader_referral',leader_display_name:'Synthetic Leader'}));
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialEvent="123456789012345678901" initialPublicEvent={publicEvent} initialRef="opaque-ref" navigate={navigate}/>);
  await screen.findByText(/Referred by.*Synthetic Leader/);
  expect(screen.getByText('Use sample details only. No medical appointment will be made.', {selector:'p.small.muted'})).toBeInTheDocument();
  expect(screen.queryByText('Educational project. Fictional events; sample details only. No medical appointments.')).not.toBeInTheDocument();
  expect(screen.queryByText('Awaiting review. No place is reserved.')).not.toBeInTheDocument();
  expect(screen.getByText('Guest')).toBeVisible();
  fireEvent.change(screen.getByLabelText('First name'), {target:{value:'Synthetic'}});
  const button = screen.getByRole('button',{name:'Log in',exact:true});
  await userEvent.click(button);
  expect(navigate).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Unsaved details/));
  await userEvent.click(button);
  expect(navigate).toHaveBeenCalledWith('login',{event:'123456789012345678901',ref:'opaque-ref'});
});

it('shows pending applications for this event and selects one for review', async () => {
  const owner={id:'pending-review-owner',role:'organizer'};
  const eventId=attributionEvent;
  const runtime={withVerifiedAccount:fn=>fn('test-token',owner),api:{getOrganizerRegistrations:vi.fn().mockResolvedValue([
    {id:applicationReference,event_public_id:eventId,first_name:'Synthetic',last_name:'Applicant',status:'pending'},
    {id:'01K00000000000000000000002',event_public_id:'different-event',first_name:'Other',last_name:'Event',status:'pending'},
  ])}};
  vi.spyOn(globalThis,'fetch').mockImplementation(async path=>response(path.endsWith('/stats')?attributionStats():attributionCurrentEvent()));
  render(<JourneyWorkspace runtime={runtime} auth={{user:owner,revision:1}} initialEvent={eventId} openEventWorkspace navigate={()=>{}}/>);
  const queue=await screen.findByRole('region',{name:'Pending review'});
  expect(within(queue).getByText('Synthetic Applicant')).toBeInTheDocument();
  expect(within(queue).queryByText('Other Event')).not.toBeInTheDocument();
  fireEvent.click(within(queue).getByRole('button',{name:'Review application for Synthetic Applicant'}));
  expect(screen.getByText('Booking details').closest('details')).toHaveAttribute('open');
  expect(screen.getByLabelText('Participant')).toHaveValue(applicationReference);
});


it('R06 resolves assignment names before a targeted revoke and removes its referral link', async () => {
  let active = true;
  const leader = {id:'internal-leader-secret', username:'Amin Leader', role:'leader', enabled:true};
  const fetch = vi.spyOn(globalThis,'fetch').mockImplementation(async (path, request) => {
    if (path.includes('/accounts?')) return response({accounts:[leader]});
    if (path.endsWith('/leaders/internal-leader-secret') && request.method === 'POST') {
      const body=JSON.parse(request.body); active=false;
      return response({...body,outcome:'applied',kind:'leader',resource_id:leader.id,effects:{active:false}});
    }
    if (path.endsWith('/leaders')) return response({leaders:[{leader_id:leader.id,active,reserved_quota:2,version:1,public_url:'?view=event&ref=synthetic'}]});
    if (path.endsWith('/stats')) return response(attributionStats());
    return response(attributionCurrentEvent());
  });
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
  const view=render(<JourneyWorkspace runtime={attributionRuntime()} auth={{user:attributionActor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByRole('heading',{name:'Synthetic attribution event'});
  await user.click(screen.getByText('Leader assignments and referral'));

  await screen.findByRole('option',{name:'Amin Leader'});
  expect(screen.getByRole('link',{name:'Public referral link'})).toBeVisible();
  expect(view.container).not.toHaveTextContent(leader.id);
  await user.click(screen.getByRole('button',{name:'Revoke assignment'}));
  await waitFor(()=>expect(screen.queryByRole('link',{name:'Public referral link'})).toBeNull());
  expect(confirm).toHaveBeenCalledWith('Revoke assignment for Amin Leader?');
  expect(fetch.mock.calls.filter(([path,req])=>path.endsWith('/leaders/internal-leader-secret') && req.method==='POST')).toHaveLength(1);
  expect(view.container).not.toHaveTextContent(leader.id);
});

it('R11 names the responsible leader in outreach after reading accounts', async () => {
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async path => {
    if(path.includes('/accounts?')) return response({accounts:[{id:'private-leader',username:'Nora Leader',role:'leader',enabled:true}]});
    if(path.endsWith('/outreach')) return response({reports:[{id:'r1',leader_id:'private-leader',channel:'flyer',quantity:3,reported_at:'2026-11-18T01:00:00Z',notes:'Community visit'}]});
    return response(attributionCurrentEvent());
  });
  const view=render(<JourneyWorkspace runtime={attributionRuntime()} auth={{user:attributionActor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByRole('heading',{name:'Synthetic attribution event'});
  await user.click(screen.getByText('Promotion and outreach'));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Refresh promotion'})).toBeEnabled());
  expect(fetch.mock.calls.some(([path])=>path.endsWith('/outreach'))).toBe(false);
  await user.click(screen.getByText('Outreach reports'));
  await screen.findByText('Leader: Nora Leader');
  expect(view.container).not.toHaveTextContent('private-leader');
  expect(fetch.mock.calls.some(([path])=>path.includes('/accounts?scope=assignable_leaders'))).toBe(true);
});

it('normalizes the initial event overview without hiding organizer-authored content', async () => {
  const event={...publicEvent,overview:'Join the workshop. Fictional event. AI-generated images.'};
  const view=render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialEvent={event.public_id} initialPublicEvent={event} navigate={()=>{}}/>);
  await userEvent.click(screen.getByLabelText(/Registration details/));
  expect(screen.getByText('Join the workshop.')).toBeVisible();
  expect(view.container).not.toHaveTextContent('AI-generated images');
});

it('R09 completed events show the current state and disable invalid changes', async () => {
  vi.spyOn(globalThis,'fetch').mockResolvedValue(response(attributionCurrentEvent()));
  render(<JourneyWorkspace runtime={attributionRuntime()} auth={{user:attributionActor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByText('Event status: Completed');
  await user.click(screen.getByText('Workflow and event changes'));
  expect(within(screen.getByRole('form',{name:'Edit event'})).getByRole('button',{name:'Edit event'})).toBeDisabled();
  expect(within(screen.getByRole('form',{name:'Postpone event'})).getByRole('button',{name:'Postpone event'})).toBeDisabled();
  expect(within(screen.getByRole('form',{name:'Cancel event'})).getByRole('button',{name:'Cancel event'})).toBeDisabled();
});


it.each(['success','failure'])('R10 approval refreshes delivery records or clears stale records on %s', async outcome => {
  let approved=false, outboxReads=0;
  const reg={id:'registration-synthetic',event_public_id:attributionEvent,first_name:'Sara',last_name:'Example',status:'pending',supporting_documents:[]};
  const runtime={...attributionRuntime(),api:{getOrganizerRegistrations:vi.fn(async()=>[reg])}};
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (path,request) => {
    if(path.includes('/outbox?')) {
      outboxReads++;
      if(outboxReads>1 && outcome==='failure') return {ok:false,status:503,json:async()=>({})};
      return response({messages:[{id:'m',kind:'reminder',delivery_status:'dry_run',message:approved?'Latest notice':'Old notice'}]});
    }
    if(path.endsWith('/review') && request.method==='POST') {
      const body=JSON.parse(request.body);approved=true;
      return response({...body,outcome:'applied',kind:'review',resource_id:reg.id,effects:{status:'approved'}});
    }
    if(path.endsWith('/registrations/'+reg.id)) return response({registration:{...reg,status:approved?'approved':'pending'},version:3,review:{state:approved?'approved':'awaiting_review',reason:''},booking_state:approved?'confirmed':'pending',allowed_actions:approved?[]:['approve']});
    if(path.endsWith('/stats')) return response(attributionStats());
    return response(attributionCurrentEvent());
  });
  render(<JourneyWorkspace runtime={runtime} auth={{user:attributionActor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByRole('heading',{name:'Synthetic attribution event'});
  await user.click(screen.getByText('Offers and reminders'));
  await user.click(screen.getByText('Delivery management'));

  await screen.findByText(/Old notice/);
  await user.click(screen.getByText('Booking details'));
  await user.click(screen.getByRole('button',{name:'Choose a registration'}));
  await user.selectOptions(screen.getByLabelText('Participant'),reg.id);
  const form=await screen.findByRole('form',{name:'Review application'});
  await user.selectOptions(within(form).getByLabelText('Decision'),'approve');
  await user.click(within(form).getByRole('button',{name:'Review application'}));
  if(outcome==='success') await screen.findByText(/Latest notice/);
  else await screen.findByText("Saved. Latest details unavailable. Refresh to check.");
  expect(screen.queryByText(/Old notice/)).toBeNull();
  expect(outboxReads).toBe(2);
  expect(fetch.mock.calls.filter(([path,req])=>path.endsWith('/review') && req.method==='POST')).toHaveLength(1);
});


it('R09 finalizing refreshes the event header and disables terminal actions', async () => {
  let finalized=false;
  const actor={id:'settlement-owner-synthetic',role:'organizer'};
  const runtime={...attributionRuntime(actor),offline:{drafts:vi.fn(async()=>[])}};
  const closeout=()=>({version:4,state:finalized?'finalized':'preview',as_of_utc:'2026-11-03T10:01:00Z',totals:{applications:0},attribution:{direct:0,leader_referral:0,unknown:0},pending_attendance_count:0,active_offer_count:0,blockers:[]});
  vi.spyOn(globalThis,'fetch').mockImplementation(async (path,request)=>{
    if(path.endsWith('/closeout') && request.method==='POST') {
      const body=JSON.parse(request.body);finalized=true;
      return response({...body,outcome:'applied',kind:'closeout',resource_id:attributionEvent,effects:{state:'completed'}});
    }
    if(path.endsWith('/closeout')) return response(closeout());
    return response({...attributionCurrentEvent(),workflow:{...attributionCurrentEvent().workflow,state:finalized?'completed':'Published'}});
  });
  render(<JourneyWorkspace runtime={runtime} auth={{user:actor,revision:1}} initialEvent={attributionEvent} navigate={()=>{}}/>);
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Open event'}));
  await screen.findByText('Event status: Published');
  await user.click(screen.getByText('Attendance and closeout'));

  const form=screen.getByRole('form',{name:'Finalize completed event'});
  await waitFor(()=>expect(within(form).getByRole('button',{name:'Finalize completed event'})).toBeEnabled());
  await user.selectOptions(within(form).getByLabelText('Local attendance reconciliation'),'all local actions reconciled');
  await user.click(within(form).getByRole('button',{name:'Finalize completed event'}));
  await screen.findByText('Event status: Completed');
  expect(within(form).getByRole('button',{name:'Finalize completed event'})).toBeDisabled();
  await user.click(screen.getByText('Workflow and event changes'));
  expect(within(screen.getByRole('form',{name:'Edit event'})).getByRole('button',{name:'Edit event'})).toBeDisabled();
});

it('lets a verified guest save automatic confirmation for an offline waiting application', async () => {
  const ref = applicationReference;
  let preference = {version:1, editable:true, auto_confirm:false, allow_auto_confirm:true};
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, request) => {
    if (path.endsWith('/guest-access/challenges'))
      return response({challenge_id:'preference-challenge', demo_access_token:'synthetic-challenge-token'});
    if (path.endsWith('/guest-access/challenges/preference-challenge/verify'))
      return response({registration_id:ref, grant_token:'scoped-preference-grant'});
    if (path === '/api/v2/waitlist/registrations/' + ref) {
      expect(request.headers['X-Guest-Grant']).toBe('scoped-preference-grant');
      expect(request.headers.Authorization).toBeUndefined();
      if (request.method === 'PUT') {
        expect(JSON.parse(request.body)).toEqual({expected_version:1, auto_confirm:true});
        preference = {...preference, version:2, auto_confirm:true};
      }
      return response(preference);
    }
    if (path.endsWith('/registrations/' + ref))
      return response({...booking(ref, 'First'), booking_state:'waitlisted',
        registration:{...booking(ref, 'First').registration, status:'waiting', channel:'offline'}});
    throw new Error('Unexpected request: ' + path);
  });
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialEvent={publicEvent.public_id}
    initialPublicEvent={publicEvent} initialGuestLookup navigate={vi.fn()}/>);
  expect(screen.queryByRole('switch', {name:'Confirm my place automatically when allowed'})).toBeNull();
  const user = userEvent.setup();
  await readGuest(user, ref, 'First');
  await user.click(await screen.findByRole('switch', {name:'Confirm my place automatically when allowed'}));
  await screen.findByText('Saved');
  expect(fetch.mock.calls.filter(([path, request]) =>
    path.startsWith('/api/v2/waitlist/') && request.method === 'PUT')).toHaveLength(1);
  expect(screen.getByRole('switch', {name:'Confirm my place automatically when allowed'})).toBeChecked();
});

it.each([
  ['en', 1, 'published', 'Apply for waiting list', true],
  ['ms', 1, 'published', 'Mohon senarai menunggu', true],
  ['en', 0, 'published', 'Submit application', true],
  ['en', 1, 'postponed', 'Postponed', false],
])('uses online places and the registration window for managed guests (%s, holds %d, %s)', async (language, holds, state, label, enabled) => {
  await changeLanguage(language);
  const event = {
    ...publicEvent, status: 'active', workflow: {state},
    start_time: '2099-07-20T01:00:00Z', end_time: '2099-07-20T02:00:00Z',
    quota: {
      online: {approved: 9, capacity: 10, offer_holds: holds, available: 1 - holds},
      offline: {approved: 0, capacity: 10, offer_holds: 0, available: 10},
      total: {approved: 9, capacity: 20, offer_holds: holds, available: 11 - holds}, waitingCount: 2,
    },
  };
  try {
    render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}}
      initialEvent={event.public_id} initialPublicEvent={event} navigate={vi.fn()}/>);
    const action = screen.getByRole('button', {name: label});
    const title = !enabled || holds ? label : tr('Apply for this event');
    expect(screen.getByRole('heading', {name: title, level: 1})).toBeVisible();
    if (enabled) expect(action).toBeEnabled();
    else expect(action).toBeDisabled();
    const badge = screen.queryByText(tr('Waiting list open'));
    if (holds && enabled) expect(badge).toBeVisible();
    else expect(badge).toBeNull();
  } finally { await changeLanguage('en'); }
});

it('explains guest access and hides the local code without sending another request', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, request) => {
    if (path.endsWith('/guest-access/challenges')) return response({challenge_id:'local-challenge',demo_access_token:'synthetic'});
    expect(path).toMatch(/local-challenge\/demo-message$/);
    expect(request.headers['X-Demo-Challenge']).toBe('synthetic');
    return response({code:'123456'});
  });
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialGuestLookup navigate={vi.fn()}/>);
  expect(screen.getByText(/No SMS is sent and phone ownership is not verified/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Registration reference'), {target: {value: applicationReference}});
  fireEvent.change(screen.getByLabelText('Phone'), {target: {value:'0000000001'}});
  fireEvent.click(screen.getByRole('button', {name:'Get lookup code'}));
  fireEvent.click(await screen.findByRole('button', {name:'View local code'}));
  expect(await screen.findByText('123456')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name:'Hide code'}));
  expect(screen.queryByText('123456')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  ['FORBIDDEN', 'Check the registration reference and phone number, then try again.'],
  ['OTP_EXPIRED', 'Your lookup code expired. Get a new code.'],
  ['OTP_USED', 'This code was already used. Get a new code.'],
  ['OTP_INVALID', 'Check the lookup code and try again.'],
  ['RATE_LIMITED', 'Too many attempts. Try again later.'],
])('offers guest recovery for %s without exposing another application', async (code, message) => {
  const denied = {ok:false, status:code === 'RATE_LIMITED' ? 429 : 403,
    json: async () => ({detail:{code, message:'Forbidden'}})};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async path =>
    code !== 'FORBIDDEN' && path.endsWith('/guest-access/challenges')
      ? response({challenge_id:'local',demo_access_token:'synthetic'}) : denied);
  render(<JourneyWorkspace runtime={{}} auth={{user:null,revision:1}} initialGuestLookup navigate={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('Registration reference'), {target:{value:applicationReference}});
  fireEvent.change(screen.getByLabelText('Phone'), {target:{value:'0000000001'}});
  fireEvent.click(screen.getByRole('button', {name:'Get lookup code'}));
  if (code !== 'FORBIDDEN') {
    fireEvent.change(await screen.findByLabelText('Lookup code'), {target:{value:'000000'}});
    fireEvent.click(screen.getByRole('button', {name:'Open application'}));
  }
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(!!screen.queryByLabelText('Lookup code')).toBe(code === 'OTP_INVALID');
  expect(screen.queryByText('Forbidden')).toBeNull();
  expect(screen.getByLabelText('Registration reference')).toHaveValue(applicationReference);
});
