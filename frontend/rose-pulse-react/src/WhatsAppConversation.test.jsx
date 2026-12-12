import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {I18nextProvider} from 'react-i18next';
import {i18n} from './i18n/index.js';
import WhatsAppConversation from './WhatsAppConversation.jsx';
import {demoTransport} from './demo-transport.js';
const actor = {id:'person1',role:'user'};
const auth = {user:actor,revision:1,checking:false};
const runtime = {withVerifiedAccount: fn => fn('synthetic-token',actor)};
const offer = {id:'notice1',kind:'waitlist_offer',message:'Exact payload\nVenue: Test hall',event_public_id:'event1',event_title:'Sample event',registration_id:'reg1',registration_status:'waiting',delivery_status:'dry_run',external_delivery:false,message_source:'adapter_argument',cta:{kind:'review_offer',href:'/?view=operations&event=event1&registration=reg1',offer_id:'offer1',offer_version:3,expires_at:'2030-01-01T00:00:00Z'}};
const decisionResult = body => ({...body,outcome:'applied',kind:'offer_accept',resource_id:'offer1',
  recorded_at:'2029-01-02T00:00:00Z',effects:{registration_id:'reg1',status:'approved'}});
const reply = data => ({ok:true,json:async()=>data});
function show() {return render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} registrationId="reg1" navigate={vi.fn()}/></I18nextProvider>);}
afterEach(async () => {cleanup();vi.useRealTimers();localStorage.clear();vi.restoreAllMocks();await i18n.changeLanguage('en');});
it('posts the active offer decision with its version and rereads booking messages', async () => {
  let reads = 0, body;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async (url, options) => {
    if (url.startsWith('/api/v2/notifications/')) {reads++; return reply({messages:[reads === 1 ? offer : {...offer,registration_status:'approved',cta:{kind:'view_booking',href:offer.cta.href}}]});}
    expect(url).toBe('/api/v2/waitlist/offers/offer1/accept');
    expect(options.method).toBe('POST'); body=JSON.parse(options.body); return reply(decisionResult(body));
  });
  show();
  expect(await screen.findByText('Exact payload', {exact:false})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Accept place'}));
  await screen.findByText('Current booking status: Confirmed');
  expect(screen.getByText('You accepted this offer.')).toBeTruthy();
  expect(reads).toBe(2); expect(body.contract_version).toBe('rose.demo-journey.v1'); expect(body.expected_version).toBe(3); expect(body.data).toEqual({});
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it('keeps cancelled reminders distinct and does not pretend they were delivered', async () => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,id:'r',kind:'scheduled_reminder',delivery_status:'cancelled',message:'Reminder payload',cta:null,scheduled_at:'2030-01-01T00:00:00Z'}]}));
  show();
  expect(await screen.findByText('Cancelled reminder')).toBeTruthy();
  expect(screen.getByRole('heading',{name:'Booking updates'})).toBeVisible();
  expect(screen.queryByText(/WhatsApp/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'About booking updates'}));
  expect(screen.getByText(/Replies update your booking here/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it.each([['en','failed'],['en','scheduled'],['ms','failed'],['ms','scheduled']])('shows the recorded %s %s state without an uncertain-delivery banner', async (lang,status) => {
  await i18n.changeLanguage(lang);
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,id:'state',kind:status==='scheduled'?'scheduled_reminder':'confirmation',cta:null,delivery_status:status,scheduled_at:'2030-01-01T00:00:00Z'}]}));
  show();
  await screen.findByText(status==='failed'?(lang==='ms'?'Penghantaran gagal':'Delivery failed'):(lang==='ms'?'Peringatan dijadualkan':'Scheduled reminder'),{exact:false});
  expect(screen.queryByText(/WhatsApp delivery is unconfirmed|Penghantaran WhatsApp belum disahkan/)).toBeNull();
});
it('reconciles after an uncertain write without retrying the POST', async () => {
  let reads=0, writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {
    if (url.startsWith('/api/v2/notifications/')) {reads++; return reply({messages:[{...offer,cta:reads > 1 ? null : offer.cta}]});}
    writes++; throw new TypeError('lost response');
  });
  show(); await screen.findByRole('button',{name:'Decline place'});
  fireEvent.click(screen.getByRole('button',{name:'Decline place'}));
  await screen.findByRole('alert');
  await waitFor(()=>expect(reads).toBe(2)); expect(writes).toBe(1);
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
});

