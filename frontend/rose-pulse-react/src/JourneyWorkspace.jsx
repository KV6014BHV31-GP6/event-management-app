import { RegistrationGroups, storedIncomeLabel } from './RegistrationGroups.jsx';
import {downloadApprovedFlyer, flyerSchedule} from "./flyer.js";
import AttendanceWorkspace from "./AttendanceWorkspace.jsx";
import {createAttendanceStore} from "./offline/attendance.js";
import React, { useMemo, useState, useRef, useCallback, useEffect, useId } from 'react';
import { tr,locale } from './i18n/index.js';
import { createJourneyClient, offerDecision } from './journey-api.js';
import { minimumRegistrationPayload } from './minimum-registration.js';
import { FilePicker, PrivateDocuments } from './FilePicker.jsx';
import ApplicationSuccess from './ApplicationSuccess.jsx';
import { eventPresentation, publicDiscovery, readDiscovery } from './event-discovery.js';
import { ApplicationOptions, ApplicationSummary, ParticipantFields, applicationSources } from './ApplicationFields.jsx';
const utc = value => value ? new Date(value).toISOString() : value;
const localInput=value=>{const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const field = (name, label, type = 'text', extra = {}) => ({
  name,
  label,
  type,
  ...extra
});
function Fields({
  fields
}) {
  return fields.map(f => <label key={f.name}>{tr(f.label)}{f.type === 'textarea' ? <textarea name={f.name} required={f.required !== false} defaultValue={f.value || ''} /> : f.options ? <select name={f.name} defaultValue={f.value || f.options[0]}>{f.options.map(v => <option key={v} value={v}>{tr(v)}</option>)}</select> : <input name={f.name} type={f.type} required={f.required !== false} defaultValue={f.value ?? ''} min={f.min} max={f.max} autoComplete={f.type === 'password' ? 'new-password' : 'off'} />}</label>);
}
function ActionForm({
  title,
  fields = [],
  submit,
  busy,
  button = title,
  children
}) {
  return <form aria-label={tr(title)} className="journey-form" onSubmit={e => {
    e.preventDefault();
    if (!busy) submit(Object.fromEntries(new FormData(e.currentTarget)), e.currentTarget);
  }}><h3>{tr(title)}</h3><Fields fields={fields} />{children}<button className="button button-small" disabled={busy}>{tr(button)}</button></form>;
}
const applicationFields = [field('first_name', 'First name'), field('last_name', 'Last name'), field('gender', 'Gender', 'text', {
  options: ['male', 'female']
}), field('phone', 'Phone'), field('national_id', 'National ID')];
const appCopy = v => minimumRegistrationPayload(v);
const notificationState = message => message.delivery_status || message.state;
function notificationStatus(message) {
  switch (notificationState(message)) {
    case 'dry_run':
    case 'demo_recorded': return tr('Internal simulation — no external delivery');
    case 'pending': return tr('Notification scheduled');
    case 'processing': return tr('Notification processing');
    case 'accepted': return tr('Provider accepted — delivery not confirmed');
    case 'delivered': return tr('Delivery confirmed by provider');
    case 'failed': return tr('Notification failed');
    case 'unknown': return tr('Delivery unknown — reconcile the original task');
    case 'cancelled': return tr('Notification cancelled');
    case 'expired': return tr('Notification expired');
    default: return tr('Notification status unavailable');
  }
}
export default function JourneyWorkspace(props) {
  return <JourneySession key={`${props.auth.user?.id || props.auth.offlineActor?.id || 'guest'}:${props.auth.revision}:${props.initialEvent}:${props.initialRef}:${props.initialRegistration}:${props.initialGuestLookup}`} {...props} />;
}
function JourneySession({
  runtime,
  auth,
  initialEvent = '',
  initialRef = '',
  initialRegistration = '',
  initialPublicEvent = null,
  initialGuestLookup = false,
  openEventWorkspace = false,
  navigate
}) {
  const [eventId, setEventId] = useState(initialEvent),
    [loaded, setLoaded] = useState({publicEvent:initialPublicEvent}),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [registrationId, setRegistrationId] = useState(initialRegistration),
    [attendanceBlocked,setAttendanceBlocked]=useState(true);
  const [grant, setGrant] = useState(null),
    [challenge, setChallenge] = useState(null),
    [demoCode, setDemoCode] = useState(''),
    [readingGuest, setReadingGuest] = useState(false),
    [files, setFiles] = useState([]),
    [filesBlocked, setFilesBlocked] = useState(false),
    [applicationFiles, setApplicationFiles] = useState([]),
    [correctionFiles, setCorrectionFiles] = useState([]),
    [attachmentBlocked, setAttachmentBlocked] = useState(false),
    [correctionBlocked, setCorrectionBlocked] = useState(false),[editFiles,setEditFiles]=useState([]),[editBlocked,setEditBlocked]=useState(false);
  const [applicationAttention, setApplicationAttention] = useState(null);
  const [applicationModal, setApplicationModal] = useState(false);
  const [applicationForm, setApplicationForm] = useState(0);
  const registrationDetails = useRef(null);
  const attendanceSection = useRef(null);
  const outreachDetails = useRef(null);
  const applicationPicker = useRef(null);
  const guestAccess = useRef(null);
  const receiptRef = useRef(null);
  const errorRef = useRef(null);
  const receiptId = useId();
  const lock = useRef(false),
    active = useRef(true),
    recordEpoch = useRef(0),
    actorId = auth.user?.id || auth.offlineActor?.id || 'guest';
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!active.current || applicationModal || applicationAttention?.epoch !== recordEpoch.current) return;
    errorRef.current?.focus({preventScroll: true});
    errorRef.current?.scrollIntoView?.({block: 'center'});
  }, [applicationAttention]);
  const guestAllowed=!auth.user&&!auth.hasToken&&!auth.identityBlocked&&!auth.checking;
  const guestReference = guestAllowed && grant?.registration_id === registrationId ? registrationId : null;
  const client = useMemo(() => createJourneyClient({
    guestReference,
    authorize: fn => (auth.user||auth.offlineActor) ? runtime.withVerifiedAccount((token,actor)=>{if(actor?.id!==(auth.user?.id||auth.offlineActor?.id))throw new Error('The selected account or record changed.');return fn(token,actor);}) : guestAllowed ? fn(null, {id:'guest'}) : Promise.reject(new Error('Verify your account or explicitly log out before Guest access.')),
    guestHeaders: path => grant && !path.startsWith('/guest-access/') ? {
      'X-Guest-Grant': grant.grant_token
    } : {}
  }), [runtime, auth.user?.id, auth.offlineActor?.id, auth.revision, guestAllowed, grant, guestReference]);
  const registration = (!guestAllowed || guestReference) && loaded.registration?.registration?.id === registrationId
    ? loaded.registration : null;
  const guestWriteAllowed = path => {
    if (!guestAllowed) return true;
    if (path.startsWith('/registrations/')) return !!guestReference && path.startsWith('/registrations/' + guestReference + '/');
    if (path.startsWith('/offers/')) return registration?.offer?.state === 'offered' &&
      registration.offer.id === offerDecision(path)?.[1];
    return true;
  };
  const guestReceiptAllowed = row => guestAllowed && offerDecision(row.path)
    ? !!guestReference && row.guest_registration_id === guestReference
    : guestWriteAllowed(row.path);
  const staffActor=auth.user||auth.offlineActor;
  const owner = staffActor?.role === 'organizer',
    staff = owner || staffActor?.role === 'leader';
  const referral = loaded.referral?.event_public_id === eventId && loaded.referral?.active === true
    ? loaded.referral : null;
  const root = `/events/${eventId}`;
  const eventVersion = loaded.event?.workflow?.version;
  useEffect(()=>{if(staff||!eventId||!runtime.api?.getEvent)return;let current=true;runtime.api.getEvent(eventId).then(value=>{if(current&&active.current)setLoaded(old=>({...old,publicEvent:eventPresentation(value)}));}).catch(e=>{if(current&&active.current)setError(e.message);});return()=>{current=false;};},[runtime,staff,eventId]);
  useEffect(() => {
    if (!initialRef) return;
    let currentRequest = true;
    setLoaded(previous => ({...previous, referral: null}));
    client.publicGet('/referrals/' + encodeURIComponent(initialRef)).then(value => {
      if (!currentRequest) return;
      if (value.active !== true || value.attribution_kind !== 'leader_referral' ||
          !value.leader_display_name || value.event_public_id !== eventId)
        throw new Error('This referral is inactive or does not match this event.');
      setLoaded(previous => ({...previous, referral: value}));
    }).catch(error => {
      if (currentRequest) setError(error.message);
    });
    return () => { currentRequest = false; };
  }, [client, initialRef, eventId]);
  const run = async (fn, {focusApplicationResult = false} = {}) => {
    const operationEpoch=recordEpoch.current;
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    let failed = false;
    try {
      await fn();
    } catch (e) {
      failed = true;
      if (active.current && operationEpoch===recordEpoch.current) setError(e.message);
    } finally {
      lock.current = false;
      if (active.current) {
        setBusy(false);
        if (focusApplicationResult && failed && operationEpoch === recordEpoch.current) {
          setApplicationAttention({epoch: operationEpoch});
        }
      }
    }
  };
  const read = async (key, path, epoch = recordEpoch.current) => {
    if(!active.current||epoch!==recordEpoch.current)throw new Error("The selected account or record changed.");
    const data = await client.get(path);
    if (!active.current || epoch !== recordEpoch.current) throw new Error('The selected account or record changed.');
    if (key === 'event' && (!data.event || !data.workflow))
      throw new Error('The event details could not be verified.');
    if (key === 'registration' && (path !== '/registrations/' + registrationId ||
        data?.registration?.id !== registrationId || (guestAllowed && guestReference !== registrationId)))
      throw new Error('The registration details could not be verified.');
    setLoaded(old => ({
      ...old,
      [key]: data
    }));
    return data;
  };
  const mutate = (path, data, version) => {
    const isApplication = path.endsWith('/applications');
    if (!guestWriteAllowed(path)) return;
    return run(async () => {
      const mutationEpoch=recordEpoch.current;
      const targetRegistration=registrationId;
      if (isApplication && client.pending(actorId).some((row) => row.path === path))
        throw new Error('This action has an unresolved reference. Reconcile it first.');
      const prepared = typeof data === 'function' ? await data() : data;
      if (prepared === null || !active.current || mutationEpoch !== recordEpoch.current) return;
      const receipt = await client.mutate(path, isApplication ? prepared.payload : prepared, version);
      if (!active.current || mutationEpoch!==recordEpoch.current) return;
      if (isApplication) {
        setRegistrationId(receipt.effects.registration_id);
        setLoaded(old => ({...old, applicationReceipt: {...receipt.effects, files: prepared.files}}));
        setApplicationModal(true);
      }
      if (path === root + '/outreach') {
        setMessage(tr('Outreach report saved.'));
        try {
          await read('outreach', path, mutationEpoch);
        } catch {
          if (active.current && mutationEpoch === recordEpoch.current)
            setError('The outreach list could not be refreshed. Use Read outreach reports to try again.');
        }
        return;
      }
      setMessage(tr('Saved by server. Current information has been read again.'));
      if (eventId && staff) await read('event', root, mutationEpoch);
      if (eventId && owner && (path.startsWith('/registrations/') || path.startsWith('/offers/') || path.includes('/offers/')))
        await read('stats', root + '/stats', mutationEpoch);
      if (path.includes('/promotion')) await read('promotion', root + '/promotion', mutationEpoch);
      if (path.startsWith('/registrations/') || path.startsWith('/offers/')) await read('registration', '/registrations/' + targetRegistration, mutationEpoch);
      if (path.startsWith('/accounts')) await read('accounts', '/accounts', mutationEpoch);
    }, {focusApplicationResult: isApplication});
  };
  async function loadRegistrationOptions() {
    const data = await runtime.withVerifiedAccount(token =>
      owner ? runtime.api.getOrganizerRegistrations(token) : runtime.api.getMyRegistrations(token));
    if (active.current) setLoaded(previous => ({...previous, registrationOptions: data}));
  }
  const loadEvent = () => run(() => read('event', root));
  const openSelectedEvent = () => run(async () => {
    await read('event', root);
    if (owner) await Promise.all([read('stats', root + '/stats'), loadRegistrationOptions()]);
    else {
      await read('leaders', root + '/leaders');
      await Promise.all([read('promotion', root + '/promotion'), read('outreach', root + '/outreach')]);
    }
  });
  const loadEventOptions = () => run(async () => {
    const options = {page: 1, pageSize: 24};
    const events = owner
      ? (await runtime.withVerifiedAccount((token, actor) => runtime.api.getOrganizerEvents(token, options, actor))).data
      : publicDiscovery((await readDiscovery(runtime.api, options)).records);
    if (active.current) setLoaded(old => ({...old, eventOptions: events}));
  });
  useEffect(() => {
    if (!openEventWorkspace || !auth.user || !staff || initialRegistration) return;
    if (eventId) openSelectedEvent();
    else if (!owner) loadEventOptions();
  }, [eventId, initialRegistration, auth.user?.id, openEventWorkspace]);
  const refreshRegistration = async () => {
    const path = '/registrations/' + registrationId;
    if (!guestAllowed) return run(() => read('registration', path));
    if (!guestReference || readingGuest || lock.current) return;
    const epoch = recordEpoch.current;
    setReadingGuest(true);
    setError('');
    try {
      await read('registration', path, epoch);
    } catch (error) {
      if (active.current && epoch === recordEpoch.current) setError(error.message);
    } finally {
      if (active.current && epoch === recordEpoch.current) setReadingGuest(false);
    }
  };
  useEffect(() => {
    if (initialRegistration && auth.user?.role === 'organizer') refreshRegistration();
  }, [initialRegistration]);

  const current = loaded.event;
  const applicationEvent = loaded.publicEvent || current?.event ||
    loaded.eventOptions?.find(event => event.public_id === eventId);
  const dismissApplication = () => {
    setApplicationModal(false);
    receiptRef.current?.focus();
  };
  const viewApplication = () => {
    setApplicationModal(false);
    if (auth.user?.role === 'user') {
      navigate('registrations');
      return;
    }
    const details = guestAllowed ? guestAccess.current : registrationDetails.current;
    if (details) {
      details.open = true;
      details.querySelector('summary')?.focus();
    }
  };
  const recoverOperation = (row, replay = false) => {
    if (row && (!guestReceiptAllowed(row) || (replay && !guestWriteAllowed(row.path)))) return;
    if (!row && !guestReference) return;
    const guestOffer = guestAllowed && (!row || offerDecision(row.path));
    return run(async () => {
      const epoch = recordEpoch.current;
      const operationId = row?.body.operation_id;
      let recovered;
      try {
        recovered = await (!row ? client.reconcileLegacyGuestOffers() :
          replay ? client.replayExact(operationId) : client.reconcile(operationId));
      } catch (error) {
        if (!guestOffer || replay) throw error;
        throw new Error(row
          ? 'The original offer receipt could not be verified. The saved request is still pending.'
          : 'No saved offer receipt could be verified for this booking.');
      }
      if (!active.current || epoch !== recordEpoch.current) return;
      if (!guestOffer && recovered.effects?.registration_id) {
        setRegistrationId(recovered.effects.registration_id);
        if (row.path === root + '/applications')
          setLoaded(old => ({...old, applicationReceipt: {...recovered.effects, historical: true}}));
      }
      setMessage(tr(replay
        ? 'Original immutable action recovered. Read the current record.'
        : 'Original receipt recovered. Read the current resource.'));
    });
  };
  const promotionRaw = loaded.promotion;
  const ownAssignment=loaded.leaders?.leaders.find(row=>row.leader_id===auth.user?.id&&row.active);
  const publicLink=auth.user?.role==='leader'?ownAssignment?.public_url:promotionRaw?.public_url;
  let absolutePublicLink='';try{if(publicLink){const u=new URL(publicLink,location.origin);absolutePublicLink=new URL(u.pathname+u.search+u.hash,location.origin).href;}}catch{}
  const promotion=promotionRaw?{...promotionRaw,public_url:absolutePublicLink}:null;
  const onFiles = useCallback(v => setFiles(v), []),
    onBlocked = useCallback(v => setFilesBlocked(v), []);
  const editFilesChanged=useCallback(setEditFiles,[]),editBlockedChanged=useCallback(setEditBlocked,[]);
  const applicationChanged = useCallback(setApplicationFiles, []),
    correctionChanged = useCallback(setCorrectionFiles, []),
    attachmentChanged = useCallback(setAttachmentBlocked, []);
  const pending = (() => {
    try {
      return client.pending(actorId).filter(row => guestReceiptAllowed(row) &&
        (!initialRegistration || row.path.startsWith(`/registrations/${initialRegistration}/`)));
    } catch {
      return [];
    }
  })();
  const pendingOperations = !!pending.length && (
   <section className="notice">
     <h2>{tr('Unknown operations — reconcile before another send')}</h2>
     {pending.map(row => (
       <div key={row.body.operation_id}>
         <p>{row.path} · {row.body.operation_id}</p>
         <button disabled={busy} className="button button-small" onClick={() => recoverOperation(row)}>{tr('Reconcile')}</button>
         {row.missing_receipts >= 2 && !row.sensitive && !row.immutable_conflict && guestWriteAllowed(row.path) && (
           <button className="button button-quiet button-small" disabled={busy} onClick={() => recoverOperation(row, true)}>
             {tr('Retry exact saved action')}
           </button>
         )}
       </div>
     ))}
   </section>
 );
  const registrationReview = (
    <details className="journey-section" id={receiptId + "-review"} ref={registrationDetails} open={initialRegistration || grant ? true : undefined}><summary>{tr('Registration review and booking')}</summary>{!initialRegistration && (auth.user ? <><button className="button button-quiet" disabled={busy} onClick={() => run(loadRegistrationOptions)}>{tr('Choose a registration')}</button><label>{tr('Participant')}<select value={registrationId} disabled={busy} onChange={e => {
            recordEpoch.current++;
            setError('');setMessage('');
            setCorrectionFiles([]);
            setCorrectionBlocked(false);
            setRegistrationId(e.target.value);
            setLoaded(old => ({
              ...old,
              registration: null
            }));
          }}><option value="">{tr('Select registration')}</option>{registrationId && !loaded.registrationOptions?.some(r => r.id === registrationId) && <option value={registrationId}>{tr('Selected registration')}</option>}{loaded.registrationOptions?.filter(r => !current || r.event_id === current.event.id).map(r => <option value={r.id} key={r.id}>{r.first_name} {r.last_name} · {tr(r.status)}</option>)}</select></label></> : <p>{tr('Use Demo OTP below to access your booking.')}</p>)}<button className="button button-quiet" disabled={busy || readingGuest || !registrationId || (guestAllowed && !guestReference)} onClick={refreshRegistration}>{tr('Read registration')}</button>{guestReference && (
      <button className="button button-quiet" disabled={busy} onClick={() => recoverOperation(null)}>
        {tr('Check saved offer receipts')}
      </button>
    )}{registration && <><h3>{registration.registration.first_name} {registration.registration.last_name}</h3><p>{tr('Application reference')}: {registration.registration.id}</p><p>{tr('Income group (optional)')}: {storedIncomeLabel(registration.registration)}</p><p>{tr('Booking')}: <strong>{tr(registration.booking_state)}</strong></p><p>{tr('Review')}: {tr(registration.review.state)} · {registration.review.reason}</p>{registration.offer && <p>{tr('Offer expires')}: {registration.offer.expires_at}</p>}<PrivateDocuments runtime={runtime} recordId={registrationId} files={registration.registration.supporting_documents || []} />{owner && registration.allowed_actions?.some(a => ['approve', 'reject', 'request_correction'].includes(a)) && <ActionForm title="Review application" busy={busy} fields={[field('decision', 'Decision', 'text', {
          options: ['approve', 'reject', 'request_correction'].filter(a => registration.allowed_actions.includes(a))
        }), field('reason', 'Review reason', 'textarea', {
          required: false
        })]} submit={v => mutate('/registrations/' + registrationId + '/review', v, registration.version)} />}{registration.allowed_actions?.includes('correct') && <ActionForm title="Submit correction" busy={busy || correctionBlocked} fields={[field('phone', 'Corrected phone', 'text', {
          required: false
        }), field('note', 'Correction note', 'textarea')]} submit={v => mutate('/registrations/' + registrationId + '/correction', {
          ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)),
          ...(correctionFiles.length ? {
            file_ids: correctionFiles.map(f => f.id)
          } : {})
        }, registration.version)}>{auth.user && <FilePicker runtime={runtime} key={registrationId} purpose="supporting_document" onChange={correctionChanged} onBlocked={setCorrectionBlocked} disabled={busy} />}</ActionForm>} {registration.allowed_actions?.includes('cancel') && <ActionForm title="Cancel booking" busy={busy} fields={[field('reason', 'Cancellation reason', 'textarea')]} submit={v => mutate('/registrations/' + registrationId + '/cancel', v, registration.version)} />} {!owner && registration.offer?.state === 'offered' && <div className="form-actions"><button className="button" disabled={busy || !registration.allowed_actions?.includes('accept_offer')} onClick={() => mutate('/offers/' + registration.offer.id + '/accept', {}, registration.offer.version)}>{tr('Accept held offer')}</button><button className="button button-quiet" disabled={busy || !registration.allowed_actions?.includes('decline_offer')} onClick={() => mutate('/offers/' + registration.offer.id + '/decline', {}, registration.offer.version)}>{tr('Decline offer')}</button></div>}</>}</details>
  );
  if (initialRegistration) {
    return (
      <div className="journey-workspace">
        <div className="page-heading">
          <h1>{tr('Review application')}</h1>
          <button type="button" className="button button-quiet" onClick={() => navigate('manage')}>
            {tr('Manage registrations')}
          </button>
        </div>
        {message && <p className="notice" role="status">{message}</p>}
        {error && <p className="notice notice-error" role="alert">{tr(error)}</p>}
        {pendingOperations}
        {registrationReview}
      </div>
    );
  }
  const outreachPanel = <details className="journey-section" ref={outreachDetails} open={owner ? undefined : true}><summary>{tr('Promotion and outreach')}</summary><button className="button button-quiet" disabled={busy} onClick={() => run(async()=>{await read('promotion',root+'/promotion');if(auth.user?.role==='leader')await read('leaders',root+'/leaders');})}>{tr('Read promotion')}</button><p>{tr('DEMO_TEMPLATE — editable text requires Organizer approval. WhatsApp sharing is manual.')}</p>{promotion && <><p>{tr('Status')}: {tr(promotion.state)} · {tr(promotion.paused?'Promotion paused':'Promotion active')}</p>{owner&&<button className="button button-quiet" disabled={busy} onClick={()=>mutate(root+'/promotion/pause',{paused:!promotion.paused},promotion.version)}>{tr(promotion.paused?'Resume promotion':'Pause promotion')}</button>}{owner && <button className="button" disabled={busy || promotion.state === 'approved'} onClick={() => mutate(root + '/promotion/approve', {}, promotion.version)}>{tr('Approve exact promotion text')}</button>}{promotion.state === 'approved' && !promotion.paused && !!promotion.public_url && <article className="approved-flyer">{location.protocol !== 'https:' && <p>{tr('This local link works on this device only.')}</p>}<h2>{promotion.flyer_data?.title}</h2><p>{promotion.approved_text}</p><p>{promotion.flyer_data?.location} · {flyerSchedule(promotion.flyer_data)}</p><a href={promotion.public_url}>{tr('Public event link')}</a><p className="flyer-print-url">{promotion.public_url}</p><div className="form-actions"><button className="button" onClick={()=>run(async()=>downloadApprovedFlyer(promotion))}>{tr('Download flyer')}</button><button className="button button-quiet" onClick={() => window.print()}>{tr('Print flyer')}</button><a className="button flyer-share" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(promotion.approved_text + '\n' + promotion.public_url)}`}>{tr('Share on WhatsApp')}</a><button className="text-button" onClick={() => run(async () => {
              await navigator.clipboard.writeText(promotion.approved_text + '\n' + promotion.public_url);
              setMessage(tr('Approved text copied.'));
            })}>{tr('Copy approved text')}</button></div></article>}</>}<details><summary>{tr('Edit promotion draft')}</summary><ActionForm key={promotion?.version} title="Save promotion draft" busy={busy} fields={[field('text', 'Promotion text', 'textarea', {
        value: promotion?.text || ''
      })]} submit={v => mutate(root + '/promotion', v, promotion?.version ?? 0)} /></details>{auth.user?.role === 'leader' && <ActionForm title="Report outreach" busy={busy} fields={[field('channel', 'Channel', 'text', {
        options: ['flyer', 'whatsapp_manual', 'community_visit']
      }), field('reported_at', 'Reported at', 'datetime-local'), field('quantity', 'Self-reported quantity', 'number', {
        min: 0
      }), field('notes', 'Notes', 'textarea')]} submit={v => mutate(root + '/outreach', {
        ...v,
        reported_at: utc(v.reported_at),
        quantity: +v.quantity
      })} />}<button className="button button-quiet" disabled={busy} onClick={() => run(() => read('outreach', root + '/outreach'))}>{tr('Read outreach reports')}</button>{loaded.outreach?.reports.length === 0 && <p>{tr('No outreach reports yet.')}</p>}{loaded.outreach?.reports.map(report => <article className="journey-message" key={report.id}><p>{tr(report.channel)} · {report.quantity} · {report.reported_at}</p><p>{report.notes}</p></article>)}</details>;
  const guestLookup = <details className="journey-section" ref={guestAccess} open={initialGuestLookup || undefined}><summary>{tr('Guest booking access — DEMO OTP')}</summary><p>{tr('Simulated local delivery. This does not verify real phone ownership. Codes and grants stay in page memory.')}</p><ActionForm key={loaded.applicationReceipt?.registration_id || ""} title="Request Demo OTP" busy={busy} fields={[field('registration_id', 'Registration reference', 'text', {
        value: registrationId
      }), field('phone', 'Phone')]} submit={v => {
        if (lock.current) return;
        const epoch = ++recordEpoch.current;
        setGrant(null);
        setChallenge(null);
        setDemoCode('');
        setReadingGuest(false);
        setCorrectionFiles([]);
        setCorrectionBlocked(false);
        setLoaded(old => ({...old, registration: null}));
        setRegistrationId(v.registration_id);
        return run(async () => {
          const value = await client.publicPost('/guest-access/challenges', {...v, purpose: 'manage_booking'});
          if (!active.current || epoch !== recordEpoch.current) return;
          setChallenge({...value, reference: v.registration_id});
          setMessage(tr('Demo challenge created.'));
        });
      }} />{challenge && <><button className="button button-quiet" disabled={busy} onClick={() => run(async () => {
          const v = await client.publicGet('/guest-access/challenges/' + challenge.challenge_id + '/demo-message', {
            headers: {
              'X-Demo-Challenge': challenge.demo_access_token
            }
          });
          setDemoCode(v.code);
        })}>{tr('Show simulated message')}</button>{demoCode && <p role="status">{tr("Verification code")}: {demoCode}</p>}<ActionForm title="Verify Demo OTP" busy={busy} fields={[field('code', 'Demo OTP')]} submit={(v, form) => run(async () => {
          const epoch = recordEpoch.current;
          const value = await client.publicPost('/guest-access/challenges/' + challenge.challenge_id + '/verify', v, {
            'X-Demo-Challenge': challenge.demo_access_token
          });
          if (!active.current || epoch !== recordEpoch.current) return;
          if (value.registration_id !== challenge.reference || value.registration_id !== registrationId ||
              !value.grant_token) throw new Error('The registration details could not be verified.');
          setGrant(value);
          setChallenge(null);
          setDemoCode('');
          form.reset();
          setMessage(tr('Scoped guest access granted for this registration only.'));
        })} /></>}</details>;
  if (initialGuestLookup && guestAllowed) {
    return <div className="journey-workspace">
      <h1>{tr('Check my application')}</h1>
      {message && <p className="notice" role="status">{message}</p>}
      {error && <p className="notice notice-error" role="alert">{tr(error)}</p>}
      {guestLookup}
      {guestReference && registrationReview}
      {pendingOperations}
    </div>;
  }
  return <div className="journey-workspace"><div className="page-heading"><div><p className="eyebrow">ROSE · PULSE</p><h1>{tr(owner?'Manage registrations':staff?'Leader event workspace':'Apply for this event')}</h1>{staff && <p>{tr(owner ? 'Review applications and see the places held for this event.' : 'Choose an assigned event to share approved materials and report outreach.')}</p>}</div><button className="button button-quiet" onClick={() => navigate('events')}>{tr('Browse events')}</button></div>
 {staff && <nav className="form-actions journey-task-actions" aria-label={tr('Applications & check-in')}>
   {owner && <button className="button button-quiet" aria-controls={receiptId + '-review'} onClick={() => {
     const section = registrationDetails.current;
     if (!section) return;
     section.open = true;
     section.querySelector('summary')?.focus({preventScroll:true});
     section.scrollIntoView?.({block:'start'});
   }}>{tr('Review applications')}</button>}
   {!owner && eventId && <button className="button" onClick={() => {
     if (!outreachDetails.current) return;
     outreachDetails.current.open = true;
     outreachDetails.current.querySelector('summary')?.focus();
   }}>{tr('Open outreach materials')}</button>}
   {!owner && <button className="button button-quiet" onClick={() => navigate('offline', {event: eventId})}>{tr('Offline drafts')}</button>}
   {current && <button className="button button-quiet" aria-controls={receiptId + '-attendance'} onClick={() => {
     attendanceSection.current?.focus({preventScroll:true});
     attendanceSection.current?.scrollIntoView?.({block:'start'});
   }}>{tr('Check in')}</button>}
 </nav>}
 <div aria-live="polite">
   {message && <p className="notice">{message}</p>}
   {loaded.applicationReceipt && <section className="notice" ref={receiptRef} tabIndex={-1}
     aria-labelledby={receiptId + '-title'} aria-describedby={receiptId + '-reference ' + receiptId + '-scope'}>
     <h2 id={receiptId + '-title'}>{tr(loaded.applicationReceipt.historical
       ? 'Original application receipt' : 'Application recorded — pending review')}</h2>
     <p id={receiptId + '-reference'}>{tr('Keep your application reference')}: <strong>{loaded.applicationReceipt.registration_id}</strong></p>
     <p id={receiptId + '-scope'}>{tr(loaded.applicationReceipt.historical
       ? 'This receipt records the original submission. Read the application for its current status.'
       : 'An application does not confirm a place.')}</p>
     {guestAllowed && <p>{tr('Keep your reference. After a refresh, enter it in Guest booking access to read the current application.')}</p>}
   </section>}
   {error && <p className="notice notice-error" role="alert" ref={errorRef} tabIndex={-1}>{tr(error)}</p>}
 </div>
 {applicationModal && loaded.applicationReceipt && applicationEvent && (
   <ApplicationSuccess
     eventTitle={applicationEvent.title}
     reference={loaded.applicationReceipt.registration_id}
     runtime={auth.user ? runtime : undefined}
     nextLabel={guestAllowed ? "Check my application" : auth.user?.role === "user" ? "My registrations" : "View application"}
     files={loaded.applicationReceipt.files}
     onDismiss={dismissApplication}
     onView={viewApplication}
     onDone={() => { setApplicationModal(false); navigate('event', {event: eventId}); }}
   />
 )}
 {pendingOperations}
 <section className="journey-section">{(staff || !loaded.publicEvent) && <h2>{tr('Selected event')}</h2>}{!staff && loaded.publicEvent && <PublicEventContext event={loaded.publicEvent}/>} {(staff||!eventId)&&<><button className="button button-quiet" disabled={busy} onClick={loadEventOptions}>{tr('Choose an event')}</button><label>{tr('Event')}<select value={eventId} disabled={busy} onChange={e => {
          const selectedEvent = e.target.value;
          recordEpoch.current++;
          if (selectedEvent) {
            const destination = auth.user?.role === 'organizer' ? 'operations'
              : auth.user?.role === 'leader' ? 'leader' : 'apply';
            navigate(destination, {event: selectedEvent});
          }
          setEventId(selectedEvent);
          setApplicationFiles([]);setCorrectionFiles([]);
          setLoaded(old => ({
            eventOptions: old.eventOptions
          }));
          setGrant(null);
          setChallenge(null);
          setDemoCode('');
        }}><option value="">{tr('Select event')}</option>{eventId && !loaded.eventOptions?.some(e => e.public_id === eventId) && <option value={eventId}>{current?.event.title || loaded.publicEvent?.title || tr('Selected event')}</option>}{loaded.eventOptions?.map(e => <option value={e.public_id} key={e.public_id}>{e.title}</option>)}</select></label></>}{staff && <button className="button" disabled={busy || !eventId} onClick={openEventWorkspace ? openSelectedEvent : loadEvent}>{tr('Read current event')}</button>}{current && <><h3>{current.event.title}</h3><p>{tr('Workflow')}: {tr(current.workflow.state)}</p><p>{current.event.location} · {new Intl.DateTimeFormat(locale(), {dateStyle:'medium',timeStyle:'short',timeZone:current.workflow.timezone || 'Asia/Kuala_Lumpur'}).format(new Date(current.event.start_time))}</p><button className="text-button" onClick={() => navigate('event', {
          event: eventId
        })}>{tr('View public event')}</button></>}</section>
 {!owner && staff && current && outreachPanel}
 {!owner && staff && !eventId && <p>{tr('Choose an event assigned to you to open outreach and check-in.')}</p>}
 {owner && eventId && openEventWorkspace && <>
   <section className="journey-section">
     <h2>{tr('Applications and places')}</h2>
     {loaded.stats ? <dl className="capacity-overview">
       {[
         ['Pending', loaded.stats.counts.pending],
         ['Approved', loaded.stats.counts.approved],
         ['Waiting', loaded.stats.counts.waiting],
         ['Offer holds', loaded.stats.counts.offer_holds],
         ['Available', loaded.stats.quota.online.available + loaded.stats.quota.offline.available],
       ].map(([label, count]) => <div key={label}><dt>{tr(label)}</dt><dd>{count}</dd></div>)}
     </dl> : <p role="status">{tr(busy ? 'Reading event capacity…' : 'Current availability is unavailable.')}</p>}
   </section>
   {registrationReview}
 </>}
 {staff&&eventId&&current&&<div ref={attendanceSection} tabIndex={-1} id={receiptId + "-attendance"}><AttendanceWorkspace key={staffActor.id+eventId} runtime={runtime} client={client} actor={staffActor} eventId={eventId} onError={setError} onQueueState={setAttendanceBlocked}/></div>}
 {owner && <details className="journey-section"><summary>{tr('Create managed event')}</summary><ActionForm title="Create draft" busy={busy || filesBlocked} fields={[field('title', 'Event title'), field('overview', 'Overview', 'textarea'), field('location', 'Location'), field('start_time', 'Start', 'datetime-local'), field('end_time', 'End', 'datetime-local'), field('online_quota', 'Online quota', 'number', {
        value: 10,
        min: 0
      }), field('offline_quota', 'Offline quota', 'number', {
        value: 5,
        min: 0
      }), field('timezone', 'Timezone', 'text', {
        value: 'Asia/Kuala_Lumpur'
      }), field('registration_opens_at', 'Registration opens', 'datetime-local'), field('registration_closes_at', 'Registration closes', 'datetime-local'), field('checkin_opens_at', 'Check-in opens', 'datetime-local'), field('checkin_closes_at', 'Check-in closes', 'datetime-local')]} submit={v => run(async () => {
        const receipt = await client.mutate('/events', {
          event: {
            title: v.title,
            overview: v.overview,
            location: v.location,
            start_time: utc(v.start_time),
            end_time: utc(v.end_time),
            online_quota: +v.online_quota,
            offline_quota: +v.offline_quota,
            image_file_ids: files.map(f => f.id)
          },
          timezone: v.timezone,
          registration_opens_at: utc(v.registration_opens_at),
          registration_closes_at: utc(v.registration_closes_at),
          policy: {
            allocation_mode: 'separate_pools_offer',
            offer_minutes: 30,
            walkin_pool: 'offline',
            checkin_opens_at: utc(v.checkin_opens_at),
            checkin_closes_at: utc(v.checkin_closes_at),
            reminder_hours: 24,
            low_demand_ratio: .5
          }
        });
        setEventId(receipt.resource_id);
        setLoaded({});
        setMessage(`${tr('Draft created')}: ${receipt.resource_id}`);
      })}><FilePicker runtime={runtime} purpose="event_image" onChange={onFiles} onBlocked={onBlocked} /></ActionForm></details>}
 {owner && current && <details className="journey-section"><summary>{tr('Workflow and event changes')}</summary><ActionForm key={current.workflow.version} title="Edit event" busy={busy||editBlocked} fields={[field('title', 'Event title', 'text', {
        value: current.event.title
      }), field('overview', 'Overview', 'textarea', {
        value: current.event.overview
      }), field('location', 'Location', 'text', {
        value: current.event.location
      }), field('start_time','Start','datetime-local',{value:localInput(current.event.start_time)}),field('end_time','End','datetime-local',{value:localInput(current.event.end_time)}),field('registration_opens_at','Registration opens','datetime-local',{value:localInput(current.workflow.registration_opens_at)}),field('registration_closes_at','Registration closes','datetime-local',{value:localInput(current.workflow.registration_closes_at)}),field('timezone','Timezone','text',{value:current.workflow.timezone}),field('online_quota', 'Online quota', 'number', {
        value: current.event.online_quota,
        min: 0
      }), field('offline_quota', 'Offline quota', 'number', {
        value: current.event.offline_quota,
        min: 0
      })]} submit={v => mutate(root + '/edit', {
        event: {title:v.title,overview:v.overview,location:v.location,start_time:utc(v.start_time),end_time:utc(v.end_time),online_quota:+v.online_quota,offline_quota:+v.offline_quota,image_file_ids:editFiles.map(f=>f.id)},timezone:v.timezone,registration_opens_at:utc(v.registration_opens_at),registration_closes_at:utc(v.registration_closes_at)
      }, eventVersion)}><FilePicker key={current.workflow.version} runtime={runtime} purpose="event_image" initialFiles={current.event.image_files||[]} onChange={editFilesChanged} onBlocked={editBlockedChanged}/></ActionForm><div className="form-actions"><button className="button" disabled={busy || current.workflow.state !== 'draft'} onClick={() => mutate(root + '/publish', {}, eventVersion)}>{tr('Publish')}</button><button className="button button-quiet" disabled={busy || current.workflow.state !== 'postponed'} onClick={() => mutate(root + '/resume', {
          notice: 'Synthetic event resumed.'
        }, eventVersion)}>{tr('Resume event')}</button></div><ActionForm title="Postpone event" busy={busy} fields={[field('start_time', 'New start', 'datetime-local'), field('end_time', 'New end', 'datetime-local'), field('registration_closes_at', 'Registration closes', 'datetime-local'), field('checkin_opens_at', 'Check-in opens', 'datetime-local'), field('checkin_closes_at', 'Check-in closes', 'datetime-local'), field('notice', 'Change notice', 'textarea')]} submit={v => mutate(root + '/postpone', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'notice' ? x : utc(x)])), eventVersion)} /><ActionForm title="Cancel event" busy={busy} fields={[field('reason', 'Cancellation reason', 'textarea')]} submit={v => mutate(root + '/cancel', v, eventVersion)} /></details>}
 {staff && eventId && <details className="journey-section"><summary>{tr('Leader assignments and referral')}</summary><button className="button button-quiet" disabled={busy} onClick={() => run(() => read('leaders', root + '/leaders'))}>{tr('Read assignments')}</button>{loaded.leaders?.leaders.map(leader => <article key={leader.leader_id}><p>{tr('Reserved quota')}: {leader.reserved_quota} · {tr(leader.active ? 'Active' : 'Inactive')}</p>{leader.public_url && <a href={leader.public_url}>{tr('Public referral link')}</a>}</article>)}{owner && current && <ActionForm title="Assign leader" busy={busy} fields={[field('reserved_quota', 'Reserved quota', 'number', {
        min: 0
      })]} submit={v => mutate(root + '/leaders', {
        leader_id: v.leader_id,
        reserved_quota: +v.reserved_quota,
        active: true
      }, eventVersion)}><button type="button" className="text-button" disabled={busy} onClick={() => run(() => read('accounts', '/accounts?scope=assignable_leaders'))}>{tr('Load leader accounts')}</button><label>{tr('Leader')}<select name="leader_id" required>{loaded.accounts?.accounts.filter(a => a.role === 'leader' && a.enabled).map(a => <option key={a.id} value={a.id}>{a.username}</option>)}</select></label></ActionForm>} {owner && loaded.leaders?.leaders.map(leader => <div key={leader.leader_id}><p>{loaded.accounts?.accounts.find(a => a.id === leader.leader_id)?.username || tr('Assigned leader')} · {tr('Reserved quota')}: {leader.reserved_quota}</p><button className="button button-quiet" disabled={busy} onClick={() => mutate(root + '/leaders/' + leader.leader_id, {
          active: !leader.active
        }, leader.version)}>{tr(leader.active ? 'Revoke assignment' : 'Activate assignment')}</button></div>)}</details>}
 {owner && current && outreachPanel}
 {staff && eventId && <details className="journey-section"><summary>{tr('Demand, quota and instructions')}</summary><button className="button button-quiet" disabled={busy} onClick={() => run(() => read('stats', root + '/stats'))}>{tr('Read current statistics')}</button>{loaded.stats && <Statistics data={loaded.stats} actor={staffActor} />} {owner && current && <><ActionForm title="Save leader instruction" busy={busy} fields={[field('text', 'Instruction', 'textarea', {
          value: loaded.stats?.instruction?.text
        })]} submit={v => mutate(root + '/instruction', v, eventVersion)} /><button className="button button-quiet" disabled={busy} onClick={() => mutate(root + '/alerts', {}, eventVersion)}>{tr('Process demand alerts')}</button></>}</details>}
 <details className="journey-section application-primary" open={!staff}>
   <summary>{tr('Your application')}</summary>
   {auth.user?.role === 'user' && <p className="notice">{tr('Applying with your verified participant account: {{username}}', {username: auth.user.username})}</p>}
   {guestAllowed && <p className="notice">
     {tr('Guest application — no account will be created.')}{' '}
     <button className="button button-quiet" onClick={() => navigate('login', {event: eventId})}>{tr('Log in as a participant')}</button>
   </p>}
   <p>{tr('Pending means the organizer has received your application for review. No place is reserved.')}</p>
   {loaded.applicationReceipt ? (
     staff && <button type="button" className="button button-quiet" disabled={busy} onClick={() => {
       setLoaded(old => ({...old, applicationReceipt: null}));
       setApplicationFiles([]);
       setApplicationForm(value => value + 1);
     }}>{tr('Start another application')}</button>
   ) : (
     <ActionForm
       key={applicationForm}
       title="Submit application"
       busy={busy || !eventId || !applicationEvent || attachmentBlocked ||
         (!!initialRef && !referral) || (!auth.user && !auth.offlineActor && !guestAllowed)}
       submit={(values, form) => {
         const picker = applicationPicker.current;
         if (picker?.hasDemoUpload && !form.reportValidity()) return;
         return mutate(root + '/applications', async () => {
           const application = appCopy({...values, income_band_code: values.income_band_code || null});
           const files = picker ? await picker.prepareSubmission() : [];
           if (!files || !form.isConnected) return null;
           if (files.length) application.file_ids = files.map(file => file.id);
           return {
             files,
             payload: {
               application,
               source: referral ? {kind: 'leader_referral', referral_code: initialRef}
                 : {kind: staff && values.source_kind === 'direct' ? 'direct' : 'unknown', referral_code: null},
             },
           };
         });
       }}
     >
       <fieldset className="application-fields-group" disabled={busy}>
         <ParticipantFields preserveNationalId={auth.user?.role === 'user'} account={auth.user} />
         {referral && <p>{tr('Referred by')}: {referral.leader_display_name}</p>}
         {staff && !initialRef && <ApplicationOptions label="Source" name="source_kind" choices={applicationSources} defaultValue="unknown" />}
         {guestAllowed && <p className="small">{tr('Sign in before applying to attach optional documents, or continue as a guest without files.')}</p>}
         {auth.user && <FilePicker runtime={runtime} purpose="supporting_document" allowDemoSample ref={applicationPicker}
           onChange={applicationChanged} onBlocked={attachmentChanged} disabled={busy} />}
         <ApplicationSummary runtime={auth.user ? runtime : undefined} files={applicationFiles}
           source={referral?.leader_display_name} />
       </fieldset>
     </ActionForm>
   )}
 </details>
 {(!owner || !eventId || !openEventWorkspace) && registrationReview}
 {guestAllowed && guestLookup}
 {owner && current && <details className="journey-section"><summary>{tr('Offers, reminders and Demo outbox')}</summary><div className="form-actions">{[['offers/reconcile', 'Reconcile offers'], ['reminders', 'Process due reminders']].map(([path, label]) => <button key={path} className="button button-quiet" disabled={busy} onClick={() => mutate(root + '/' + path, {}, eventVersion)}>{tr(label)}</button>)}<button className="button button-quiet" disabled={busy} onClick={() => run(() => read('outbox', '/outbox?event_public_id=' + encodeURIComponent(eventId)))}>{tr('Read Demo outbox')}</button></div><p>{tr('DEMO_OUTBOX — no external delivery.')}</p>{loaded.outbox?.messages.map(m => <article className="journey-message" key={m.id}><h3>{tr(m.kind)} · {notificationStatus(m)}</h3><p>{m.recipient_hint} · {m.message}</p><small>{m.scheduled_at || m.created_at}</small>{notificationState(m) === 'failed' && <button className="button button-small" disabled={busy} onClick={() => mutate('/outbox/' + m.id + '/retry', {}, m.version)}>{tr('Retry failed Demo message')}</button>}</article>)}</details>}
 {staff && current && <details className="journey-section"><summary>{tr('Attendance and closeout')}</summary>{owner && <><ActionForm title="Register eligible walk-in" busy={busy} fields={[...applicationFields, field('eligibility_note', 'Synthetic eligibility review note', 'textarea')]} submit={v => mutate(root + '/walkins', () => ({
          application: appCopy(v),
          eligibility_confirmed: true,
          eligibility_note: v.eligibility_note
        }), eventVersion)}><RegistrationGroups /><p>{tr('Submitting explicitly confirms synthetic eligibility review. A cancelled booking is not reused.')}</p></ActionForm><button className="button button-quiet" disabled={busy} onClick={() => run(() => read('closeout', root + '/closeout'))}>{tr('Read closeout preview')}</button>{loaded.closeout && <Closeout data={loaded.closeout} actor={staffActor} />} <ActionForm title="Finalize completed event" busy={busy || !loaded.closeout || attendanceBlocked || pending.some(row=>row.path.startsWith(root+"/attendance"))} fields={[field('attestation', 'Local attendance reconciliation', 'text', {
          options: ['not confirmed', 'all local actions reconciled']
        })]} submit={v => run(async()=>{
          const attendanceStore=createAttendanceStore();
          const unresolved=await attendanceStore.unresolved(staffActor,eventId);await attendanceStore.close();
          const unsyncedForms=(await runtime.offline.drafts(staffActor)).some(row=>row.event_public_id===eventId&&['draft','pending_sync','syncing','needs_review'].includes(row.state));
          if (unresolved || unsyncedForms || v.attestation !== 'all local actions reconciled' || Object.keys(localStorage).some(key=>key.startsWith(`rose.demo.synthetic.attendance.${actorId}.${eventId}.`)) || pending.some(row=>row.path.startsWith(root+'/attendance'))) {
            setError(tr('Confirm local reconciliation first.'));
            return;
          }
          const receipt=await client.mutate(root + '/closeout', {attendance_reconciled:true,no_unregistered_local_actions:true},loaded.closeout.version);await read('closeout',root+'/closeout');setMessage(tr('Saved by server. Current information has been read again.'));
        })} /></>}</details>}
 {owner && <details className="journey-section"><summary>{tr('Synthetic account management')}</summary><button className="button button-quiet" disabled={busy} onClick={() => run(() => read('accounts', '/accounts'))}>{tr('Read namespace accounts')}</button><ActionForm title="Create synthetic account" busy={busy} fields={[field('username', 'Namespace username'), field('password', 'Temporary password', 'password'), field('role', 'Role', 'text', {
        options: ['user', 'leader', 'organizer']
      })]} submit={(v, form) => {
        mutate('/accounts', {
          ...v,
          synthetic: true
        });
        form.reset();
      }} />{loaded.accounts?.accounts.map(account => <article className="journey-message" key={account.id}><strong>{account.username}</strong><p>{account.role} · {tr(account.enabled ? 'Enabled' : 'Disabled')}</p><button className="button button-quiet" disabled={busy} onClick={() => mutate('/accounts/' + account.id + '/access', {
          enabled: !account.enabled
        }, account.version)}>{tr(account.enabled ? 'Disable account' : 'Enable account')}</button></article>)}</details>}
 </div>;
}
function Statistics({
  data, actor
}) {
  return <section><p>{tr('As of')}: {data.as_of_utc}</p><div className="journey-metrics">{Object.entries(data.counts).map(([name, value]) => <div key={name}><strong>{value}</strong><span>{tr(name)}</span></div>)}</div>{['online', 'offline'].map(pool => <p key={pool}>{tr(pool)}: {tr('Approved')} {data.quota[pool].approved} / {data.quota[pool].capacity} · {tr('Offer holds')} {data.quota[pool].offer_holds} · {tr('Available')} {data.quota[pool].available}</p>)}<p>{tr('Attribution')}: {tr('direct')} {data.attribution.direct} · {tr('leader_referral')} {data.attribution.leader_referral} · {tr('unknown')} {data.attribution.unknown}</p><LeaderBreakdown data={data.leader_breakdown} actor={actor} total={data.counts.applications}/><p>{tr('Demand alert')}: {tr(data.alert.state)} · {tr('Threshold')} {data.alert.threshold} · {tr('Observed ratio')} {data.alert.observed_ratio}</p><p>{tr('Leader instruction')}: {data.instruction.text || tr('No instruction yet')}</p></section>;
}
function Closeout({
  data, actor
}) {
  return <section><p>{tr('As of')}: {data.as_of_utc} · {tr(data.state)}</p><div className="journey-metrics">{Object.entries(data.totals).map(([name, value]) => <div key={name}><strong>{value}</strong><span>{tr(name)}</span></div>)}</div><p>{tr('Attribution')}: {tr('direct')} {data.attribution?.direct??'—'} · {tr('leader_referral')} {data.attribution?.leader_referral??'—'} · {tr('unknown')} {data.attribution?.unknown??'—'}</p><LeaderBreakdown data={data.leader_breakdown} actor={actor} total={data.totals.applications}/><p>{tr('Pending attendance')}: {data.pending_attendance_count} · {tr('Active offers')}: {data.active_offer_count}</p>{data.blockers.map(code => <p role="alert" key={code}>{tr(code)}</p>)}</section>;
}

const applicationCount = value => Number.isSafeInteger(value) && value >= 0;
function validLeaderBreakdown(data, actor, total) {
  if (!data || data.basis !== 'all_applications' || !Array.isArray(data.leaders)) return false;
  const ids = new Set();
  for (const row of data.leaders) {
    if (!row || typeof row.leader_id !== 'string' || !row.leader_id.trim() || ids.has(row.leader_id) ||
      !(row.leader_display_name === null || typeof row.leader_display_name === 'string') || !applicationCount(row.applications)) return false;
    ids.add(row.leader_id);
  }
  if (actor?.role === 'leader') return data.scope === 'self' && data.unattributed_applications === null &&
    data.leaders.length === 1 && data.leaders[0].leader_id === actor.id;
  if (actor?.role !== 'organizer' || data.scope !== 'event' || !applicationCount(data.unattributed_applications) || !applicationCount(total)) return false;
  const sum = data.leaders.reduce((count, row) => count + row.applications, data.unattributed_applications);
  return applicationCount(sum) && sum === total;
}
function LeaderName({row}) {
  return row.leader_display_name?.trim() ? row.leader_display_name : <>{tr('Leader name unavailable')}<br/><small>{tr('Recorded Leader reference')}: {row.leader_id}</small></>;
}
function LeaderBreakdown({data, actor, total}) {
  const valid = validLeaderBreakdown(data, actor, total);
  return <section className="journey-facts" aria-label={tr('Recorded Leader attribution')}>
    <h3>{tr('Recorded Leader attribution')}</h3>
    {!valid ? <p>{tr('Recorded Leader attribution is unavailable for this summary.')}</p> : <>
      <p>{tr('Counts include applications in every status, not confirmed places or attendance.')}</p>
      {data.scope === 'self' ? <>
        <p>{tr('Only your recorded attribution is shown. This is not the complete event breakdown.')}</p>
        <ul aria-label={tr('Your recorded attribution')}><li><LeaderName row={data.leaders[0]}/> · {tr('Applications')}: <strong>{data.leaders[0].applications}</strong></li></ul>
        {data.leaders[0].applications === 0 && <p>{tr('No applications are attributed to you in this summary.')}</p>}
      </> : <>
        {total === 0 && <p>{tr('No applications are recorded for this event.')}</p>}
        <table style={{width:'100%',tableLayout:'fixed',textAlign:'left'}}>
          <caption>{tr('Recorded Leader attribution — this event')}</caption>
          <thead><tr><th scope="col">{tr('Leader')}</th><th scope="col">{tr('Applications')}</th></tr></thead>
          <tbody>{data.leaders.map(row => <tr key={row.leader_id}><th scope="row"><LeaderName row={row}/></th><td>{row.applications}</td></tr>)}
            <tr><th scope="row">{tr('Unattributed applications')}</th><td>{data.unattributed_applications}</td></tr></tbody>
          <tfoot><tr><th scope="row">{tr('All event applications')}</th><td>{total}</td></tr></tfoot>
        </table>
      </>}
    </>}
  </section>;
}

function PublicEventContext({event}) {
  const zone = event.workflow?.timezone;
  const format = value => {
    try {
      return new Intl.DateTimeFormat(locale(), {dateStyle:'medium', timeStyle:'short', timeZone:zone})
        .format(new Date(value));
    } catch {
      return '—';
    }
  };
  return <article className="application-event-context">
    <h2>{event.title}</h2>
    <p>{event.overview}</p>
    <p>{event.location} · {format(event.start_time)} {zone}</p>
    <details>
      <summary>{tr('Registration details')}</summary>
      <p>{tr('Ends')}: {format(event.end_time)}</p>
      <p>{tr('Status')}: {tr(event.workflow?.state || event.status)}</p>
      {event.workflow?.registration_opens_at && <p>{tr('Registration opens')}: {format(event.workflow.registration_opens_at)}</p>}
      {event.workflow?.registration_closes_at && <p>{tr('Registration closes')}: {format(event.workflow.registration_closes_at)}</p>}
    </details>
  </article>;
}
