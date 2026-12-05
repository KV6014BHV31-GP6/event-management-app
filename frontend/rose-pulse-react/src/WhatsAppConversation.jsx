import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {demoTransport} from './demo-transport.js';
import {createJourneyClient} from './journey-api.js';
import './WhatsAppConversation.css';

const copy = {
  en: {expiredDecision:'The offer expired before your reply arrived. No place was confirmed.', back:'Back to my bookings', title:'ROSE Pulse', subtitle:'WhatsApp · Booking updates', preview:'Conversation preview', notice:'This is a preview connected to your booking. Delivery status is shown for each update.', refresh:'Refresh', loading:'Loading your updates…', empty:'No updates are available for this booking yet.', error:'Could not load the latest updates. Check your connection and try again.', retry:'Try again', signIn:'Sign in as the participant to see your messages.', login:'Sign in', wrongRole:'This conversation is available to the participant who owns the booking.', details:'Open booking', accept:'Accept place', decline:'Decline offer', working:'Updating…', deadline:'Offer expires', scheduled:'Scheduled reminder', cancelledReminder:'Cancelled reminder', cancellation:'Booking cancellation', update:'Booking update', offer:'Place on hold', auto:'Automatically confirmed', confirmed:'Booking confirmed', waitlisted:'Waitlist update', application:'Application received', expired:'Offer expired', reminder:'Event reminder', sent:'Delivered', accepted:'Provider accepted', pending:'Pending', processing:'Processing', dry_run:'Preview only', failed:'Failed', unknown:'Delivery unknown', cancelled:'Cancelled', expiredStatus:'Expired', other:'Status', exact:'Message payload', scheduledFor:'Scheduled for', result:'Your decision was submitted. The latest booking information is shown below.', uncertain:'The result could not be confirmed. Refresh your booking before trying again.', status:'Current booking status', source:'Message source', source_queue_preview:'Queue preview', source_reconstructed_preview:'Reconstructed preview', source_stored_outbox:'Stored outbox', source_adapter_argument:'Provider request payload', source_local_preview:'Local preview payload', language:'Language', future:'Scheduled reminders', choose:'Choose a booking', all:'All bookings', urgent:'Offer awaiting your decision', offerUnavailable:'This offer is no longer available. Refresh to check your booking.', declineEffect:'Declining releases this place and cancels this booking.', refreshNeeded:'Updates could not be verified. Refresh to respond to an offer.', responsePending:'A response is awaiting verification. Open your booking to reconcile it.', selectedMissing:'Selected booking (no updates)', selectedLabel:'Selected booking', readbackApproved:'The latest booking read showed Confirmed. The response to your request was not verified; open the booking to check its receipt.', readbackCancelled:'The latest booking read showed Cancelled. The response to your request was not verified; open the booking to check its receipt.', payloadNote:'Exact message text from the notification service.'},
  ms: {expiredDecision:'Tawaran tamat sebelum jawapan anda diterima. Tiada tempat disahkan.', back:'Kembali ke tempahan saya', title:'ROSE Pulse', subtitle:'WhatsApp · Kemas kini tempahan', preview:'Pratonton perbualan', notice:'Ini ialah pratonton yang disambungkan kepada tempahan anda. Status penghantaran ditunjukkan pada setiap kemas kini.', refresh:'Muat semula', loading:'Memuatkan kemas kini anda…', empty:'Belum ada kemas kini untuk tempahan ini.', error:'Kemas kini terkini tidak dapat dimuatkan. Semak sambungan dan cuba lagi.', retry:'Cuba lagi', signIn:'Log masuk sebagai peserta untuk melihat mesej anda.', login:'Log masuk', wrongRole:'Perbualan ini tersedia untuk peserta yang memiliki tempahan.', details:'Buka tempahan', accept:'Terima tempat', decline:'Tolak tawaran', working:'Mengemas kini…', deadline:'Tawaran tamat', scheduled:'Peringatan dijadualkan', cancelledReminder:'Peringatan dibatalkan', cancellation:'Pembatalan tempahan', update:'Kemas kini tempahan', offer:'Tempat sedang dipegang', auto:'Disahkan secara automatik', confirmed:'Tempahan disahkan', waitlisted:'Kemas kini senarai menunggu', application:'Permohonan diterima', expired:'Tawaran tamat', reminder:'Peringatan acara', sent:'Telah dihantar', accepted:'Diterima penyedia', pending:'Menunggu', processing:'Sedang diproses', dry_run:'Pratonton sahaja', failed:'Gagal', unknown:'Penghantaran tidak diketahui', cancelled:'Dibatalkan', expiredStatus:'Tamat', other:'Status', exact:'Kandungan mesej', scheduledFor:'Dijadualkan pada', result:'Keputusan anda telah dihantar. Maklumat tempahan terkini dipaparkan di bawah.', uncertain:'Keputusan tidak dapat dipastikan. Muat semula tempahan sebelum mencuba lagi.', status:'Status tempahan terkini', source:'Sumber mesej', source_queue_preview:'Pratonton baris gilir', source_reconstructed_preview:'Pratonton dibina semula', source_stored_outbox:'Peti keluar tersimpan', source_adapter_argument:'Kandungan permintaan penyedia', source_local_preview:'Kandungan pratonton setempat', language:'Bahasa', future:'Peringatan dijadualkan', choose:'Pilih tempahan', all:'Semua tempahan', urgent:'Tawaran menunggu keputusan anda', offerUnavailable:'Tawaran ini tidak lagi tersedia. Muat semula untuk menyemak tempahan anda.', declineEffect:'Menolak akan melepaskan tempat ini dan membatalkan tempahan ini.', refreshNeeded:'Kemas kini tidak dapat disahkan. Muat semula untuk menjawab tawaran.', responsePending:'Jawapan sedang menunggu pengesahan. Buka tempahan anda untuk menyemaknya.', selectedMissing:'Tempahan dipilih (tiada kemas kini)', selectedLabel:'Tempahan dipilih', readbackApproved:'Semakan tempahan terkini menunjukkan Disahkan. Jawapan kepada permintaan anda belum disahkan; buka tempahan untuk menyemak resitnya.', readbackCancelled:'Semakan tempahan terkini menunjukkan Dibatalkan. Jawapan kepada permintaan anda belum disahkan; buka tempahan untuk menyemak resitnya.', payloadNote:'Teks mesej tepat daripada perkhidmatan pemberitahuan.'}
};
function label(m, t) {
  if (m.kind === 'scheduled_reminder') return m.delivery_status === 'cancelled' ? t.cancelledReminder : t.scheduled;
  return ({cancellation:t.cancellation, waitlist_offer:t.offer, waitlist_confirmed:t.auto, confirmation:t.confirmed, waitlisted:t.waitlisted, application_received:t.application, offer_expired:t.expired, reminder:t.reminder})[m.kind] || t.update;
}
const bookingStatuses = {en:{pending:'Pending', waiting:'Waiting', approved:'Confirmed', cancelled:'Cancelled', rejected:'Rejected', checked_in:'Checked in'}, ms:{pending:'Menunggu semakan', waiting:'Dalam senarai menunggu', approved:'Disahkan', cancelled:'Dibatalkan', rejected:'Ditolak', checked_in:'Telah mendaftar masuk'}};
function format(value, zone, lang) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  try { return new Intl.DateTimeFormat(lang === 'ms' ? 'ms-MY' : 'en-GB', {dateStyle:'medium', timeStyle:'short', ...(zone ? {timeZone:zone} : {})}).format(new Date(value)) + (zone === 'Asia/Kuala_Lumpur' ? ' MYT' : zone ? ` (${zone})` : ''); }
  catch { return value; }
}
function displayPayload(message) {
  return String(message || '').split('\n').filter(line => !/^(Sign in to your booking|Verify your booking):\s*https?:\/\/\S+\s*$/i.test(line.trim())).join('\n').trim();
}
function offerIsActive(m) { return m.cta?.kind === 'review_offer' && Number.isInteger(m.cta.offer_version) && Number.isFinite(Date.parse(m.cta.expires_at)) && Date.parse(m.cta.expires_at) > Date.now(); }
function bookingParams(m) {
  try {
    const url = new URL(m.cta?.href, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname !== '/' || url.searchParams.get('view') !== 'operations' || url.searchParams.get('registration') !== m.registration_id || url.searchParams.get('event') !== m.event_public_id) return null;
    return {event:m.event_public_id, registration:m.registration_id};
  } catch { return null; }
}
export default function WhatsAppConversation({runtime, auth, navigate, registrationId}) {
  const {i18n} = useTranslation();
  const lang = i18n.resolvedLanguage === 'ms' ? 'ms' : 'en';
  const t = copy[lang];
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [result, setResult] = useState('');
  const [selected, setSelected] = useState('');
  const [fresh, setFresh] = useState(false);
  const [blockedOffers, setBlockedOffers] = useState(new Set());
  const session = useRef(null);
  const load = useCallback(async signal => runtime.withVerifiedAccount(async (token, actor) => {
    if (!auth.user?.id || actor?.id !== auth.user.id) throw new Error('Account changed');
    const query = registrationId ? `?registration_id=${encodeURIComponent(registrationId)}` : '';
    const response = await demoTransport.fetch('/api/v2/notifications/whatsapp' + query, {headers:{Authorization:'Bearer ' + token}, signal, cache:'no-store', credentials:'omit', redirect:'error'});
    if (!response.ok) throw new Error('Unable to load messages');
    const data = await response.json();
    if (!Array.isArray(data.messages)) throw new Error('Invalid response');
    return data.messages;
  }), [runtime, auth.user?.id, registrationId]);
  useEffect(() => {
    const scope = {alive:true, generation:0, pending:null, controllers:new Set(), busy:false, queued:false, fresh:false, blockedOffers:new Set(), unverifiedRegistration:null};
    session.current = scope;
    setMessages([]); setError(''); setResult(''); setFresh(false); setBlockedOffers(new Set()); setSelected(''); setAction('');
    const enabled = !auth.checking && auth.user?.role === 'user';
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
          const rows = await Promise.race([load(controller.signal), cancelled]);
          if (!scope.alive || generation !== scope.generation) return false;
          const pending = createJourneyClient().pending(auth.user.id);
          scope.blockedOffers = new Set(pending.map(item => /^\/offers\/([^/]+)\/(?:accept|decline)$/.exec(item.path)?.[1]).filter(Boolean));
          const status = scope.unverifiedRegistration && rows.find(item => item.registration_id === scope.unverifiedRegistration)?.registration_status;
          if (available() && (status === 'approved' || status === 'cancelled')) {
            setResult(status === 'approved' ? 'readbackApproved' : 'readbackCancelled');
            scope.unverifiedRegistration = null;
          }
          setBlockedOffers(scope.blockedOffers); setMessages(rows); setError(scope.unverifiedRegistration ? 'uncertain' : ''); scope.fresh = available(); setFresh(scope.fresh);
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
    if (!scope?.alive || scope.busy || !scope.fresh || scope.blockedOffers.has(m.cta?.offer_id) || !m.cta?.offer_id || !offerIsActive(m) || !bookingParams(m)) return;
    scope.busy = true; scope.generation++; scope.queued = false;
    setAction(m.id); setError(''); setResult('');
    let submitted = false, expired = false;
    try {
      const client = createJourneyClient({
        registrationReference: m.registration_id,
        authorize: fn => runtime.withVerifiedAccount((token, actor) => {
          if (actor.id !== auth.user.id) throw new Error('Account changed');
          return fn(token, actor);
        }),
        fetchImpl: (url, opts) => demoTransport.fetch(url.replace('/operations/offers/', '/waitlist/offers/'), opts)
      });
      await client.mutate(`/offers/${m.cta.offer_id}/${choice}`, {}, m.cta.offer_version);
      submitted = true;
    } catch (failure) {
      // A durable expiry refusal is conclusive. A transport failure is not.
      expired = failure.terminal === true && failure.code === 'OFFER_EXPIRED';
    }
    if (!submitted && !expired) scope.unverifiedRegistration = m.registration_id;
    const verified = await scope.read('settled');
    if (!scope.alive) return;
    if (submitted && verified) setResult('result');
    if (expired) setResult('expiredDecision');
    if (!expired && !submitted && (!verified || scope.unverifiedRegistration)) setError('uncertain');
    scope.busy = false; setAction('');
    if (scope.queued) { scope.queued = false; scope.read(); }
  }
  const groups = [...new Map(messages.filter(m => m.registration_id).map(m => [m.registration_id, m])).values()];
  const shown = selected ? messages.filter(m => m.registration_id === selected) : messages;
  const future = shown.filter(m => m.delivery_status !== 'cancelled' && m.kind === 'scheduled_reminder' && Date.parse(m.scheduled_at) > Date.now());
  const current = shown.filter(m => !future.includes(m)).slice().sort((a,b) => Number(fresh && !blockedOffers.has(b.cta?.offer_id) && offerIsActive(b) && !!bookingParams(b)) - Number(fresh && !blockedOffers.has(a.cta?.offer_id) && offerIsActive(a) && !!bookingParams(a)) || (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
  const newest = new Set();
  const latest = current.filter(m => {
    if (newest.has(m.registration_id)) return false;
    newest.add(m.registration_id);
    return true;
  });
  const older = current.filter(m => !latest.includes(m));
  useEffect(() => {
    if (loading || action || error || !messages.length) return;
    const due = messages.filter(m => m.cta?.kind === 'review_offer')
      .map(m => Date.parse(m.cta.expires_at)).filter(value => Number.isFinite(value) && value > Date.now());
    if (!due.length) return;
    const timer = setTimeout(() => { session.current?.invalidate(); session.current?.read(); }, Math.min(2147483000, Math.max(1000, Math.min(...due) - Date.now()+1000)));
    return () => clearTimeout(timer);
  }, [messages, action, loading, error]);
  function renderMessages(rows) { return <ol className="nu-wa-list">{rows.map(m => {
          const params = bookingParams(m), cta = m.cta;
          const bm = lang === 'ms';
          const awaiting = blockedOffers.has(cta?.offer_id);
          const active = fresh && !awaiting && offerIsActive(m) && !!params;
          const summary = m.event_start_at && (active
            ? (bm ? 'Sahkan sebelum tarikh akhir untuk mendapat tempat ini.' : 'Accept before the deadline to confirm your place.')
            : m.kind === 'waitlist_confirmed'
              ? (bm ? 'Tempat disahkan mengikut pilihan anda. Tiada balasan diperlukan.' : 'Your saved preference confirmed this place. No reply is needed.')
              : m.kind === 'confirmation'
                ? (bm ? 'Tempat anda telah disahkan.' : 'Your place is confirmed.') : '');
          const status = m.delivery_status === 'delivered' && m.external_delivery ? t.sent : m.delivery_status === 'delivered' ? t.unknown : (t[m.delivery_status === 'expired' ? 'expiredStatus' : m.delivery_status] || `${t.other}: ${m.delivery_status || '—'}`);
          return <li key={m.id} className="nu-wa-item">
            <div className="nu-wa-date">{format(m.created_at, m.event_timezone, lang)}</div>
            <article className="nu-wa-bubble">
              <div className="nu-wa-top"><span>{m.kind === 'waitlist_offer' && !active ? (!fresh ? (bm ? 'Perlu kemas kini' : 'Update needed') : (bm ? 'Tawaran terdahulu' : 'Previous offer')) : label(m,t)}</span></div>
              <h2>{m.event_title}</h2>
              {m.kind === 'waitlist_offer' && !active ? <p className="nu-wa-payload">{awaiting ? t.responsePending : fresh ? t.offerUnavailable : t.refreshNeeded}</p> : summary ? <><p className="nu-wa-payload">{format(m.event_start_at,m.event_timezone,lang)}<br/>{m.event_location}</p><p>{summary}</p></> :
                <p className="nu-wa-payload">{displayPayload(m.message)}</p>}
              {m.kind === 'scheduled_reminder' && m.scheduled_at && <p className="nu-wa-small">{t.scheduledFor}: {format(m.scheduled_at, m.event_timezone, lang)}</p>}
              {active && cta.expires_at && <p className="nu-wa-deadline">{t.deadline}: {format(cta.expires_at, m.event_timezone, lang)}</p>}
              {m.registration_status && <p className="nu-wa-small">{t.status}: {active ? t.offer : (bookingStatuses[lang][m.registration_status] || m.registration_status)}</p>}
              {active && <p className="nu-wa-small nu-wa-decline-effect">{t.declineEffect}</p>}
              {params && <div className="nu-wa-actions">
                {active && <><button disabled={!!action} onClick={() => decide(m,'accept')}>{action === m.id ? t.working : t.accept}</button><button className="nu-wa-secondary" disabled={!!action} onClick={() => decide(m,'decline')}>{t.decline}</button></>}
                <button className="nu-wa-link" onClick={() => navigate('operations',params)}>{t.details} →</button>
              </div>}
              <details className="nu-wa-meta"><summary>{t.exact} · {bm ? 'Penghantaran' : 'Delivery'} · <span>{status}</span></summary><p>{t.payloadNote}</p><pre>{m.message}</pre><p>{t.source}: {m.message_source === 'adapter_argument' && m.delivery_status === 'dry_run' && !m.external_delivery ? t.source_local_preview : (t['source_' + m.message_source] || m.message_source)}</p></details>
            </article>
          </li>;
        })}</ol>; }
  return <main className="nu-wa">
    <header className="nu-wa-header">
      <button className="nu-wa-back" onClick={() => navigate('registrations')} aria-label={t.back}>‹</button>
      <span className="nu-wa-avatar" aria-hidden="true">R</span>
      <div className="nu-wa-identity"><h1>{t.title}</h1><p>{t.subtitle}</p></div>
      <button className="nu-wa-refresh" onClick={() => session.current?.read('manual')} disabled={loading || !!action}>{t.refresh}</button>
      <label className="nu-wa-language"><span className="nu-wa-sr">{t.language}</span><select value={lang} onChange={e => runtime.chooseAccountLanguage ? runtime.chooseAccountLanguage(e.target.value) : i18n.changeLanguage(e.target.value)}><option value="en">EN</option><option value="ms">BM</option></select></label>
    </header>
    <div className="nu-wa-notice"><strong>{t.preview}</strong><span>{t.notice}</span></div>
    {!registrationId && (groups.length > 1 || (selected && !groups.some(m => m.registration_id === selected))) && <div className="nu-wa-filter"><label htmlFor="nu-wa-booking">{t.choose}</label><select id="nu-wa-booking" value={selected} onChange={e => setSelected(e.target.value)}><option value="">{t.all}</option>{selected && !groups.some(m => m.registration_id === selected) && <option value={selected}>{t.selectedMissing}</option>}{groups.map(m => <option key={m.registration_id} value={m.registration_id}>{m.event_title}{m.event_start_at ? ` · ${format(m.event_start_at, m.event_timezone, lang)}` : ''}{messages.some(n => n.registration_id === m.registration_id && fresh && !blockedOffers.has(n.cta?.offer_id) && offerIsActive(n) && !!bookingParams(n)) ? ` · ${t.urgent}` : ''}</option>)}</select>{selected && <p className="nu-wa-filter-selected"><span>{t.selectedLabel}: </span>{groups.find(m => m.registration_id === selected)?.event_title || t.selectedMissing}</p>}</div>}
    <div className="nu-wa-thread" aria-live="polite" aria-busy={loading || !!action}>
      <div className="nu-wa-thread-inner">
        {loading && <p className="nu-wa-state">{t.loading}</p>}
        {!loading && !auth.user && <div className="nu-wa-state"><p>{t.signIn}</p><button onClick={() => navigate('login')}>{t.login}</button></div>}
        {!loading && auth.user && auth.user.role !== 'user' && <p className="nu-wa-state">{t.wrongRole}</p>}
        {error && <div className="nu-wa-state nu-wa-error" role="alert"><p>{t[error]}</p><button onClick={() => session.current?.read('manual')}>{t.retry}</button></div>}
        {result && <p className="nu-wa-state" role="status">{t[result]}</p>}
        {!loading && !error && auth.user?.role === 'user' && messages.length === 0 && <p className="nu-wa-state">{t.empty}</p>}
        {!loading && selected && shown.length === 0 && <p className="nu-wa-state">{t.empty}</p>}
        {renderMessages(latest)}
        {future.length > 0 && <details className="nu-wa-future"><summary>{t.future} · {future.length}</summary>{renderMessages(future)}</details>}
        {older.length > 0 && <details className="nu-wa-future"><summary>{lang === 'ms' ? 'Mesej terdahulu' : 'Earlier messages'} · {older.length}</summary>{renderMessages(older)}</details>}
      </div>
    </div>
  </main>;
}
