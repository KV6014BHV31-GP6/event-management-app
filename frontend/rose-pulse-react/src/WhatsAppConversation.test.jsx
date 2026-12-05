import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {I18nextProvider} from 'react-i18next';
import {i18n} from './i18n/index.js';
import WhatsAppConversation from './WhatsAppConversation.jsx';
import {demoTransport} from './demo-transport.js';
const actor = {id:'person1',role:'user'};
const auth = {user:actor,revision:1,checking:false};
const runtime = {withVerifiedAccount: fn => fn('synthetic-token',actor)};
const offer = {id:'notice1',kind:'waitlist_offer',message:'Exact payload\nVenue: Test hall',event_public_id:'event1',event_title:'Sample event',registration_id:'reg1',registration_status:'waiting',delivery_status:'dry_run',external_delivery:false,message_source:'adapter_argument',cta:{kind:'review_offer',href:'/?view=operations&event=event1&registration=reg1',offer_id:'offer1',offer_version:3,expires_at:'2030-01-01T00:00:00Z'}};
const reply = data => ({ok:true,json:async()=>data});
function show() {return render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} registrationId="reg1" navigate={vi.fn()}/></I18nextProvider>);}
afterEach(async () => {cleanup();localStorage.clear();vi.restoreAllMocks();await i18n.changeLanguage('en');});
it('posts the active offer decision with its version and rereads booking messages', async () => {
  let reads = 0, body;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async (url, options) => {
    if (url.startsWith('/api/v2/notifications/')) {reads++; return reply({messages:[reads === 1 ? offer : {...offer,registration_status:'approved',cta:{kind:'view_booking',href:offer.cta.href}}]});}
    expect(url).toBe('/api/v2/waitlist/offers/offer1/accept');
    expect(options.method).toBe('POST'); body=JSON.parse(options.body); return reply({...body,outcome:'applied'});
  });
  show();
  expect((await screen.findAllByText('Exact payload', {exact:false})).length).toBe(2);
  fireEvent.click(screen.getByRole('button',{name:'Accept place'}));
  await screen.findByText('Current booking status: Confirmed');
  expect(reads).toBe(2); expect(body.contract_version).toBe('rose.demo-journey.v1'); expect(body.expected_version).toBe(3); expect(body.data).toEqual({});
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it('keeps cancelled reminders distinct and does not pretend they were delivered', async () => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,id:'r',kind:'scheduled_reminder',delivery_status:'cancelled',message:'Reminder payload',cta:null,scheduled_at:'2030-01-01T00:00:00Z'}]}));
  show();
  expect(await screen.findByText('Cancelled reminder')).toBeTruthy();
  expect(screen.getByText('Cancelled')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it('reconciles after an uncertain write without retrying the POST', async () => {
  let reads=0, writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {
    if (url.startsWith('/api/v2/notifications/')) {reads++; return reply({messages:[{...offer,cta:reads > 1 ? null : offer.cta}]});}
    writes++; throw new TypeError('lost response');
  });
  show(); await screen.findByRole('button',{name:'Decline offer'});
  fireEvent.click(screen.getByRole('button',{name:'Decline offer'}));
  await screen.findByRole('alert');
  await waitFor(()=>expect(reads).toBe(2)); expect(writes).toBe(1);
  expect(screen.queryByRole('button',{name:'Decline offer'})).toBeNull();
});

it('uses BM for controls and current status while preserving the exact backend payload', async () => {
  await i18n.changeLanguage('ms');
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[offer]}));
  show();
  expect(await screen.findByRole('button',{name:'Terima tempat'})).toBeTruthy();
  expect(screen.getByText('Status tempahan terkini: Tempat sedang dipegang')).toBeTruthy();
  expect(screen.getAllByText('Exact payload', {exact:false})).toHaveLength(2);
});

it('prioritises actionable offers, hides future reminders and retains the exact URL in disclosure', async () => {
  const linked = {...offer,message:'Hello\nSign in to your booking: http://localhost/?view=operations&event=event1&registration=reg1'};
  const older = {...offer,id:'older',kind:'confirmation',cta:null,event_title:'Older update'};
  const future = {...offer,id:'future',kind:'scheduled_reminder',cta:null,event_title:'Future reminder',scheduled_at:'2999-01-01T00:00:00Z'};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[older,future,linked]}));
  const {container} = show();
  await screen.findByRole('button',{name:'Accept place'});
  expect(container.querySelector('.nu-wa-bubble h2').textContent).toBe('Sample event');
  expect(container.querySelector('.nu-wa-payload').textContent).toBe('Hello');
  expect(container.querySelector('.nu-wa-meta pre').textContent).toBe(linked.message);
  expect(container.querySelector('.nu-wa-future').open).toBe(false);
});
