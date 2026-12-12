import React, {useCallback, useEffect, useRef, useState} from 'react';
import './participant.css';
import './booking-polish.css';
import {i18n, locale, tr} from './i18n/index.js';
import {waitlistRequest} from './waitlist-api.js';
import {createJourneyClient} from './journey-api.js';

const labels = {
  title:['Waiting list','Senarai menunggu'],
  loading:['Checking your booking…','Menyemak tempahan anda…'],
  failure:['Could not read the latest waiting list status. Refresh to try again.','Status senarai menunggu tidak dapat dibaca. Muat semula untuk mencuba lagi.'],
  retry:['Refresh waiting list','Muat semula senarai menunggu'],
  auto:['Confirm my place automatically when allowed','Sahkan tempat saya secara automatik jika dibenarkan'],
  autoHelp:['Your queue position stays the same. An automatically confirmed place needs no reply. If you receive an offer, accept it before the deadline.','Kedudukan anda dalam giliran kekal sama. Tempat yang disahkan secara automatik tidak memerlukan jawapan. Jika anda menerima tawaran, terima tawaran itu sebelum tamat tempohnya.'],
  consentHelp:['Your choice applies to this application once saved.','Pilihan anda digunakan untuk permohonan ini selepas disimpan.'],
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
  whatsapp:['Open booking chat','Buka perbualan tempahan'],
};
const text = key => labels[key][i18n.resolvedLanguage === 'ms' ? 1 : 0];

export const validPreference = data => Number.isSafeInteger(data?.version) && data.version >= 0 &&
  typeof data.editable === 'boolean' && typeof data.auto_confirm === 'boolean' &&
  typeof data.allow_auto_confirm === 'boolean';

export function ConfirmationPreference({choice, onChange, value, disabled, saving, saved, save, children}) {
  const helpId = React.useId();
  const dirty = choice !== value.auto_confirm;
  return <>
    <label className="booking-switch">
      <span>{text('auto')}</span>
      <input type="checkbox" role="switch" checked={choice} disabled={disabled}
        aria-describedby={helpId} onChange={event => onChange(event.target.checked)}/>
    </label>
    <div id={helpId}>{children}</div>
    <div className="booking-preference-actions">
      <button type="button" className="button button-small" disabled={disabled || !dirty}
        onClick={save}>{saving ? tr("Saving…") : text('save')}</button>
      {saved ? <span role="status">{text('saved')}</span>
        : dirty && !saving && <span role="status">{tr("Save to apply this change.")}</span>}
    </div>
  </>;
}