it('uses BM for the offer and disclosure while preserving the exact backend payload', async () => {
  await i18n.changeLanguage('ms');
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[offer]}));
  show();
  expect(await screen.findByRole('button',{name:'Terima tempat'})).toBeVisible();
  expect(screen.getByText(/Tawaran tamat/)).toBeVisible();
  expect(screen.getByRole('heading',{name:'Kemas kini tempahan'})).toBeVisible();
  expect(screen.getByText(/Status tempahan terkini/)).toBeVisible();
  expect(screen.queryByText(/WhatsApp/)).toBeNull();
  expect(screen.getAllByText('Exact payload', {exact:false})).toHaveLength(1);
});

it('shows a complete chronological timeline while keeping booking links out of message text', async () => {
  const linked = {...offer,created_at:'2029-01-02T00:00:00Z',message:'Hello\nBooking reference: private-id\nSign in to your booking: http://localhost/?view=operations&event=event1&registration=reg1'};
  const older = {...offer,id:'older',created_at:'2029-01-01T00:00:00Z',kind:'confirmation',cta:null,event_title:'Older update'};
  const future = {...offer,id:'future',delivery_status:'scheduled',created_at:'2029-01-03T00:00:00Z',kind:'scheduled_reminder',cta:null,event_title:'Future reminder',scheduled_at:'2999-01-01T00:00:00Z'};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[future,linked,older]}));
  const {container} = show();
  await screen.findByRole('button',{name:'Accept place'});
  expect([...container.querySelectorAll('.nu-wa-bubble h2')].map(node => node.textContent)).toEqual(['Older update','Sample event']);
  expect(screen.getByText('Hello')).toBeTruthy();
  expect(container.textContent).not.toContain('localhost');
  expect(container.textContent).not.toContain('private-id');
  expect(container.textContent).not.toMatch(/Message payload|Earlier messages|Conversation preview/);
  expect(container.querySelector('.nu-wa-reminders').textContent).toMatch(/Scheduled reminder.*2999/);
});

it('merges persisted replies into the timeline without duplicating the immediate acknowledgement', async () => {
  let reads = 0;
  const saved = {action:'accept', at:'2029-01-02T00:00:00Z', offer_id:'offer1', registration_id:'reg1'};
  const first = {...offer,created_at:'2029-01-01T00:00:00Z'};
  const after = {...offer,id:'after',kind:'confirmation',created_at:'2029-01-03T00:00:00Z',registration_status:'approved',cta:{kind:'view_booking',href:offer.cta.href}};
  vi.spyOn(demoTransport,'fetch').mockImplementation(async (url, options) => {
    if (url.startsWith('/api/v2/notifications/')) { reads++; return reply({messages:reads === 1 ? [first] : [after,first], replies:reads === 1 ? [] : [saved]}); }
    const body = JSON.parse(options.body); return reply(decisionResult(body));
  });
  const {container}=show();
  fireEvent.click(await screen.findByRole('button',{name:'Accept place'}));
  await screen.findByText('You accepted this offer.',{exact:false});
  expect(screen.getAllByText('You accepted this offer.',{exact:false})).toHaveLength(1);
  expect([...container.querySelector('.nu-wa-list').children].map(node => node.className)).toEqual(['nu-wa-item','nu-wa-reply-item','nu-wa-item']);
  const replyItem = container.querySelector('.nu-wa-reply-item');
  expect(replyItem.querySelector('.nu-wa-date')).toBeVisible();
  expect(replyItem.querySelector('time')).toHaveAttribute('datetime', saved.at);
  expect(screen.getAllByRole('button',{name:/Open booking/})).toHaveLength(1);
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
  expect(container.textContent).not.toContain('offer1');
  await act(async()=>{await i18n.changeLanguage('ms');});
  expect(screen.getByText(/Anda telah menerima tawaran ini/)).toBeTruthy();
});

it('filters persisted replies by booking and ignores malformed reply records', async () => {
  const other={...offer,id:'other',registration_id:'reg2',event_title:'Another event',kind:'waitlisted',cta:null};
  const replies=[{action:'decline',at:'2029-01-02T00:00:00Z',offer_id:'offer2',registration_id:'reg2'},
    {action:'accept',at:'bad',offer_id:'offer1',registration_id:'reg1'}];
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[offer,other],replies}));
  render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  fireEvent.change(await screen.findByLabelText('Choose a booking'),{target:{value:'reg1'}});
  expect(screen.queryByText(/You declined this offer/)).toBeNull();
  expect(screen.queryByText(/You accepted this offer/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Choose a booking'),{target:{value:'reg2'}});
  expect(screen.getByText(/You declined this offer/)).toBeTruthy();
});

