import React, {useEffect, useRef, useState} from 'react';
import {i18n} from './i18n/index.js';
import {guestWaitlistRequest} from './waitlist-api.js';

const labels = {
  title:['Waiting list preference','Pilihan senarai menunggu'],
  loading:['Checking your preference…','Menyemak pilihan anda…'],
  auto:['Confirm my place automatically when allowed','Sahkan tempat saya secara automatik jika dibenarkan'],
  allowed:['If a place opens, confirm it without asking again.','Jika ada tempat kosong, sahkan tanpa bertanya lagi.'],
  offers:['This event currently sends invitations.','Acara ini kini menghantar jemputan.'],
  offered:['Accept your current offer before its deadline.','Terima tawaran semasa anda sebelum tamat tempohnya.'],
  save:['Save preference','Simpan pilihan'],
  saved:['Preference saved.','Pilihan disimpan.'],
  failed:['Could not verify your preference. Refresh to check it.','Pilihan anda tidak dapat disahkan. Muat semula untuk menyemaknya.'],
  refresh:['Refresh preference','Muat semula pilihan'],
};
const text = key => labels[key][i18n.resolvedLanguage === 'ms' ? 1 : 0];
const valid = data => Number.isSafeInteger(data?.version) && data.version >= 0 &&
  typeof data.editable === 'boolean' && typeof data.auto_confirm === 'boolean' &&
  typeof data.allow_auto_confirm === 'boolean';

export function GuestWaitlistPreference({grant, registrationId, disabled = false}) {
  const [value, setValue] = useState(null), [choice, setChoice] = useState(false);
  const [busy, setBusy] = useState(true), [error, setError] = useState(false), [saved, setSaved] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef(null), flight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller; flight.current = false;
    setValue(null); setBusy(true); setError(false); setSaved(false);
    guestWaitlistRequest(grant, registrationId, undefined, controller.signal)
      .then(data => {
        if (!valid(data)) throw new Error('Invalid waiting list response.');
        if (!controller.signal.aborted) {setValue(data); setChoice(data.auto_confirm);}
      })
      .catch(() => {if (!controller.signal.aborted) setError(true);})
      .finally(() => {if (!controller.signal.aborted) setBusy(false);});
    return () => controller.abort();
  }, [grant?.grant_token, grant?.registration_id, grant?.expires_at, registrationId, revision]);

  async function save() {
    const controller = request.current;
    if (disabled || flight.current || !value?.editable || controller?.signal.aborted) return;
    flight.current = true; setBusy(true); setError(false); setSaved(false);
    try {
      const data = await guestWaitlistRequest(grant, registrationId,
        {expected_version:value.version, auto_confirm:choice}, controller.signal);
      if (!valid(data)) throw new Error('Invalid waiting list response.');
      if (!controller.signal.aborted) {setValue(data); setChoice(data.auto_confirm); setSaved(true);}
    } catch {
      if (!controller.signal.aborted) {setValue(null); setError(true);}
    } finally {
      if (!controller.signal.aborted) {flight.current = false; setBusy(false);}
    }
  }

  if (value && !value.editable && !saved) return null;
  return <section className="participant-waitlist-preference" aria-label={text('title')}>
    {!value && busy && <p role="status">{text('loading')}</p>}
    {error && <><p role="alert">{text('failed')}</p>
      <button type="button" className="button button-quiet button-small" disabled={disabled || busy}
        onClick={() => setRevision(n => n + 1)}>{text('refresh')}</button></>}
    {value?.editable && <>
      <label><input type="checkbox" checked={choice} disabled={disabled || busy}
        onChange={e => {setChoice(e.target.checked); setSaved(false);}}/> {text('auto')}</label>
      <p className="participant-consent-help">{text(value.offer?.state === 'offered' ? 'offered' : value.allow_auto_confirm ? 'allowed' : 'offers')}</p>
      <button type="button" className="button button-small" disabled={disabled || busy || choice === value.auto_confirm}
        onClick={save}>{text('save')}</button>
    </>}
    {saved && <p role="status">{text('saved')}</p>}
  </section>;
}
