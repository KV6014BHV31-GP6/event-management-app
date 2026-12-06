import React, {useCallback, useEffect, useRef, useState} from 'react';
import './participant.css';
import {i18n, locale} from './i18n/index.js';
import {waitlistRequest} from './waitlist-api.js';
import {createJourneyClient} from './journey-api.js';

const labels = {
  title:['Waiting list and place preference','Senarai menunggu dan pilihan tempat'],
  loading:['Checking your booking…','Menyemak tempahan anda…'],
  failure:['Could not read the latest waiting list status. Refresh to try again.','Status senarai menunggu tidak dapat dibaca. Muat semula untuk mencuba lagi.'],
  retry:['Refresh waiting list','Muat semula senarai menunggu'],
  auto:['Automatically confirm my place if the organiser allows it','Sahkan tempat saya secara automatik jika dibenarkan penganjur'],
  autoHelp:['Your position in the queue stays the same. If you do not choose automatic confirmation, you will need to accept an offer before it expires.','Kedudukan anda dalam giliran tidak berubah. Jika anda tidak memilih pengesahan automatik, anda perlu menerima tawaran sebelum tamat tempohnya.'],
  consentHelp:['Save your choice to apply it to this application. You can change it while this preference is editable.','Simpan pilihan anda untuk permohonan ini. Anda boleh mengubahnya selagi pilihan ini boleh diedit.'],
  declineHelp:['Declining this place cancels this application.','Menolak tempat ini akan membatalkan permohonan ini.'],
  policyOn:['The organiser allows automatic confirmation.','Penganjur membenarkan pengesahan automatik.'],
  policyOff:['The organiser currently uses offers.','Penganjur kini menggunakan tawaran.'],
  save:['Save preference','Simpan pilihan'],
  saved:['Preference saved.','Pilihan disimpan.'],
  offered:['A place is being held for you','Tempat sedang dipegang untuk anda'],
  expires:['Offer expires','Tawaran tamat'],
  accept:['Accept place','Terima tempat'],
  decline:['Decline place','Tolak tempat'],
  expired:['Your offer has expired. Contact the organiser about your options; rejoining is not automatic.','Tawaran anda telah tamat. Hubungi penganjur tentang pilihan anda; anda tidak dimasukkan semula secara automatik.'],
  automatic:['Your place was confirmed automatically.','Tempat anda telah disahkan secara automatik.'],
  offerConfirmed:['Your offered place was confirmed.','Tempat yang ditawarkan telah disahkan.'],
  changed:['Your decision was recorded. Refresh the booking to see its latest status.','Keputusan anda telah direkodkan. Muat semula tempahan untuk melihat status terkini.'],
  uncertain:['The result is unknown. Do not send it again. Continue your saved application to check its receipt.','Keputusan tidak diketahui. Jangan hantar lagi. Teruskan permohonan yang disimpan untuk menyemak resitnya.'],
  failed:['The action could not be completed. Refresh to check the current status.','Tindakan tidak dapat diselesaikan. Muat semula untuk menyemak status terkini.'],
  whatsapp:['Open WhatsApp preview','Buka pratonton WhatsApp'],
};
const text = key => labels[key][i18n.resolvedLanguage === 'ms' ? 1 : 0];