it('groups an inbox by booking and makes an active hold easy to find', async () => {
  const other = {...offer, id:'other', registration_id:'reg2', event_title:'Another event', kind:'waitlisted', cta:null};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[other,offer]}));
  render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  const filter = await screen.findByLabelText('Choose a booking');
  expect(screen.getByRole('option',{name:/Sample event · Offer awaiting your decision/})).toBeTruthy();
  fireEvent.change(filter,{target:{value:'reg2'}});
  expect(screen.getByRole('heading',{name:'Another event'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  fireEvent.change(filter,{target:{value:''}});
  expect(screen.getByText("Declining frees up the place and cancels your booking.")).toBeTruthy();
});
it('never offers a decision for an expired or malformed hold', async () => {
  const expired = {...offer,cta:{...offer.cta,expires_at:'2020-01-01T00:00:00Z'}};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[expired]}));
  show();
  expect(await screen.findByText("This offer is no longer available. Refresh your booking.")).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
});

it('does not expose actions for an offer link pointing at another booking', async () => {
  const forged = {...offer, cta:{...offer.cta,href:'/?view=operations&event=event1&registration=other'}};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[forged]}));
  show();
  expect(await screen.findByText("This offer is no longer available. Refresh your booking.")).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:/Open booking/})).toBeNull();
});
it('shows a recoverable message when the inbox cannot load', async () => {
  vi.spyOn(demoTransport,'fetch').mockRejectedValue(new TypeError('offline'));
  show();
  expect(await screen.findByText("Couldn’t load updates. Check your connection and try again.")).toBeTruthy();
  expect(screen.getByRole('button',{name:'Try again'})).toBeTruthy();
});

const deferred = () => {let resolve, reject; const promise = new Promise((yes,no) => {resolve=yes;reject=no;}); return {promise,resolve,reject};};
it('polls without blanking, coalesces focus reads and preserves selected booking', async () => {
  const other={...offer,id:'other',registration_id:'reg2',event_title:'Another event',kind:'waitlisted',cta:null};
  const wait=deferred(); let reads=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async () => ++reads === 1 ? reply({messages:[other]}) : wait.promise);
  vi.useFakeTimers(); render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  await act(async()=>{}); expect(screen.getByRole('heading',{name:'Another event'})).toBeTruthy();
  await act(async()=>{vi.advanceTimersByTime(20000);});
  expect(reads).toBe(2); expect(screen.getByRole('heading',{name:'Another event'})).toBeTruthy();
  await act(async()=>{fireEvent(window,new Event('focus'));}); expect(reads).toBe(2);
  await act(async()=>{wait.resolve(reply({messages:[other,offer]}));});
  expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
  const selector=screen.getByLabelText('Choose a booking'); fireEvent.change(selector,{target:{value:'reg2'}});
  expect(selector.value).toBe('reg2'); selector.focus();
  await act(async()=>{fireEvent(window,new Event('focus'));});
  expect(screen.getByLabelText('Choose a booking').value).toBe('reg2');
  expect(document.activeElement).toBe(selector);
});
it('discards a pre-decision read and queues focus refresh until the decision finishes', async () => {
  const oldRead=deferred(), started=deferred(), post=deferred(); let reads=0,writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async (url,options) => {
    if (url.startsWith('/api/v2/notifications/')) {reads++; if(reads===1)return reply({messages:[offer]}); if(reads===2)return oldRead.promise; return reply({messages:[{...offer,registration_status:'approved',cta:{kind:'view_booking',href:offer.cta.href}}]});}
    writes++; const body=JSON.parse(options.body); started.resolve(); await post.promise; return reply(decisionResult(body));
  });
  vi.useFakeTimers(); show(); await act(async()=>{}); expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
  await act(async()=>{vi.advanceTimersByTime(20000);}); expect(reads).toBe(2);
  fireEvent.click(screen.getByRole('button',{name:'Accept place'}));
  await act(async()=>{fireEvent(window,new Event('focus'));}); expect(reads).toBe(2);
  // Web Crypto completes independently of fake timers. Release only an in-flight write.
  await act(async()=>{await started.promise; post.resolve();});
  expect(writes).toBe(1); expect(reads).toBeGreaterThanOrEqual(3);
  expect(screen.getByText('Current booking status: Confirmed')).toBeTruthy();
  await act(async()=>{oldRead.resolve(reply({messages:[offer]}));});
  expect(screen.getByText('Current booking status: Confirmed')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});