export function ParticipantWaitlist({runtime, auth, registrationId, navigate, onChanged, compact = false, reloadKey, showOfferActions = true, initialOutcome = null, eventTimeZone = "Asia/Kuala_Lumpur"}) {
  const initial = () => initialOutcome && (initialOutcome.offer || initialOutcome.offer_expired) ? {
    version: 0, editable: false, auto_confirm: false, allow_auto_confirm: false,
    offer: initialOutcome.offer || null, offer_expired: !!initialOutcome.offer_expired,
  } : null;
  const [value, setValue] = useState(initial), [verified, setVerified] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [choice, setChoice] = useState(false), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const flight = useRef(false);
  const active = useRef(null);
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
    if (!validPreference(data)) throw new Error('Invalid waiting list response');
    return data;
  }, [runtime, auth.user?.id, auth.revision, registrationId]);
  useEffect(() => {
    let current = true;
    active.current = {}; flight.current = false; setBusy(false);
    setValue(initial()); setVerified(false); setError(''); setMessage('');
    read().then(data => {if(current) {setValue(data); setVerified(true); setChoice(data.auto_confirm);}})
      .catch(() => {if(current) {setValue(null); setError('failure');}});
    return () => {current = false; active.current = null;};
  }, [read, revision, reloadKey]);
  useEffect(() => {
    if (!value?.offer?.expires_at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [value?.offer?.expires_at]);
  const refresh = () => setRevision(n => n + 1);
  async function save() {
    if (flight.current || !verified || !value?.editable || choice === value.auto_confirm) return;
    const scope = active.current;
    flight.current = true; setBusy('saving'); setError(''); setMessage('');
    try {
      const result = await waitlistRequest(runtime, auth.user, '/registrations/' + registrationId,
        {expected_version:value.version, auto_confirm:choice});
      if (active.current !== scope) return;
      if (!validPreference(result) || result.auto_confirm !== choice || result.version <= value.version)
        throw new Error('Unverified preference');
      setValue(result); setChoice(result.auto_confirm); setMessage('saved');
    } catch { if(active.current === scope) {setValue(null); setError('failed');} }
    finally {if(active.current === scope) {flight.current = false; setBusy(false);}}
  }
  async function decide(decision) {
    const offer = value?.offer;
    const scope = active.current;
    if (flight.current || !verified || !offer || offer.registration_id !== registrationId || offer.state !== 'offered' ||
        !Number.isSafeInteger(offer.version) || Date.parse(offer.expires_at) <= Date.now()) return;
    if (pendingFor(offer)) {setError('uncertain'); return;}
    flight.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await client.mutate(`/offers/${offer.id}/${decision}`, {}, offer.version);
      if (result?.effects?.registration_id !== registrationId || result?.kind !== 'offer_' + decision ||
          result?.effects?.status !== (decision === 'accept' ? 'approved' : 'cancelled')) throw new Error('Unverified receipt');
      if(active.current === scope) {setValue(null); setMessage('changed'); onChanged?.();}
    } catch (err) {
      if(active.current === scope) {setValue(null); setError(err.terminal ? 'failed' : 'uncertain');}
    } finally {if(active.current === scope) {flight.current = false; setBusy(false);}}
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
  if (compact && !error && !message && !value) return null;
  if (compact && value && !validOffer && !expiredOffer) return null;
  return <section className="participant-waitlist booking-waitlist" aria-label={text('title')}>
    {!compact && (value?.editable || validOffer || expiredOffer) && <h3>{text('title')}</h3>}
    {!value && !error && !message && <p role="status">{text('loading')}</p>}
    {error && <p role="alert">{text(error)}</p>}{message && (message !== 'saved' || !value?.editable) && <p role="status">{text(message)}</p>}
    {(message || error) && (!value || error) && <button type="button" className="button button-quiet button-small" onClick={refresh}>{text('retry')}</button>}
    {value && <>
      {validOffer && showOfferActions && <>
        <strong>{text('offered')}</strong>
        <p>{text('expires')} · <time dateTime={offer.expires_at}>{expiryLabel}</time></p>
        {pendingOffer && <p role="alert">{text('uncertain')}</p>}
        <p className="participant-decline-help">{text('declineHelp')}</p>
        <div className="form-actions">
          <button type="button" className="button button-small" disabled={!!busy || pendingOffer || !verified} onClick={() => decide('accept')}>{text('accept')}</button>
          <button type="button" className="button button-quiet button-small" disabled={!!busy || pendingOffer || !verified} onClick={() => decide('decline')}>{text('decline')}</button>
        </div>
      </>}
      {expiredOffer && <p role="status">{text('expired')}</p>}
      {!compact && value.confirmation_method === 'automatic' && <p>{text('automatic')}</p>}
      {!compact && value.confirmation_method === 'accepted' && <p>{text('offerConfirmed')}</p>}
      {!compact && value.editable && <div className="participant-waitlist-preference">
        <ConfirmationPreference choice={choice} onChange={next => {setChoice(next); setMessage('');}}
          value={value} disabled={!!busy} saving={busy === 'saving'} saved={message === 'saved'} save={save}>
          <p className="participant-consent-help">{text(value.allow_auto_confirm ? 'policyOn' : 'policyOff')} {text('autoHelp')}</p>
          <p className="participant-consent-help">{text('consentHelp')}</p>
        </ConfirmationPreference>
      </div>}
      {!compact && navigate && <button type="button" className="button button-quiet button-small" onClick={() => navigate('whatsapp', {registration:registrationId})}>{text('whatsapp')}</button>}
    </>}
  </section>;
}
