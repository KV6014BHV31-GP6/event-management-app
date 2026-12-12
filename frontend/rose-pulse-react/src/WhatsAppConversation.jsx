import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {bookingLabel, deliveryLabel} from './display-state.js';
import {tr} from './i18n/index.js';
import {demoTransport} from './demo-transport.js';
import {createJourneyClient} from './journey-api.js';
import './WhatsAppConversation.css';

const copy = {
  en: {expiredDecision:'The offer expired before your reply. Your place wasn’t confirmed.', back:'Back to my bookings', preview:'Booking updates', refresh:'Refresh', loading:'Loading your updates…', empty:'No booking updates yet.', error:'Couldn’t load updates. Check your connection and try again.', retry:'Try again', signIn:'Sign in as the participant to see your messages.', login:'Sign in', wrongRole:'Only the participant who owns this booking can see its messages.', details:'Open booking', working:'Updating…', deadline:'Offer expires', scheduled:'Scheduled reminder', cancelledReminder:'Cancelled reminder', cancellation:'Booking cancellation', update:'Booking update', offer:'Place on hold', auto:'Automatically confirmed', confirmed:'Booking confirmed', waitlisted:'Waitlist update', application:'Application received', expired:'Offer expired', reminder:'Event reminder', acceptedDecision:'You accepted this offer.', declinedDecision:'You declined this offer.', uncertain:'Result unconfirmed. Refresh your booking before trying again.', status:'Current booking status', language:'Language', choose:'Choose a booking', all:'All bookings', urgent:'Offer awaiting your decision', offerUnavailable:'This offer is no longer available. Refresh your booking.', declineEffect:'Declining frees up the place and cancels your booking.', refreshNeeded:'Refresh before replying to this offer.', responsePending:'Reply unconfirmed. Check your booking.', selectedMissing:'Selected booking (no updates)', selectedLabel:'Selected booking', readbackApproved:'Booking confirmed. Check your booking receipt to verify your reply.', readbackCancelled:'Booking cancelled. Check your booking receipt to verify your reply.'},
  ms: {expiredDecision:'Tawaran tamat sebelum jawapan anda diterima. Tempat anda belum disahkan.', back:'Kembali ke tempahan saya', preview:'Kemas kini tempahan', refresh:'Muat semula', loading:'Memuatkan kemas kini anda…', empty:'Belum ada kemas kini tempahan.', error:'Kemas kini gagal dimuatkan. Semak sambungan dan cuba lagi.', retry:'Cuba lagi', signIn:'Log masuk sebagai peserta untuk melihat mesej anda.', login:'Log masuk', wrongRole:'Hanya peserta yang memiliki tempahan ini boleh melihat mesejnya.', details:'Buka tempahan', working:'Mengemas kini…', deadline:'Tawaran tamat', scheduled:'Peringatan dijadualkan', cancelledReminder:'Peringatan dibatalkan', cancellation:'Pembatalan tempahan', update:'Kemas kini tempahan', offer:'Tempat sedang dipegang', auto:'Disahkan secara automatik', confirmed:'Tempahan disahkan', waitlisted:'Kemas kini senarai menunggu', application:'Permohonan diterima', expired:'Tawaran tamat', reminder:'Peringatan acara', acceptedDecision:'Anda telah menerima tawaran ini.', declinedDecision:'Anda telah menolak tawaran ini.', uncertain:'Hasil belum disahkan. Muat semula tempahan sebelum mencuba lagi.', status:'Status tempahan terkini', language:'Bahasa', choose:'Pilih tempahan', all:'Semua tempahan', urgent:'Tawaran menunggu keputusan anda', offerUnavailable:'Tawaran ini tidak lagi tersedia. Muat semula tempahan anda.', declineEffect:'Jika anda menolak, tempat ini dilepaskan dan tempahan anda dibatalkan.', refreshNeeded:'Muat semula sebelum membalas tawaran ini.', responsePending:'Jawapan belum disahkan. Semak tempahan anda.', selectedMissing:'Tempahan dipilih (tiada kemas kini)', selectedLabel:'Tempahan dipilih', readbackApproved:'Tempahan disahkan. Hasil jawapan belum disahkan; semak resit tempahan.', readbackCancelled:'Tempahan dibatalkan. Hasil jawapan belum disahkan; semak resit tempahan.'}
};
function label(m, t) {
  if (m.kind === 'scheduled_reminder') return m.delivery_status === 'cancelled' ? t.cancelledReminder : t.scheduled;
  return ({cancellation:t.cancellation, waitlist_offer:t.offer, waitlist_confirmed:t.auto, confirmation:t.confirmed, waitlisted:t.waitlisted, application_received:t.application, offer_expired:t.expired, reminder:t.reminder})[m.kind] || t.update;
}
function format(value, zone, lang) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  try { return new Intl.DateTimeFormat(lang === 'ms' ? 'ms-MY' : 'en-GB', {dateStyle:'medium', timeStyle:'short', ...(zone ? {timeZone:zone} : {})}).format(new Date(value)) + (zone === 'Asia/Kuala_Lumpur' ? ' MYT' : zone ? ` (${zone})` : ''); }
  catch { return value; }
}
function displayPayload(message) {
  return String(message || '').split('\n').filter(line => !/^(?:(?:Sign in to your booking|Verify your booking):\s*https?:\/\/\S+|Booking reference:.*)\s*$/i.test(line.trim())).join('\n').trim();
}
// review_offer is the server's capability. Its issuer checks the offered
// state, booking ownership, allocation cutoff and expiry before exposing it.
function offerIsActive(m) {
  const cta = m.cta;
  return m.kind === 'waitlist_offer' && m.registration_status === 'waiting' &&
    cta?.kind === 'review_offer' && typeof cta.offer_id === 'string' && /^[\w-]+$/.test(cta.offer_id) &&
    Number.isSafeInteger(cta.offer_version) && cta.offer_version > 0 && Date.parse(cta.expires_at) > Date.now() &&
    !['expired', 'cancelled'].includes(m.delivery_status) &&
    (!m.offer || (m.offer.state === 'offered' && m.offer.id === cta.offer_id && m.offer.registration_id === m.registration_id));
}
function allowed(m, choice) {
  return [m.allowed_actions, m.offer?.allowed_actions, m.cta?.allowed_actions].every(actions =>
    actions === undefined || (Array.isArray(actions) && actions.includes(choice + '_offer')));
}
function bookingParams(m) {
  try {
    const url = new URL(m.cta?.href, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname !== '/' || url.searchParams.get('view') !== 'operations' || url.searchParams.get('registration') !== m.registration_id || url.searchParams.get('event') !== m.event_public_id) return null;
    return {event:m.event_public_id, registration:m.registration_id};
  } catch { return null; }
}
export default function WhatsAppConversation(props) {
  const {auth, registrationId} = props;
  // Unmount private history before the next account or booking can paint.
  const scope = JSON.stringify([auth.user?.id, auth.user?.role, auth.revision, auth.checking, auth.identityBlocked, registrationId]);
  return <BookingUpdates key={scope} {...props}/>;
}