it('on refresh failure keeps the thread but disables stale offers until a successful foreground read', async () => {
  let reads=0; vi.spyOn(demoTransport,'fetch').mockImplementation(async()=>{reads++;if(reads===2)throw new TypeError('offline');return reply({messages:[offer]});});
  vi.useFakeTimers(); show(); await act(async()=>{}); expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
  await act(async()=>{vi.advanceTimersByTime(20000);});
  expect(screen.getByRole('heading',{name:'Sample event'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.getByText("Refresh before replying to this offer.")).toBeTruthy();
  await act(async()=>{fireEvent(window,new Event('focus'));});
  expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
});
it('does not poll in the background or offline and checks promptly on return', async () => {
  let visible='visible', online=true, reads=0;
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visible});
  Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>online});
  vi.spyOn(demoTransport,'fetch').mockImplementation(async()=>{reads++;return reply({messages:[offer]});});
  vi.useFakeTimers(); show(); await act(async()=>{}); expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
  visible='hidden'; fireEvent(document,new Event('visibilitychange'));
  await act(async()=>{vi.advanceTimersByTime(40000);}); expect(reads).toBe(1);
  visible='visible'; online=false; fireEvent(document,new Event('visibilitychange'));
  await act(async()=>{vi.advanceTimersByTime(20000);}); expect(reads).toBe(1);
  online=true; await act(async()=>{fireEvent(window,new Event('online'));}); expect(reads).toBe(2);
  delete document.visibilityState; delete navigator.onLine;
});

it('discards an in-flight read after logout and stops later polling', async () => {
  const wait=deferred();let reads=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async()=>{reads++;return reads===1 ? reply({messages:[offer]}) : wait.promise;});
  vi.useFakeTimers();
  const view=render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  await act(async()=>{}); expect(screen.getByRole('button',{name:'Accept place'})).toBeTruthy();
  await act(async()=>{vi.advanceTimersByTime(20000);}); expect(reads).toBe(2);
  view.rerender(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={{user:null,revision:2,checking:false}} navigate={vi.fn()}/></I18nextProvider>);
  await act(async()=>{wait.resolve(reply({messages:[offer]}));vi.advanceTimersByTime(40000);});
  expect(screen.queryByRole('heading',{name:'Sample event'})).toBeNull(); expect(reads).toBe(2);
});

it('does not re-enable an offer with an unresolved decision after successful refresh', async () => {
  let writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {if(url.startsWith('/api/v2/notifications/')) return reply({messages:[offer]}); writes++; throw new TypeError('response lost');});
  show(); await screen.findByRole('button',{name:'Accept place'});
  fireEvent.click(screen.getByRole('button',{name:'Accept place'}));
  expect(await screen.findByText("Reply unconfirmed. Check your booking.")).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull());
  expect(writes).toBe(1);
});

it('bounds a read even if the transport does not settle after abort', async () => {
  let reads=0; const never=deferred();
  vi.spyOn(demoTransport,'fetch').mockImplementation(async()=>{reads++; return reads===1 ? reply({messages:[offer]}) : never.promise;});
  vi.useFakeTimers(); show(); await act(async()=>{});
  await act(async()=>{vi.advanceTimersByTime(20000);}); expect(reads).toBe(2);
  await act(async()=>{vi.advanceTimersByTime(15000);});
  expect(screen.getByText("Refresh before replying to this offer.")).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});

