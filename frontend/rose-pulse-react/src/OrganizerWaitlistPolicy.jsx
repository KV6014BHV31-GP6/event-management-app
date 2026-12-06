import React, {useEffect, useState} from 'react';
import {locale} from './i18n/index.js';
import {waitlistRequest} from './waitlist-api.js';

const copy = {
  en: {title:'Waitlist allocation policy', read:'Read policy', loading:'Reading policy…', offer:'Offer and hold', auto:'Allow automatic confirmation', description:'The next eligible person is selected in queue order. Automatic confirmation only applies when that person has also opted in; otherwise an offer is held for their response.', minutes:'Offer hold (minutes)', save:'Save policy', saved:'Policy saved and read from the server.', closed:'This event policy can no longer be changed.', error:'Policy could not be verified. Read it again before making changes.', choose:'Choose policy'},
  ms: {title:'Dasar peruntukan senarai menunggu', read:'Baca dasar', loading:'Membaca dasar…', offer:'Tawaran dan pegangan', auto:'Benarkan pengesahan automatik', description:'Orang layak seterusnya dipilih mengikut turutan. Pengesahan automatik hanya berlaku jika orang itu juga telah bersetuju; jika tidak, tawaran dipegang untuk respons mereka.', minutes:'Tempoh pegangan tawaran (minit)', save:'Simpan dasar', saved:'Dasar disimpan dan dibaca daripada pelayan.', closed:'Dasar acara ini tidak lagi boleh diubah.', error:'Dasar tidak dapat disahkan. Baca semula sebelum membuat perubahan.', choose:'Pilih dasar'}
};
export default function OrganizerWaitlistPolicy({runtime, user, eventId}) {
  const t = copy[locale().startsWith('ms') ? 'ms' : 'en'];
  const [policy,setPolicy] = useState(null), [choice,setChoice] = useState(''), [busy,setBusy] = useState(false), [notice,setNotice] = useState('');
  useEffect(() => { setPolicy(null); setChoice(''); setNotice(''); }, [eventId, user?.id]);
  const read = async () => {
    setBusy(true); setNotice('');
    try {
      const value = await waitlistRequest(runtime,user,'/events/'+eventId);
      if (typeof value.allow_auto_confirm !== 'boolean' || !Number.isInteger(value.version) || typeof value.editable !== 'boolean' || !Number.isInteger(value.offer_minutes)) throw new Error();
      setPolicy(value); setChoice(value.allow_auto_confirm ? 'auto' : 'offer');
    } catch { setPolicy(null); setNotice(t.error); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!policy || busy) return;
    setBusy(true); setNotice('');
    try {
      const value = await waitlistRequest(runtime,user,'/events/'+eventId,{allow_auto_confirm:choice === 'auto', expected_version:policy.version});
      if (typeof value.allow_auto_confirm !== 'boolean' || !Number.isInteger(value.version) || typeof value.editable !== 'boolean' || !Number.isInteger(value.offer_minutes)) throw new Error();
      setPolicy(value); setChoice(value.allow_auto_confirm ? 'auto' : 'offer'); setNotice(t.saved);
    } catch { setPolicy(null); setNotice(t.error); } finally { setBusy(false); }
  };
  return <details className="journey-section"><summary>{t.title}</summary><p>{t.description}</p>
    <button type="button" className="button button-quiet" onClick={read} disabled={busy}>{busy ? t.loading : t.read}</button>
    {notice && <p role="status">{notice}</p>}
    {policy && <><p>{t.minutes}: {policy.offer_minutes}</p>{!policy.editable && <p>{t.closed}</p>}
      <label>{t.choose}<select value={choice} disabled={busy || !policy.editable} onChange={e=>setChoice(e.target.value)}><option value="offer">{t.offer}</option><option value="auto">{t.auto}</option></select></label>
      <button type="button" className="button button-small" disabled={busy || !policy.editable || (choice === 'auto') === policy.allow_auto_confirm} onClick={save}>{t.save}</button></>}
  </details>;
}