function BookingUpdates({runtime, auth, navigate, registrationId}) {
  const {i18n} = useTranslation();
  const lang = i18n.resolvedLanguage === 'ms' ? 'ms' : 'en';
  const t = copy[lang];
  const [about, setAbout] = useState(false);
  const [messages, setMessages] = useState([]);
  const [replies, setReplies] = useState([]);
  const [replyAck, setReplyAck] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [result, setResult] = useState('');
  const [selected, setSelected] = useState('');
  const [fresh, setFresh] = useState(false);
  const [blockedOffers, setBlockedOffers] = useState(new Set());
  const session = useRef(null);
  const load = useCallback(async signal => runtime.withVerifiedAccount(async (token, actor) => {
    if (!auth.user?.id || actor?.id !== auth.user.id || actor?.role !== 'user') throw new Error('Account changed');
    const query = registrationId ? `?registration_id=${encodeURIComponent(registrationId)}` : '';
    const response = await demoTransport.fetch('/api/v2/notifications/whatsapp' + query, {headers:{Authorization:'Bearer ' + token}, signal, cache:'no-store', credentials:'omit', redirect:'error'});
    if (!response.ok) throw new Error('Unable to load messages');
    const data = await response.json();
    if (!Array.isArray(data.messages) || data.messages.some(m => !m?.registration_id ||
        typeof m.registration_id !== 'string' || (registrationId && m.registration_id !== registrationId)))
      throw new Error('Invalid response');
    const replies = Array.isArray(data.replies) ? data.replies.filter(item =>
      item && ['accept','decline'].includes(item.action) && typeof item.offer_id === 'string' && item.offer_id &&
      typeof item.registration_id === 'string' && item.registration_id && Number.isFinite(Date.parse(item.at)) &&
      (!registrationId || item.registration_id === registrationId)) : [];
    return {messages:data.messages, replies};
  }), [runtime, auth.user?.id, registrationId]);
  useEffect(() => {
    const scope = {alive:true, generation:0, pending:null, controllers:new Set(), busy:false, queued:false,
      fresh:false, blockedOffers:new Set(), expiredOffers:new Set(), unverifiedRegistration:null};
    session.current = scope;
    setMessages([]); setReplies([]); setReplyAck(null); setError(''); setResult(''); setFresh(false); setBlockedOffers(new Set()); setSelected(''); setAction('');
    const enabled = !auth.checking && !auth.identityBlocked && auth.user?.role === 'user';
    const available = () => document.visibilityState !== 'hidden' && navigator.onLine !== false;
    scope.read = async (reason = 'background') => {
      if (!scope.alive || !enabled) return false;
      if (scope.busy && reason !== 'settled') { scope.queued = true; return false; }
      if ((reason === 'background' || reason === 'initial') && !available()) { if (reason === 'initial') setLoading(false); return false; }
      const generation = scope.generation;
      if (scope.pending?.generation === generation) return scope.pending.promise;
      const controller = new AbortController();
      scope.controllers.add(controller);
      const timeout = setTimeout(() => controller.abort(), 15000);
      const promise = (async () => {
        try {
          const cancelled = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('Read cancelled')), {once:true}));
          const data = await Promise.race([load(controller.signal), cancelled]);
          const rows = data.messages;
          if (!scope.alive || generation !== scope.generation) return false;
          const pending = createJourneyClient().pending(auth.user.id);
          const pendingRegistrations = new Set();
          scope.blockedOffers = new Set();
          for (const item of pending) {
            const offer = /^\/offers\/([^/]+)\/(?:accept|decline)$/.exec(item.path)?.[1];
            if (!offer) continue;
            scope.blockedOffers.add(offer);
            if (item.registration_id) pendingRegistrations.add(item.registration_id);
          }
          const status = scope.unverifiedRegistration && rows.find(item => item.registration_id === scope.unverifiedRegistration)?.registration_status;
          if (available() && (status === 'approved' || status === 'cancelled')) {
            setResult(status === 'approved' ? 'readbackApproved' : 'readbackCancelled');
            scope.unverifiedRegistration = null;
          }
          if (scope.unverifiedRegistration) pendingRegistrations.add(scope.unverifiedRegistration);
          for (const row of rows) {
            if (pendingRegistrations.has(row.registration_id) && row.cta?.offer_id)
              scope.blockedOffers.add(row.cta.offer_id);
          }
          setBlockedOffers(scope.blockedOffers); setMessages(rows); setReplies(data.replies); setError(scope.unverifiedRegistration ? 'uncertain' : ''); scope.fresh = available(); setFresh(scope.fresh);
          return scope.fresh;
        } catch {
          if (!scope.alive || generation !== scope.generation) return false;
          scope.fresh = false; setFresh(false); setError('error');
          return false;
        } finally {
          clearTimeout(timeout); scope.controllers.delete(controller);
          if (scope.pending?.promise === promise) scope.pending = null;
          if (scope.alive && generation === scope.generation) setLoading(false);
        }
      })();
      scope.pending = {generation, promise};
      return promise;
    };
    const stale = () => { if (scope.alive) {scope.generation++; scope.fresh = false; setFresh(false);} };
    scope.invalidate = stale;
    const onVisibility = () => { if (available()) scope.read(); else stale(); };
    const onFocus = () => { if (available()) scope.read(); };
    const onOffline = () => { stale(); };
    if (enabled) { setLoading(true); scope.read('initial'); } else setLoading(Boolean(auth.checking));
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    window.addEventListener('offline', onOffline);
    const interval = setInterval(() => { if (available()) scope.read(); }, 20000);
    return () => {
      scope.alive = false; scope.generation++; clearInterval(interval);
      for (const controller of scope.controllers) controller.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      window.removeEventListener('offline', onOffline);
      if (session.current === scope) session.current = null;
    };
  }, [load, auth.user?.role, auth.revision, auth.checking]);
  async function decide(m, choice) {
    const scope = session.current;
    if (scope?.alive && (document.visibilityState === 'hidden' || navigator.onLine === false)) { scope.invalidate(); return; }
    if (!scope?.alive || scope.busy || !scope.fresh || scope.blockedOffers.has(m.cta?.offer_id) || !canReply(m) || !allowed(m, choice)) return;
    scope.busy = true; scope.generation++; scope.queued = false;
    following.current = true;
    setAction(m.id); setError(''); setResult(''); setReplyAck(null);
    let submitted = false, expired = false, recordedAt;
    try {
      const client = createJourneyClient({
        registrationReference: m.registration_id,
        authorize: fn => runtime.withVerifiedAccount((token, actor) => {
          if (!scope.alive || actor?.id !== auth.user.id || actor.role !== 'user') throw new Error('Account changed');
          return fn(token, actor);
        }),
        fetchImpl: async (url, opts) => {
          if (!scope.alive || !scope.fresh || !offerIsActive(m)) throw new Error('Offer no longer active');
          const response = await demoTransport.fetch(url.replace('/operations/offers/', '/waitlist/offers/'), opts);
          if (!response.ok) return response;
          // Reject mismatches before the operation client clears the pending reference.
          const receipt = await response.json();
          if (receipt?.kind !== 'offer_' + choice || receipt.resource_id !== m.cta.offer_id ||
              receipt.effects?.registration_id !== m.registration_id ||
              receipt.effects?.status !== (choice === 'accept' ? 'approved' : 'cancelled'))
            throw new Error('Unverified offer receipt');
          return {ok:true, json:async () => receipt};
        }
      });
      const receipt = await client.mutate(`/offers/${m.cta.offer_id}/${choice}`, {}, m.cta.offer_version);
      recordedAt = receipt.recorded_at;
      submitted = true;
    } catch (failure) {
      // A durable expiry refusal is conclusive. A transport failure is not.
      expired = failure.terminal === true && failure.code === 'OFFER_EXPIRED';
    }
    if (!scope.alive) return;
    if (!submitted && !expired) scope.unverifiedRegistration = m.registration_id;
    const verified = await scope.read('settled');
    if (!scope.alive) return;
    if (submitted) setReplyAck({action:choice, offer_id:m.cta.offer_id, registration_id:m.registration_id, at:Number.isFinite(Date.parse(recordedAt)) ? recordedAt : null});
    if (expired) {
      scope.expiredOffers.add(m.cta.offer_id);
      setResult('expiredDecision');
    }
    if (!expired && !submitted && (!verified || scope.unverifiedRegistration)) setError('uncertain');
    scope.busy = false; setAction('');
    if (scope.queued) { scope.queued = false; scope.read(); }
  }
  const groups = [...new Map(messages.filter(m => m.registration_id).map(m => [m.registration_id, m])).values()];
  const shown = selected ? messages.filter(m => m.registration_id === selected) : messages;
  // Reply records are provided by the booking service; never infer them from current status.
  const shownReplies = replies.filter(r => !selected || r.registration_id === selected);
  const acknowledged = replyAck && (!selected || replyAck.registration_id === selected) &&
    !shownReplies.some(r => r.offer_id === replyAck.offer_id && r.registration_id === replyAck.registration_id && r.action === replyAck.action) ? [replyAck] : [];
  const timeline = [...shown.map(value => ({type:'message', value, at:value.created_at})),
    ...[...shownReplies, ...acknowledged].map(value => ({type:'reply', value, at:value.at}))]
    .sort((a,b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  useEffect(() => {
    if (loading || action || error || !messages.length) return;
    const due = messages.filter(m => m.cta?.kind === 'review_offer')
      .map(m => Date.parse(m.cta.expires_at)).filter(value => Number.isFinite(value) && value > Date.now());
    if (!due.length) return;
    const timer = setTimeout(() => { session.current?.invalidate(); session.current?.read(); }, Math.min(2147483000, Math.max(1, Math.min(...due) - Date.now()+1)));
    return () => clearTimeout(timer);
  }, [messages, action, loading, error]);
  const bm = lang === 'ms';
  const pick = (en,ms) => bm ? ms : en;
  // A planned or withdrawn reminder is a booking fact, not a sent message.
  const plans = new Map();
  const latest = new Map();
  for (const {type, value:m} of timeline) {
    if (type !== 'message') continue;
    if (m.kind === 'scheduled_reminder' && ['scheduled','pending','cancelled'].includes(m.delivery_status)) {
      const list = plans.get(m.registration_id) || [];
      list.push(m);
      plans.set(m.registration_id, list);
    } else {
      latest.set(m.registration_id, m);
    }
  }
  for (const [key, list] of plans) {
    if (!latest.has(key)) latest.set(key, list[0]);
  }
  const history = timeline.filter(({type, value}) => type === 'reply' ||
    latest.get(value.registration_id) === value || !plans.get(value.registration_id)?.includes(value));
  const thread = useRef(null), following = useRef(true), lastSelection = useRef();
  const [away, setAway] = useState(false);
  const offerKey = (registration, offer) => JSON.stringify([registration, offer]);
  const answered = new Set(replies.map(r => offerKey(r.registration_id, r.offer_id)));
  if (replyAck) answered.add(offerKey(replyAck.registration_id, replyAck.offer_id));
  const hasReply = m => answered.has(offerKey(m.registration_id, m.cta?.offer_id));
  // Every row for one booking carries the same current status. On a conflict
  // or two active invitations for the same booking, require a fresh review.
  const availableOffer = new Map();
  for (const m of messages) {
    if (m.registration_status !== 'waiting') availableOffer.set(m.registration_id, null);
    else if (offerIsActive(m)) availableOffer.set(m.registration_id, availableOffer.has(m.registration_id) ? null : m);
  }
  const canReply = m => fresh && availableOffer.get(m.registration_id) === m && offerIsActive(m) &&
    !hasReply(m) && (allowed(m, 'accept') || allowed(m, 'decline')) &&
    !session.current?.expiredOffers.has(m.cta.offer_id) &&
    !blockedOffers.has(m.cta.offer_id) && !!bookingParams(m);
  const held = new Set(messages.filter(canReply).map(m => m.registration_id));
  const showingHold = selected ? held.has(selected) : held.size > 0;
  const bookingLinks = new Map();
  for (const {type, value} of history) {
    if (type === 'message' && bookingParams(value)) bookingLinks.set(value.registration_id, value);
  }
  function jump(toHold = false) {
    const el = thread.current;
    if (!el) return;
    const target = toHold && el.querySelector('.nu-wa-active');
    if (target) target.scrollIntoView?.({block:'center'});
    else el.scrollTop = el.scrollHeight;
  }
  useEffect(() => {
    if (!thread.current || loading) return;
    const changed = lastSelection.current !== selected;
    lastSelection.current = selected;
    if (result) jump();
    else if (error) thread.current.scrollTop = 0;
    else if (changed || following.current) jump(showingHold);
  }, [selected,loading,history.length,plans.size,showingHold,result,error]);
  function stamp(m, at, day) {
    if (!Number.isFinite(Date.parse(at))) return '';
    try {
      return new Intl.DateTimeFormat(bm ? 'ms-MY':'en-GB',{
        timeZone:m?.event_timezone, ...(day ? {dateStyle:'medium'} : {timeStyle:'short'})
      }).format(new Date(at));
    } catch {return format(at,null,lang);}
  }
  // Localised summaries of recognised booking events. The provider text stays
  // in the authorised outbox. Unrecognised updates keep their original body.
  const summary = {
    offer_expired: pick('This invitation has expired. Check your booking or contact the organiser.','Tawaran telah tamat. Semak tempahan anda atau hubungi penganjur.'),
    rejection: pick('Your application was not approved. Open your booking for details.','Permohonan anda tidak diluluskan. Buka tempahan anda untuk maklumat lanjut.'),
    correction: pick('Please review the changes requested in your application.','Sila semak perubahan yang diminta dalam permohonan anda.'),
    registration_submitted: pick('We’ve received your application. We’ll let you know after review.','Kami telah menerima permohonan anda. Kami akan memaklumkan keputusan semakan.'),
    registration_waitlisted: pick('You’re on the waiting list. We’ll update you when a place opens.','Anda dalam senarai menunggu. Kami akan maklumkan jika ada kekosongan.'),
    waitlist_promoted: pick('A place has opened up. Would you like to take it?','Ada kekosongan. Mahu terima tempat ini?'),
    registration_approved: pick('Your booking is confirmed. See you there!','Tempahan anda disahkan. Jumpa nanti!'),
    registration_cancelled: pick('Your booking was cancelled.','Tempahan anda telah dibatalkan.'),
    waitlist_confirmed: pick('A place opened up. We confirmed it automatically, as you requested.','Ada kekosongan. Tempat anda disahkan secara automatik seperti yang diminta.'),
    event_reminder_7_days: pick('Your event is in seven days.','Acara anda akan berlangsung dalam tujuh hari.'),
    event_reminder_1_day: pick('Your event is tomorrow.','Acara anda esok.'),
    event_reminder: pick('A reminder about your upcoming event.','Peringatan untuk acara anda yang akan datang.')
  };
  function dayOf(item) {
    if (!item) return '';
    const message = item.type === 'message' ? item.value : latest.get(item.value.registration_id);
    return stamp(message, item.at, true);
  }
  function renderMessage(m, previous, day) {
    const params = bookingParams(m), cta = m.cta;
    const awaiting = blockedOffers.has(cta?.offer_id);
    const active = canReply(m);
    const last = latest.get(m.registration_id) === m;
    const openBooking = bookingLinks.get(m.registration_id) === m;
    const reminders = plans.get(m.registration_id) || [];
    const isPlannedReminder = reminders.includes(m);
    const sentAt = isPlannedReminder ? '' : stamp(m, m.created_at, false);
    // The inbox gives the current allocation only. A historical request for
    // corrections cannot establish whether those changes were submitted.
    const current = m.registration_status === 'pending' && (m.kind === 'correction' || m.template === 'correction')
      ? null : m.registration_status;
    const context = !previous || previous.value.registration_id !== m.registration_id || !!day || active;
    const status = deliveryLabel(m);
    const archived = m.kind === 'waitlist_offer' && !active;
    const closed = pick('We offered you a place. This invitation is now closed.', 'Kami menawarkan tempat kepada anda. Tawaran ini telah ditutup.');
    const text = Object.hasOwn(summary,m.template) ? summary[m.template] : displayPayload(m.message);
    return <li key={m.id} className="nu-wa-item">
      {day && <div className="nu-wa-date">{day}</div>}
      <article className={'nu-wa-bubble' + (active ? ' nu-wa-active' : '')}>
        {context && <h2>{m.event_title}</h2>}
        {archived ? <p className="nu-wa-message">{hasReply(m) ? closed : awaiting ? t.responsePending : fresh ? (cta?.kind === "view_booking" ? closed : t.offerUnavailable) : t.refreshNeeded}</p>
          : !isPlannedReminder && <p className="nu-wa-message">{text || label(m,t)}</p>}
        {(last || active) && m.event_start_at && <div className="nu-wa-facts">{format(m.event_start_at,m.event_timezone,lang)}<br/>{m.event_location}</div>}
        {last && reminders.length > 0 && <div className="nu-wa-reminders">
          {[false,true].map(cancelled => {
            const rows = reminders.filter(r => (r.delivery_status === 'cancelled') === cancelled);
            if (!rows.length) return null;
            return <div key={String(cancelled)}>
              <b>{cancelled ? t.cancelledReminder : t.scheduled}</b>
              {rows.map(r => <p key={r.id}>
                {r.template === 'event_reminder_7_days' ? pick('7 days before · ', '7 hari sebelum · ')
                  : r.template === 'event_reminder_1_day' ? pick('1 day before · ', '1 hari sebelum · ') : ''}
                {format(r.scheduled_at,r.event_timezone,lang)}
              </p>)}
            </div>;
          })}
        </div>}
        {active && <p className="nu-wa-deadline">{t.deadline} · <time dateTime={cta.expires_at}>{format(cta.expires_at, m.event_timezone, lang)}</time></p>}
        {fresh && (active || (last && current && !held.has(m.registration_id))) &&
          <p className="nu-wa-small">{t.status}: {tr(active ? "Place on hold" : bookingLabel(current))}</p>}
        {active && allowed(m,'decline') && <p className="nu-wa-small nu-wa-decline-effect">{t.declineEffect}</p>}
        {(status || sentAt) && <div className="nu-wa-time">{status && <span>WhatsApp · {tr(status)}</span>}{sentAt && <time dateTime={m.created_at}>{sentAt}</time>}</div>}
        {(active || openBooking) && <div className="nu-wa-actions">
          {active && allowed(m,'accept') && <button disabled={!!action} onClick={() => decide(m,'accept')}>{tr('Accept place')}</button>}
          {active && allowed(m,'decline') && <button className="nu-wa-secondary" disabled={!!action} onClick={() => decide(m,'decline')}>{tr('Decline place')}</button>}
          {action === m.id && <span role="status">{t.working}</span>}
          {openBooking && <button className="nu-wa-link" onClick={() => navigate('operations',params)}>{t.details} →</button>}
        </div>}
      </article>
    </li>;
  }
  return <main className="nu-wa" data-update-pending={!!action || blockedOffers.size > 0 || error === "uncertain"}>
    <header className="nu-wa-header">
      <button className="nu-wa-back" onClick={() => navigate('registrations')} aria-label={t.back}>‹</button>
      <span className="nu-wa-avatar" aria-hidden="true"><img src="/images/r4/rose-mark.svg" alt="" width="32" height="32"/></span>
      <div className="nu-wa-identity"><h1>{t.preview}</h1></div>
      <button className="nu-wa-channel" aria-expanded={about} aria-controls="nu-wa-about"
        aria-label={pick("About booking updates", "Tentang kemas kini tempahan")} onClick={() => setAbout(!about)}>
        <span aria-hidden="true">ⓘ</span>
      </button>
      <button className="nu-wa-refresh" onClick={() => session.current?.read('manual')} disabled={loading || !!action}>{t.refresh}</button>
      <label className="nu-wa-language"><span className="nu-wa-sr">{t.language}</span><select value={lang} onChange={e => runtime.chooseAccountLanguage ? runtime.chooseAccountLanguage(e.target.value) : i18n.changeLanguage(e.target.value)}><option value="en">EN</option><option value="ms">BM</option></select></label>
    </header>
    <div id="nu-wa-about" hidden={!about}>
      {about && <p className="nu-wa-notice">{pick('Replies update your booking here. WhatsApp delivery is shown separately when confirmed.',
        'Balasan di sini mengemas kini tempahan anda. Penghantaran WhatsApp dipaparkan berasingan apabila disahkan.')}</p>}
    </div>
    {!registrationId && (groups.length > 1 || (selected && !groups.some(m => m.registration_id === selected))) && <div className="nu-wa-filter"><label htmlFor="nu-wa-booking">{t.choose}</label><select id="nu-wa-booking" value={selected} onChange={e => setSelected(e.target.value)}><option value="">{t.all}</option>{selected && !groups.some(m => m.registration_id === selected) && <option value={selected}>{t.selectedMissing}</option>}{groups.map(m => <option key={m.registration_id} value={m.registration_id}>{m.event_title}{m.event_start_at ? ` · ${format(m.event_start_at, m.event_timezone, lang)}` : ''}{held.has(m.registration_id) ? ` · ${t.urgent}` : ''}</option>)}</select>{selected && <p className="nu-wa-filter-selected"><span>{t.selectedLabel}: </span>{groups.find(m => m.registration_id === selected)?.event_title || t.selectedMissing}</p>}</div>}
    <div className="nu-wa-thread" ref={thread} role="region" aria-label={t.preview} tabIndex={0} onScroll={({currentTarget:el}) => {
      following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
      setAway(!following.current);
    }} aria-live="polite" aria-busy={loading || !!action}>
      <div className="nu-wa-thread-inner">
        {loading && <p className="nu-wa-state">{t.loading}</p>}
        {!loading && (!auth.user || auth.identityBlocked) && <div className="nu-wa-state"><p>{t.signIn}</p><button onClick={() => navigate('login')}>{t.login}</button></div>}
        {!loading && !auth.identityBlocked && auth.user && auth.user.role !== 'user' && <p className="nu-wa-state">{t.wrongRole}</p>}
        {error && <div className="nu-wa-state nu-wa-error" role="alert"><p>{t[error]}</p><button onClick={() => session.current?.read('manual')}>{t.retry}</button></div>}
        {!loading && !error && !auth.identityBlocked && auth.user?.role === 'user' && messages.length === 0 && replies.length === 0 && <p className="nu-wa-state">{t.empty}</p>}
        {!loading && selected && shown.length === 0 && shownReplies.length === 0 && <p className="nu-wa-state">{t.empty}</p>}
        <ol className="nu-wa-list">{history.map((item, index) => {
          const {type, value, at} = item;
          const previous = history[index - 1];
          const day = dayOf(item);
          const divider = day && day !== dayOf(previous) ? day : '';
          if (type === 'message') return renderMessage(value, previous, divider);
          const booking = latest.get(value.registration_id);
          const name = !registrationId && !selected && previous?.value.registration_id !== value.registration_id ? booking?.event_title : '';
          return <li className="nu-wa-reply-item" key={`reply-${value.registration_id}-${value.offer_id}-${value.action}-${index}`}>
            {divider && <div className="nu-wa-date">{divider}</div>}
            <p className="nu-wa-response">
              {name && <strong>{name}</strong>}
              {value.action === 'accept' ? t.acceptedDecision : t.declinedDecision}
              {at && <time className="nu-wa-reply-time" dateTime={at}>{stamp(booking, at, false)}</time>}
            </p>
          </li>;
        })}</ol>
        {result && <p className="nu-wa-response" role="status">{t[result]}</p>}
      </div>
    </div>
    {away && <button className="nu-wa-jump" aria-label={pick('Latest update','Kemas kini terkini')} onClick={() => jump()}>↓</button>}
  </main>;
}