it('makes no unverified delivery claim and identifies confirmed delivery in EN and BM', async () => {
  const delivered={...offer,id:'delivered',registration_id:'reg2',event_title:'Delivered event',delivery_status:'delivered',external_delivery:true,cta:null};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[offer,delivered]}));
  const {container}=render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  expect(await screen.findByText('WhatsApp · Delivered')).toBeVisible();
  expect(screen.getAllByText(/WhatsApp/)).toHaveLength(1);
  expect(container.textContent).not.toMatch(/Message source|Message payload|Provider request/);
  await act(async()=>{await i18n.changeLanguage('ms');});
  expect(screen.getByText('WhatsApp · Telah dihantar')).toBeVisible();
  expect(screen.getAllByText(/WhatsApp/)).toHaveLength(1);
});
it('exposes the complete selected title outside the native selector', async () => {
  const title='A very long synthetic event title for a narrow phone viewport';
  const other={...offer,id:'other',registration_id:'reg2',event_title:title,kind:'waitlisted',cta:null};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[other,offer]}));
  const {container}=render(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={runtime} auth={auth} navigate={vi.fn()}/></I18nextProvider>);
  fireEvent.change(await screen.findByLabelText('Choose a booking'),{target:{value:'reg2'}});
  expect(container.querySelector('.nu-wa-filter-selected').textContent).toBe('Selected booking: '+title);
});
it.each([['accept','approved','Confirmed'],['decline','cancelled','Cancelled']])('reports a fresh %s readback without claiming receipt recovery', async (choice,status,label) => {
  let reads=0,writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {
    if(url.startsWith('/api/v2/notifications/')) {reads++; return reply({messages:[reads===1 ? offer : {...offer,registration_status:status,cta:{kind:'view_booking',href:offer.cta.href}}]});}
    writes++; throw new TypeError('lost response');
  });
  show(); await screen.findByRole('button',{name:choice==='accept'?'Accept place':'Decline place'});
  fireEvent.click(screen.getByRole('button',{name:choice==='accept'?'Accept place':'Decline place'}));
  expect(await screen.findByText(`Booking ${label.toLowerCase()}. Check your booking receipt to verify your reply.`)).toBeTruthy();
  expect(screen.queryByText("Result unconfirmed. Refresh your booking before trying again.")).toBeNull();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
  expect(writes).toBe(1);
  expect(JSON.parse(localStorage.getItem('rose.demo.synthetic.operations.person1'))).toHaveLength(1);
});

it('replaces uncertainty when a later read reveals the terminal status', async () => {
  let reads=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {
    if (!url.startsWith('/api/v2/notifications/')) throw new TypeError('lost response');
    reads++; return reply({messages:[reads < 3 ? offer : {...offer,registration_status:'approved',cta:{kind:'view_booking',href:offer.cta.href}}]});
  });
  show(); await screen.findByRole('button',{name:'Accept place'});
  fireEvent.click(screen.getByRole('button',{name:'Accept place'}));
  expect(await screen.findByText("Result unconfirmed. Refresh your booking before trying again.")).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  expect(await screen.findByText("Booking confirmed. Check your booking receipt to verify your reply.")).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});

it('shows a terminal expiry without recommending a retry', async () => {
  let sent = 0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async url => {
    if (url.startsWith('/api/v2/notifications/')) return reply({messages:[sent ? {...offer,cta:{kind:'view_booking',href:offer.cta.href}} : offer]});
    sent++;
    return {ok:false,status:409,json:async()=>({detail:{code:'OFFER_EXPIRED',message:'Offer expired'}})};
  });
  show();
  fireEvent.click(await screen.findByRole('button',{name:'Accept place'}));
  expect(await screen.findByText(/offer expired before your reply/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Try again'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(sent).toBe(1);
});

it.each([
  {registration_status:'approved'}, {registration_status:'cancelled'}, {delivery_status:'cancelled'},
  {delivery_status:'expired'}, {kind:'confirmation'}, {cta:{...offer.cta,offer_version:-1}},
  {offer:{state:'accepted',registration_id:'reg1',id:'offer1'}},
  {offer:{state:'offered',registration_id:'reg2',id:'offer1'}},
])('does not infer a live invitation from a stale CTA %#', async extra => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,...extra}]}));
  show();
  await screen.findByRole('heading',{name:'Sample event'});
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
});

it('rejects responses outside the selected registration', async () => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,registration_id:'reg2'}]}));
  show();
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading',{name:'Sample event'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});

it.each([['delivered',false,'Delivery unknown'],['delivered','true','Delivery unknown'],
  ['accepted',true,'Delivery awaiting confirmation'],['processing',false,'Sending']])(
  'does not claim external delivery without confirmed evidence %#', async (delivery_status,external_delivery,expected) => {
    vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer,delivery_status,external_delivery}]}));
    show();
    expect(await screen.findByText('WhatsApp · ' + expected)).toBeVisible();
    expect(screen.queryByText(/WhatsApp · Delivered/)).toBeNull();
  }
);