export function ParticipantWaitlist({runtime, auth, registrationId, navigate, onChanged, compact = false, showOfferActions = true, initialOutcome = null, eventTimeZone = "Asia/Kuala_Lumpur"}) {
  const initial = () => initialOutcome && (initialOutcome.offer || initialOutcome.offer_expired) ? {
    version: 0, editable: false, auto_confirm: false, allow_auto_confirm: false,
    offer: initialOutcome.offer || null, offer_expired: !!initialOutcome.offer_expired,
  } : null;
  const [value, setValue] = useState(initial), [verified, setVerified] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [choice, setChoice] = useState(false), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const flight = useRef(false);
  const active = useRef(true);
  const client = createJourneyClient({registrationReference:registrationId, authorize: fn => runtime.withVerifiedAccount((token, actor) => {
    if (actor?.id !== auth.user?.id) throw new Error('The selected account changed.');
    return fn(token, actor);
  })});
  const pendingFor = offer => {
    try {return client.pending(auth.user.id).some(row => row.path?.startsWith('/offers/' + offer.id + '/'));}
    catch {return true;}
  };
  const read = useCallback(async () => {
    const data = await waitlistRequest(runtime, auth.user, '/registrations/' + registrationId);
    if (!Number.isSafeInteger(data?.version) || typeof data.editable !== 'boolean' || typeof data.auto_confirm !== 'boolean' ||
        typeof data.allow_auto_confirm !== 'boolean') throw new Error('Invalid waiting list response');
    return data;
  }, [runtime, auth.user?.id, auth.revision, registrationId]);
  useEffect(() => {
    let current = true;
    active.current = true; setValue(initial()); setVerified(false); setError(''); setMessage('');
    read().then(data => {if(current) {setValue(data); setVerified(true); setChoice(data.auto_confirm);}})
      .catch(() => {if(current) {setValue(null); setError('failure');}});
    return () => {current = false; active.current = false;};
  }, [read, revision]);
  useEffect(() => {
    if (!value?.offer?.expires_at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [value?.offer?.expires_at]);
  const refresh = () => setRevision(n => n + 1);
  async function save() {
    if (flight.current || !value?.editable) return;
    flight.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await waitlistRequest(runtime, auth.user, '/registrations/' + registrationId,
        {expected_version:value.version, auto_confirm:choice});
      if (!active.current) return;
      setValue(result); setChoice(result.auto_confirm); setMessage('saved');
    } catch { if(active.current) {setValue(null); setError('failed');} }
    finally {flight.current = false; if(active.current) setBusy(false);}
  }
  async function decide(decision) {
    const offer = value?.offer;
    if (flight.current || !offer || offer.registration_id !== registrationId || offer.state !== 'offered' ||
        !Number.isSafeInteger(offer.version) || Date.parse(offer.expires_at) <= Date.now()) return;
    if (pendingFor(offer)) {setError('uncertain'); return;}
    flight.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await client.mutate(`/offers/${offer.id}/${decision}`, {}, offer.version);
      if (result?.effects?.registration_id !== registrationId || result?.kind !== 'offer_' + decision ||
          result?.effects?.status !== (decision === 'accept' ? 'approved' : 'cancelled')) throw new Error('Unverified receipt');
      if(active.current) {setValue(null); setMessage('changed'); onChanged?.();}
    } catch (err) {
      if(active.current) {setValue(null); setError(err.terminal ? 'failed' : 'uncertain');}
    } finally {flight.current = false; if(active.current) setBusy(false);}
  }
  const offer = value?.offer;
  const expiry = offer?.expires_at && Date.parse(offer.expires_at);
  const validOffer = offer?.registration_id === registrationId && offer.state === 'offered' && Number.isFinite(expiry) && expiry > now;
  const expiredOffer = value?.offer_expired || (offer?.registration_id === registrationId && offer?.state === 'offered' && Number.isFinite(expiry) && expiry <= now);
  const pendingOffer = validOffer && pendingFor(offer);
  let expiryLabel = '';
  if (validOffer) {
    try {expiryLabel = new Intl.DateTimeFormat(locale(), {year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short',timeZone:eventTimeZone}).format(new Date(expiry));}
    catch {expiryLabel = new Date(expiry).toISOString();}
  }
  if (compact && !error && !value) return null;
  if (compact && value && !validOffer && !expiredOffer) return null;
  return <section className="participant-waitlist" aria-label={text('title')}>
    {!compact && <h3>{text('title')}</h3>}
    {!value && !error && !message && <p role="status">{text('loading')}</p>}
    {error && <p role="alert">{text(error)}</p>}{message && <p role="status">{text(message)}</p>}
    {(!value || error) && <button type="button" className="button button-quiet button-small" onClick={refresh}>{text('retry')}</button>}
    {value && <>
      {validOffer && showOfferActions && <><strong>{text('offered')}</strong><p>{text('expires')} · <time dateTime={offer.expires_at}>{expiryLabel}</time> · {Math.ceil((expiry - now) / 60000)} {i18n.resolvedLanguage === 'ms' ? 'minit lagi' : 'minutes remaining'}</p>
        {pendingOffer && <p role="alert">{text('uncertain')}</p>}
        <p className="participant-decline-help">{text('declineHelp')}</p>
        {showOfferActions && <div className="form-actions"><button type="button" className="button button-small" disabled={busy || pendingOffer || !verified} onClick={() => decide('accept')}>{text('accept')}</button><button type="button" className="button button-quiet button-small" disabled={busy || pendingOffer || !verified} onClick={() => decide('decline')}>{text('decline')}</button></div>}
      </>}
      {expiredOffer && <p role="status">{text('expired')}</p>}
      {!compact && value.confirmation_method === 'automatic' && <p>{text('automatic')}</p>}
      {!compact && value.confirmation_method === 'accepted' && <p>{text('offerConfirmed')}</p>}
      {!compact && value.editable && <><p>{text(value.allow_auto_confirm ? 'policyOn' : 'policyOff')}</p><p>{text('autoHelp')}</p><label><input type="checkbox" checked={choice} disabled={busy} onChange={e => setChoice(e.target.checked)}/> {text('auto')}</label><p className="participant-consent-help">{text('consentHelp')}</p><div><button type="button" className="button button-small" disabled={busy || choice === value.auto_confirm} onClick={save}>{text('save')}</button></div></>}
      {!compact && navigate && <button type="button" className="button button-quiet button-small" onClick={() => navigate('whatsapp', {registration:registrationId})}>{text('whatsapp')}</button>}
    </>}
  </section>;
}