it('keeps an operation unresolved if a decision receipt belongs to another booking', async () => {
  let writes=0;
  vi.spyOn(demoTransport,'fetch').mockImplementation(async (url,options) => {
    if (url.startsWith('/api/v2/notifications/')) return reply({messages:[offer]});
    writes++;
    return reply({...decisionResult(JSON.parse(options.body)),effects:{registration_id:'reg2',status:'approved'}});
  });
  show();
  fireEvent.click(await screen.findByRole('button',{name:'Accept place'}));
  expect(await screen.findByText("Reply unconfirmed. Check your booking.")).toBeVisible();
  expect(screen.queryByText('You accepted this offer.')).toBeNull();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(writes).toBe(1);
  expect(JSON.parse(localStorage.getItem('rose.demo.synthetic.operations.person1'))).toHaveLength(1);
});

it('keeps automatic confirmation separate from an old invitation without requiring a reply', async () => {
  const previous={...offer,created_at:'2029-01-01T00:00:00Z',registration_status:'approved'};
  const confirmed={...previous,id:'auto',kind:'waitlist_confirmed',template:'waitlist_confirmed',created_at:'2029-01-02T00:00:00Z',cta:null};
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[previous,confirmed]}));
  show();
  expect(await screen.findByText('Current booking status: Confirmed')).toBeVisible();
  expect(screen.getByText(/confirmed it automatically/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});

it("respects a narrowed set of allowed decisions when an action list accompanies the offer", async () => {
  vi.spyOn(demoTransport,'fetch').mockResolvedValue(reply({messages:[{...offer, allowed_actions:['decline_offer']}]}));
  show();
  expect(await screen.findByRole('button',{name:'Decline place'})).toBeVisible();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
});

it("removes the reply action immediately at expiry even if the following read is slow", async () => {
  const wait = deferred();
  vi.useFakeTimers();
  vi.spyOn(demoTransport,'fetch')
    .mockResolvedValueOnce(reply({messages:[{...offer,cta:{...offer.cta,expires_at:new Date(Date.now()+1500).toISOString()}}]}))
    .mockImplementation(()=>wait.promise);
  show();
  await act(async()=>{});
  expect(screen.getByRole('button',{name:'Accept place'})).toBeVisible();
  await act(async()=>{vi.advanceTimersByTime(1501);});
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Decline place'})).toBeNull();
  await act(async()=>{wait.resolve(reply({messages:[]}));});
});

it("removes all private history before the next identity has any results", async () => {
  const wait = deferred();
  vi.spyOn(demoTransport,'fetch').mockResolvedValueOnce(reply({messages:[offer]}))
    .mockImplementation(()=>wait.promise);
  const view=show();
  expect(await screen.findByRole('heading',{name:'Sample event'})).toBeVisible();
  const next={id:'other',role:'user'};
  const otherRuntime={withVerifiedAccount:fn => fn('other-test-token',next)};
  view.rerender(<I18nextProvider i18n={i18n}><WhatsAppConversation runtime={otherRuntime}
    auth={{user:next,revision:2,checking:false}} navigate={vi.fn()}/></I18nextProvider>);
  expect(screen.queryByRole('heading',{name:'Sample event'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Accept place'})).toBeNull();
  await act(async()=>{wait.resolve(reply({messages:[]}));});
  expect(screen.getByText('No booking updates yet.')).toBeVisible();
});

it("blocks a replacement invitation while an earlier decision for this booking is still unresolved", async () => {
  localStorage.setItem("rose.demo.synthetic.operations.person1", JSON.stringify([
    {path:"/offers/previous-offer/accept", registration_id:"reg1", body:{operation_id:"receipt-to-read"}}
  ]));
  vi.spyOn(demoTransport,"fetch").mockResolvedValue(reply({messages:[offer]}));
  show();
  expect(await screen.findByText("Reply unconfirmed. Check your booking.")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Accept place"})).toBeNull();
});

it("requires an unambiguous invitation for the same registration", async () => {
  const extra={...offer,id:"notice2",cta:{...offer.cta,offer_id:"second"}};
  vi.spyOn(demoTransport,"fetch").mockResolvedValue(reply({messages:[offer,extra]}));
  show();
  await screen.findByRole("heading",{name:"Sample event"});
  expect(screen.queryByRole("button",{name:"Accept place"})).toBeNull();
});
