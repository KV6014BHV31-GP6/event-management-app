import { bookingLabel, deliveryLabel } from './display-state.js';
import IdentityRow from './IdentityRow.jsx';
import { ApplicationGuide } from "./ApplicationGuide.jsx";
import { ParticipantWaitlist } from './ParticipantWaitlist.jsx';
import { BookingSummary } from './ShellRegistrationList.jsx';
import { CapacityPool, onlineFull, useAvailability } from './EventCapacity.jsx';
import { GuestWaitlistPreference } from './GuestWaitlistPreference.jsx';
import OrganizerWaitlistPolicy from './OrganizerWaitlistPolicy.jsx';
import './organizer.css';
import './staff-polish.css';
import * as registrationGroups from './RegistrationGroups.jsx';
import { zonedInputToIso, isoToZonedInput, formatEventDateTime } from './event-time.js';
import { ApplicationDraftBoundary, clearApplicationDraft } from './journey-application-draft.jsx';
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
import { demoTransport } from './demo-transport.js';
const {RegistrationGroups, loadRegistrationOptions: readGroupOptions} = registrationGroups;
const poolName = pool => pool === 'online' ? 'Online registration' : pool === 'offline' ? 'Assisted registration' : 'Unavailable';
const metricName = key => ['approved','pending','waiting','cancelled','rejected'].includes(key)
  ? bookingLabel(key) : key === 'correction_requested' ? 'Correction requested' : key;
const channelLabels = {flyer: 'Flyer', whatsapp_manual: 'Manual WhatsApp sharing', community_visit: 'Community visit',
  direct: 'Direct contact', unknown: 'Source not recorded', leader_referral: 'Leader referral'};
const actionLabels = {applications: 'Submit application', review: 'Review application', correction: 'Submit correction',
  cancel: 'Cancel', edit: 'Edit event', postpone: 'Postpone event', publish: 'Publish', resume: 'Resume event',
  leaders: 'Leader assignments and referral', accounts: 'Synthetic account management', outreach: 'Report outreach',
  promotion: 'Promotion and outreach', accept: 'Accept place', decline: 'Decline place', events: 'Create draft',
  reminders: 'Process due reminders', reconcile: 'Reconcile offers', instruction: 'Save leader instruction',
  closeout: 'Finalize completed event', walkins: 'Register eligible walk-in', retry: 'Retry failed Demo message'};
function actionLabel(path) {
  const segments = path.split('/').filter(Boolean);
  return tr(actionLabels[segments.at(-1)] || actionLabels[segments.at(-2)] || actionLabels[segments[0]] || 'Saved action');
}
function momentLabel(value, zone) {
  try { return value ? formatEventDateTime(value, zone || 'Asia/Kuala_Lumpur', locale()) + ' · ' + (!zone || zone === 'Asia/Kuala_Lumpur' ? 'MYT' : zone) : tr('Unavailable'); } catch { return tr('Unavailable'); }
}
function editableTime(value, zone) {
  try { return isoToZonedInput(value, zone); } catch { return ''; }
}
function schedule(values, zone, opensAt) {
  const result = {};
  for (const key of ['start_time','end_time','registration_opens_at','registration_closes_at','checkin_opens_at','checkin_closes_at']) {
    if (key in values) result[key] = zonedInputToIso(values[key], zone);
  }
  if (result.start_time >= result.end_time) throw new Error('Start must be before end.');
  if (Date.parse(result.registration_opens_at || opensAt) >= Date.parse(result.registration_closes_at) || result.registration_closes_at > result.end_time)
    throw new Error('Registration must open before it closes and close by the event end.');
  if (result.checkin_opens_at && (result.checkin_opens_at >= result.checkin_closes_at ||
      result.checkin_opens_at >= result.end_time || result.checkin_closes_at < result.start_time))
    throw new Error('The check-in window must be in order and overlap the event.');
  return result;
}
const field = (name, label, type = 'text', extra = {}) => ({
  name,
  label,
  type,
  ...extra
});
function Fields({
  fields
}) {
  return fields.map(f => <label key={f.name}>
    {tr(f.label)} <small>{tr(f.required === false ? '(optional)' : '(required)')}</small>
    {f.type === 'textarea' ? <textarea name={f.name} aria-label={tr(f.label)} required={f.required !== false} defaultValue={f.value || ''} /> :
      f.options ? <select name={f.name} aria-label={tr(f.label)} required={f.required !== false} defaultValue={f.value ?? f.options[0]}>
        {f.options.map(v => <option key={v} value={v}>{tr(channelLabels[v] || v)}</option>)}
      </select> : <input name={f.name} aria-label={tr(f.label)} type={f.type} required={f.required !== false}
        defaultValue={f.value ?? ''} step={f.type === 'datetime-local' ? 'any' : undefined} min={f.min} max={f.max} readOnly={f.readOnly}
        autoComplete={f.type === 'password' ? 'new-password' : 'off'} />}
  </label>);
}
function ActionForm({title, fields = [], submit, busy, blocked = false, button = title, children}) {
  const [submitting, setSubmitting] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  return <form aria-label={tr(title)} className="journey-form" aria-busy={submitting} onReset={() => setResetCount(count => count + 1)} onSubmit={async e => {
    e.preventDefault();
    if (busy || submitting || blocked) return;
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    form.dataset.submitting = 'true';
    setSubmitting(true);
    try { await submit(values, form); } finally { delete form.dataset.submitting; setSubmitting(false); }
  }}>
    {title !== 'Submit application' && <h3>{tr(title)}</h3>}
    <fieldset key={resetCount} className="application-fields-group" disabled={busy || submitting}>
      <Fields fields={fields} />{children}
      <button className="button button-small" disabled={busy || submitting || blocked}>{tr(submitting ? 'Saving…' : button)}</button>
    </fieldset>
    {submitting && <span className="sr-only" role="status">{tr('Saving…')}</span>}
  </form>;
}
const correctionLabels = {phone: 'Corrected phone', supporting_documents: 'Supporting documents', note: 'Correction note'};
function ReviewFields({actions, canAttach}) {
  const [decision, setDecision] = useState('');
  const reasonNeeded = ['reject','request_correction'].includes(decision);
  return <>
    <label>{tr('Decision')} {tr('(required)')}<select name="decision" aria-label={tr('Decision')} required value={decision} onChange={e => setDecision(e.target.value)}>
      <option value="">{tr('Choose a decision')}</option>
      {['approve','reject','request_correction'].filter(a => actions.includes(a)).map(a => <option key={a} value={a}>{tr(a)}</option>)}
    </select></label>
    {decision === 'request_correction' && <label>{tr('Correction requested')} {tr('(required)')}
      <select name="correction_field" required defaultValue=""><option value="">{tr('Choose an option')}</option>
        {Object.entries(correctionLabels).filter(([key]) => canAttach || key !== 'supporting_documents').map(([key,label]) =>
          <option value={key} key={key}>{tr(label)}</option>)}
      </select>
    </label>}
    <label>{tr('Review reason')} {tr(reasonNeeded ? '(required)' : '(optional)')}
      <textarea name="reason" aria-label={tr('Review reason')} required={reasonNeeded}/>
    </label>
    {decision === 'request_correction' && <p>{tr('Request a corrected phone, supporting documents or a clarification note. Guests can update their phone or note.')}</p>}
    {decision === 'reject' && <p>{tr('Explain the decision to the applicant, for example a missing required document.')}</p>}
  </>;
}
// Each disclosure waits its turn behind mutations. Unopened sections never fetch.
function SectionRead({ready, busy, load, label = 'Refresh'}) {
  const host = useRef(null);
  const started = useRef(false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const panel = host.current.closest('details');
    const sync = () => setOpen(panel.open);
    sync();
    panel.addEventListener('toggle', sync);
    return () => panel.removeEventListener('toggle', sync);
  }, []);
  const request = async () => {
    if (busy || pending) return;
    started.current = true;
    setPending(true);
    setFailed(false);
    try { setFailed(!await load()); }
    finally { setPending(false); }
  };
  useEffect(() => {
    if (open && !ready && !busy && !started.current) request();
  }, [open, ready, busy]);
  return <div ref={host} className="section-read">
    <button type="button" className="text-button" disabled={busy || pending} aria-busy={pending}
      onClick={request}>{tr(pending ? 'Loading…' : failed ? 'Retry' : label)}</button>
  </div>;
}

function OfferDecision({offer, zone, mayReply, reply}) {
  const [now, setNow] = useState(Date.now);
  const deadline = Date.parse(offer.expires_at);
  useEffect(() => {
    if (!Number.isFinite(deadline) || deadline <= Date.now()) return;
    const update = () => {
      const time = Date.now();
      if (time >= deadline) clearInterval(timer);
      setNow(time);
    };
    const timer = setInterval(update, 1000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [deadline]);
  const minutes = Math.ceil((deadline - now) / 60000);
  const choices = ['accept','decline'].filter(action => minutes > 0 && mayReply(action));
  return <section className="booking-offer">
    <p>{tr('Offer expires')}: {momentLabel(offer.expires_at, zone)} · {minutes > 0 ?
      tr('{{count}} minutes remaining', {count: minutes}) : tr('Refresh this booking to check the offer.')}</p>
    {!!choices.length && <div className="form-actions">
      {choices.map(action => <button type="button" key={action}
        className={action === 'accept' ? 'button' : 'button button-quiet'}
        onClick={() => { if (mayReply(action)) reply(action); }}>
        {tr(action === 'accept' ? 'Accept place' : 'Decline place')}
      </button>)}
    </div>}
  </section>;
}
const applicationFields = [field('first_name', 'First name'), field('last_name', 'Last name'), field('gender', 'Gender', 'text', {
  options: ['male', 'female']
}), field('phone', 'Phone'), field('national_id', 'National ID')];
const appCopy = v => minimumRegistrationPayload(v);
const notificationState = message => message.delivery_status || message.state;
function notificationStatus(message) {
  const receipt = deliveryLabel(message);
  if (receipt) return tr(receipt);
  switch (notificationState(message)) {
    case 'dry_run':
    case 'legacy_recorded':
    case 'demo_recorded': return tr('In app only');
    case 'pending': return tr('Notification scheduled');
    case 'cancelled': return tr('Notification cancelled');
    case 'expired': return tr('Notification expired');
    case 'failed': return tr('Delivery failed');
    default: return tr('Notification status unavailable');
  }
}
export default function JourneyWorkspace(props) {
  if (props.auth.checking || (props.auth.identityBlocked && props.auth.user))
    return <p role="status">{tr('Verify your account or explicitly log out before Guest access.')}</p>;
  return <JourneyScope key={`${props.auth.user?.id || props.auth.offlineActor?.id || 'guest'}:${props.auth.revision}:${!!props.auth.identityBlocked}:${!!props.auth.checking}:${props.initialEvent}:${props.initialRef}:${props.initialRegistration}:${props.initialGuestLookup}:${props.createOnly}:${props.initialMode}`} {...props} />;
}
function JourneyScope(props) {
  const [generation, reset] = useState(0);
  return <JourneySession key={generation} {...props} expired={generation > 0} resetGuest={reset} />;
}
function JourneySession({
  expired, resetGuest,
  runtime,
  auth,
  initialEvent = '',
  initialRef = '',
  initialRegistration = '',
  initialPublicEvent = null,
  identityGuarded = false,
  initialGuestLookup = false,
  openEventWorkspace = false,
  createOnly = false,
  initialMode = '',
  navigate
}) {
  const [eventId, setEventId] = useState(initialEvent),
    [loaded, setLoaded] = useState({publicEvent:initialPublicEvent ? eventPresentation(initialPublicEvent) : null}),
    [message, setMessage] = useState(expired ? tr('Guest access expired. Get a new lookup code.') : ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [registrationId, setRegistrationId] = useState(initialRegistration),
    [attendanceBlocked,setAttendanceBlocked]=useState(true);
  const [verifiedRecord, setVerifiedRecord] = useState(null);
  const [writing, setWriting] = useState(false);
  const [grant, setGrant] = useState(null),
    [challenge, setChallenge] = useState(null),
    [demoCode, setDemoCode] = useState(''),
    [readingGuest, setReadingGuest] = useState(false),
    [files, setFiles] = useState([]),
    [filesBlocked, setFilesBlocked] = useState(false),
    [applicationFiles, setApplicationFiles] = useState([]),
    [correctionFiles, setCorrectionFiles] = useState(null),
    [attachmentBlocked, setAttachmentBlocked] = useState(false),
    [correctionBlocked, setCorrectionBlocked] = useState(false),[editFiles,setEditFiles]=useState([]),[editBlocked,setEditBlocked]=useState(false);
  const [applicationAttention, setApplicationAttention] = useState(null);
  const [applicationModal, setApplicationModal] = useState(false);
  const [applicationForm, setApplicationForm] = useState(0);
  const [receiptForRecord, setReceiptForRecord] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState(!!initialRegistration);
  const [retryRead, setRetryRead] = useState(null);
  const [capacityChange, setCapacityChange] = useState(null);
  const [groupOptions, setGroupOptions] = useState(null);
  const editSection = useRef(null);
  const dirtyForm = useRef(null);
  const dirtyForms = useRef(new Set());
  const recordDocs = useRef(null);
  const registrationDetails = useRef(null);
  const attendanceSection = useRef(null);
  const outreachDetails = useRef(null);
  const applicationDetails = useRef(null);
  const policySection = useRef(null);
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
  const guestAllowed=!auth.user&&!auth.offlineActor&&!auth.hasToken&&!auth.identityBlocked&&!auth.checking;
  useEffect(() => {
    if (!grant) return;
    // Reset the session, including uncontrolled fields and outstanding reads.
    const limit = Date.now() + 15 * 60_000;
    const deadline = grant.expires_at == null ? limit : Math.min(limit, Date.parse(grant.expires_at));
    let timer;
    function check() {
      clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(check, remaining);
      else if (active.current) {
        active.current = false;
        detailRead.current?.abort();
        resetGuest(value => value + 1);
      }
    }
    check();
    window.addEventListener('focus', check, true);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check, true);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check, true);
    };
  }, [grant, resetGuest]);
  const guestReference = guestAllowed && grant?.registration_id === registrationId ? registrationId : null;
  const client = useMemo(() => createJourneyClient({
    guestReference, registrationReference: registrationId,
    authorize: fn => (auth.user||auth.offlineActor) ? runtime.withVerifiedAccount((token,actor)=>{if(actor?.id!==(auth.user?.id||auth.offlineActor?.id))throw new Error('The selected account or record changed.');return fn(token,actor);}) : guestAllowed ? fn(null, {id:'guest'}) : Promise.reject(new Error('Verify your account or explicitly log out before Guest access.')),
    guestHeaders: path => guestReference && (path.startsWith('/receipts/') || path.startsWith('/offers/') || path === '/registrations/' + guestReference || path.startsWith('/registrations/' + guestReference + '/')) ? {
      'X-Guest-Grant': grant.grant_token
    } : {}
  }), [runtime, auth.user?.id, auth.offlineActor?.id, auth.revision, guestAllowed, grant, guestReference, registrationId]);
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
  }, [initialRef, eventId]);
  const run = async (fn, {focusApplicationResult = false, keepMessage = false, writing = false} = {}) => {
    const operationEpoch=recordEpoch.current;
    if (lock.current) return;
    lock.current = true;
    if (writing) setWriting(true);
    setBusy(true);
    setError('');
    if (!keepMessage) setMessage('');
    let failed = false;
    try {
      return await fn();
    } catch (e) {
      failed = true;
      if (active.current && operationEpoch === recordEpoch.current) {
        const field = {start_time:'Start', end_time:'End', registration_opens_at:'Registration opens', registration_closes_at:'Registration closes',
          checkin_opens_at:'Check-in opens', checkin_closes_at:'Check-in closes', timezone:'Timezone', phone:'Phone', reason:'Review reason'}[e.field];
        setError(typeof field === 'string' ? tr(field) + ' · ' + tr(e.message) : e.message);
      }
    } finally {
      lock.current = false;
      if (active.current) {
        setBusy(false);
        if (writing) setWriting(false);
        if (focusApplicationResult && failed && operationEpoch === recordEpoch.current) {
          setApplicationAttention({epoch: operationEpoch});
        }
      }
    }
  };
  const read = async (key, path, epoch = recordEpoch.current, signal) => {
    if(!active.current||epoch!==recordEpoch.current)throw new Error("The selected account or record changed.");
    const data = await client.get(path, {signal});
    if (signal?.aborted || !active.current || epoch !== recordEpoch.current) throw new Error('The selected account or record changed.');
    if (key === 'event' && (!data.event || !data.workflow || data.event.public_id !== path.split('/')[2]))
      throw new Error('The event details could not be verified.');
    if (key === 'stats' && data.event_public_id && data.event_public_id !== eventId)
      throw new Error('The event details could not be verified.');
    if (key === 'registration' && (loaded.event && data.registration?.event_id != null && loaded.event.event.id !== data.registration.event_id || path !== '/registrations/' + registrationId ||
        data?.registration?.id !== registrationId || (eventId && (data.event_public_id || data.registration?.event_public_id || eventId) !== eventId) || (guestAllowed && guestReference !== registrationId)))
      throw new Error('The registration details could not be verified.');
    if (key === 'leaders' && (!Array.isArray(data.leaders) || !owner &&
        data.leaders.some(row => row.leader_id !== actorId))) throw new Error('Assignments could not be loaded.');
    if (key === 'outreach' && (!Array.isArray(data.reports) || !owner &&
        data.reports.some(row => row.leader_id !== actorId))) throw new Error('Unavailable. Refresh to try again.');
    if (key === 'registration') setVerifiedRecord(data);
    setLoaded(old => ({
      ...old,
      [key]: data,
      lastRead: new Date().toISOString()
    }));
    return data;
  };
  const mutate = (path, data, version) => {
    const isApplication = path.endsWith('/applications');
    if (!guestWriteAllowed(path)) return;
    if ([...dirtyForms.current].some(form => form.isConnected && form.dataset.submitting !== 'true')) {
      setError(locale().startsWith('ms') ? 'Simpan atau buang perubahan borang sebelum tindakan lain.' : 'Save or discard the unsaved form before another action.'); return;
    }
    return run(async () => {
      const mutationEpoch=recordEpoch.current;
      const targetRegistration=registrationId;
      if (isApplication && client.pending(actorId).some((row) => row.path === path))
        throw new Error('This action has an unresolved reference. Reconcile it first.');
      const prepared = typeof data === 'function' ? await data() : data;
      if (prepared === null || !active.current || mutationEpoch !== recordEpoch.current) return;
      if (path.startsWith('/registrations/') || path.startsWith('/offers/')) {
        detailRead.current?.abort();
        setVerifiedRecord(null);
      }
      const receipt = await client.mutate(path, isApplication ? prepared.payload : prepared, version);
      if (!active.current || mutationEpoch!==recordEpoch.current) return;
      for (const form of dirtyForms.current) if (!form.isConnected || form.dataset.submitting === 'true') dirtyForms.current.delete(form);
      if (!dirtyForm.current?.isConnected || dirtyForm.current.dataset.submitting === 'true') dirtyForm.current = null;
      setRetryRead(null);
      if (isApplication) {
        clearApplicationDraft(auth, eventId, initialRef);
        setRegistrationId(receipt.effects.registration_id);
        setLoaded(old => ({...old, applicationReceipt: {...receipt.effects, recorded_at:receipt.recorded_at, files: prepared.files,
          submittedName: [prepared.payload.application.first_name, prepared.payload.application.last_name].join(' ')}}));
        setApplicationModal(true);
      }
      if (isApplication) return receipt;
      setCapacityChange(null);
      const saved = [tr('Saved by server.'), actionLabel(path),
        receipt.effects?.status && tr(bookingLabel(receipt.effects.status)), receipt.effects?.state && tr(receipt.effects.state),
        typeof receipt.effects?.active === 'boolean' && tr(receipt.effects.active ? 'Active' : 'Inactive'),
        typeof receipt.effects?.enabled === 'boolean' && tr(receipt.effects.enabled ? 'Enabled' : 'Disabled'),
        Number.isInteger(receipt.effects?.reserved_quota) && (tr('Reserved quota') + ' ' + receipt.effects.reserved_quota)].filter(Boolean).join(' · ');
      setMessage(path === root + '/outreach' ? tr('Outreach report saved.') : saved);
      const readBack = async () => {
        const eventRead = (key, suffix) => read(key, root + suffix, mutationEpoch);
        const isBooking = path.startsWith('/registrations/') || path.startsWith('/offers/');
        if (path === root + '/outreach') await eventRead('outreach', '/outreach');
        else {
          if (staff && eventId && !path.startsWith('/accounts')) await eventRead('event', '');
          if (path.includes('/leaders')) await eventRead('leaders', '/leaders');
          if (path.includes('/promotion')) await eventRead('promotion', '/promotion');
          if (isBooking) await read('registration', '/registrations/' + targetRegistration, mutationEpoch);
          if (owner && eventId && (isBooking || path.includes('/leaders') || path.includes('/offers/') ||
              ['edit','walkins','alerts','instruction','publish','postpone','resume','cancel'].some(action => path === root + '/' + action))) {
            const after = await eventRead('stats', '/stats');
            if (loaded.stats?.event_public_id === eventId && after.event_public_id === eventId)
              setCapacityChange({before: loaded.stats, after});
            if (isBooking && !initialRegistration) await loadRegistrationOptions(mutationEpoch);
          }
          if (path === root + '/walkins' && loaded.registrationOptions) await loadRegistrationOptions(mutationEpoch);
          if ((path === root + '/offers/reconcile' || path === root + '/postpone' || path === root + '/cancel') && registration)
            await read('registration', '/registrations/' + targetRegistration, mutationEpoch);
          if (path.startsWith('/accounts')) await read('accounts', '/accounts', mutationEpoch);
          if (loaded.outbox || path.startsWith('/outbox/') || path.endsWith('/reminders'))
            await read('outbox', '/outbox?event_public_id=' + encodeURIComponent(eventId), mutationEpoch);
        }
        if (active.current && mutationEpoch === recordEpoch.current) {
          setRetryRead(null);
          if (path.endsWith('/review')) {
            const result = registrationDetails.current?.querySelector('.review-location');
            result?.focus({preventScroll:true});
            result?.scrollIntoView?.({block:'start'});
          }
          if (path !== root + '/outreach') setMessage(saved + ' · ' + tr('Updated from server.'));
        }
      };
      try { await readBack(); } catch {
        if (active.current && mutationEpoch === recordEpoch.current) {
          setRetryRead(() => readBack);
          if (loaded.outbox) setLoaded(old => ({...old, outbox: null}));
          setError(path === root + '/outreach' ? 'The outreach list could not be refreshed. Use Read outreach reports to try again.' :
            'Saved. The latest information could not be read. Refresh to check it.');
        }
      }
      return receipt;
    }, {focusApplicationResult: isApplication, writing: true});
  };
  async function loadRegistrationOptions(epoch = recordEpoch.current) {
    const data = await runtime.withVerifiedAccount(token =>
      owner ? runtime.api.getOrganizerRegistrations(token) : runtime.api.getMyRegistrations(token));
    if (active.current && epoch === recordEpoch.current) setLoaded(previous => ({...previous, registrationOptions: data}));
  }
  const loadEvent = () => run(() => read('event', root));
  const openSelectedEvent = () => run(async () => {
    await read('event', root);
    if (owner) await Promise.all([read('stats', root + '/stats'), loadRegistrationOptions()]);
    else {
      await read('leaders', root + '/leaders');
      await Promise.all([read('stats', root + '/stats'), read('promotion', root + '/promotion'), read('outreach', root + '/outreach')]);
    }
  });
  const loadEventOptions = (page = 1) => run(async () => {
    const options = {page, pageSize: 24};
    const result = owner
      ? await runtime.withVerifiedAccount((token, actor) => runtime.api.getOrganizerEvents(token, options, actor))
      : null;
    const events = owner ? result.data : !staff ? publicDiscovery((await readDiscovery(runtime.api, options)).records) : await runtime.withVerifiedAccount(async token => {
      const response = await demoTransport.fetch('/api/v2/me/leader-events', {headers: {Authorization: 'Bearer ' + token, Accept: 'application/json'}, cache:'no-store', credentials:'omit', redirect:'error'});
      if (!response.ok) throw new Error('Unable to read assigned events. Please try again.');
      const data = await response.json();
      if (!Array.isArray(data.events) || data.events.some(event => !event.public_id || !event.title || !Object.hasOwn(event,"workflow")))
        throw new Error('Assigned events could not be verified. Please try again.');
      return data.events;
    });
    if (active.current) setLoaded(old => ({...old, eventOptions: events, eventOptionsPage: page, eventOptionsPages: result?.total_pages || 1}));
  });
  useEffect(() => {
    if (createOnly || !auth.user || !staff || initialRegistration) return;
    if (!openEventWorkspace) { if (eventId && eventId !== initialEvent) loadEvent(); return; }
    if (eventId) openSelectedEvent();
    else if (!owner) loadEventOptions();
  }, [eventId, initialRegistration, auth.user?.id, openEventWorkspace]);
  const detailRead = useRef(null);
  const refreshRegistration = async () => {
    if (!registrationId || (guestAllowed && !guestReference)) return;
    const epoch = recordEpoch.current;
    detailRead.current?.abort();
    const controller = new AbortController();
    detailRead.current = controller;
    setVerifiedRecord(null);
    setReadingGuest(true);
    setError('');
    try {
      await read('registration', '/registrations/' + registrationId, epoch, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && active.current && epoch === recordEpoch.current) {
        if ([401,403,404].includes(error.status)) {
          setGrant(null); setReceiptForRecord(false); setLoaded(old => ({...old, registration:null}));
          if (guestAccess.current) guestAccess.current.open = true;
        }
        setError(error.message);
      }
    } finally {
      if (active.current && detailRead.current === controller) setReadingGuest(false);
    }
  };
  useEffect(() => {
    if (registrationId && ((selectedDetail && auth.user) || guestReference)) refreshRegistration();
    if (initialRegistration && owner && eventId) {
      const epoch = recordEpoch.current;
      read('stats', root + '/stats', epoch).catch(() => {});
    }
    return () => detailRead.current?.abort();
  }, [selectedDetail, registrationId, guestReference]);
  useEffect(() => {
    if (!guestReference || !registration?.registration) return;
    const section = registrationDetails.current;
    if (section) {
      section.open = true;
      section.querySelector('summary')?.focus({preventScroll:true});
    }
  }, [guestReference, registration?.registration.id]);
  useEffect(() => {
    if (!registration) return;
    let live = true;
    if (registration.registration.age_group_code || registration.registration.income_band_code)
      readGroupOptions().then(data => { if (live) setGroupOptions(data); }).catch(() => {});
    return () => { live = false; };
  }, [registration?.registration.id]);
  useEffect(() => {
    if (initialMode === 'edit' && loaded.event && editSection.current) {
      editSection.current.open = true;
      editSection.current.querySelector('summary')?.focus();
    }
  }, [initialMode, !!loaded.event]);
  useEffect(() => {
    function refocus() {
      if (document.visibilityState === 'hidden' || lock.current || readingGuest || dirtyForm.current?.isConnected || retryRead) return;
      if (registration && (!guestAllowed || guestReference)) refreshRegistration();
      else if (staff && loaded.event && eventId) openSelectedEvent();
    }
    window.addEventListener('focus', refocus);
    document.addEventListener('visibilitychange', refocus);
    return () => {
      window.removeEventListener('focus', refocus);
      document.removeEventListener('visibilitychange', refocus);
    };
  });
  const current = loaded.event;
  const applicationEvent = loaded.publicEvent || current?.event ||
    loaded.eventOptions?.find(event => event.public_id === eventId);
  const applicationWindow = useAvailability(current
    ? {...current.event, workflow: current.workflow}
    : applicationEvent?.workflow ? applicationEvent : null);
  const closed = !!applicationWindow && applicationWindow !== 'Applications open';
  const offline = loaded.stats?.quota?.offline;
  const waitingList = !closed && (staff
    ? (offline?.allocatable_for_viewer ?? offline?.allocatable) === 0
    : onlineFull(applicationEvent));
  const applicationAction = closed ? applicationWindow : waitingList ? 'Apply for waiting list' : 'Submit application';
  const ApplicationSection = staff ? 'details' : 'section';
  const applicationTitle = loaded.applicationReceipt ? 'Your application'
    : closed || waitingList ? applicationAction : 'Apply for this event';
  const dismissApplication = () => {
    setApplicationModal(false);
    receiptRef.current?.focus();
  };
  const viewApplication = () => {
    setApplicationModal(false);
    if (auth.user?.role === 'user') {
      navigate('registrations', {event: eventId, registration: loaded.applicationReceipt?.registration_id || registrationId});
      return;
    }
    if (!guestAllowed) {
      setRegistrationId(loaded.applicationReceipt?.registration_id || registrationId);
      setSelectedDetail(true);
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
      if (row?.path === '/events' && recovered.kind === 'event_create') {
        await openCreated(recovered.resource_id, epoch);
        return;
      }
      if (!guestOffer && recovered.effects?.registration_id) {
        setRegistrationId(recovered.effects.registration_id);
        if (row.path === root + '/applications') {
          clearApplicationDraft(auth, eventId, initialRef);
          setLoaded(old => ({...old, applicationReceipt: {...recovered.effects, recorded_at:recovered.recorded_at, historical: true}}));
        }
      }
      setMessage(tr(replay
        ? 'Original immutable action recovered. Read the current record.'
        : 'Original receipt recovered. Read the current resource.'));
    });
  };
  const leaderName = id => loaded.leaderAccounts?.accounts.find(a => a.id === id)?.username ||
    loaded.accounts?.accounts.find(a => a.id === id)?.username ||
    loaded.stats?.leader_breakdown?.leaders?.find(row => row.leader_id === id)?.leader_display_name?.trim() ||
    (id === auth.user?.id ? auth.user?.username : null) || null;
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
        (!eventId || !row.path.startsWith('/events/') || row.path.startsWith(root + '/')) &&
        (!initialRegistration || (offerDecision(row.path) && (row.registration_id === initialRegistration || row.guest_registration_id === initialRegistration || registration?.offer?.id === offerDecision(row.path)[1])) || row.path.startsWith(`/registrations/${initialRegistration}/`)));
    } catch {
      return [];
    }
  })();
  const pendingOperations = !!pending.length && (
   <section className="notice" data-update-pending="true">
     <h2>{tr('Unknown operations — reconcile before another send')}</h2>
     {pending.map(row => (
       <div key={row.body.operation_id}>
         <p><strong>{actionLabel(row.path)}</strong> · {row.path.startsWith(root + '/') ? applicationEvent?.title || tr('Selected event') : tr('Selected event')}</p>
          <details><summary>{tr('Operation reference and path')}</summary><code>{row.body.operation_id}</code> {staff && <code>{row.path}</code>}
            <button type="button" className="text-button" onClick={() => run(async () => {
              try {
                await navigator.clipboard.writeText(row.body.operation_id + (staff ? ' ' + row.path : ''));
                setMessage(tr('Reference copied.'));
              } catch { setMessage(tr('Copy is unavailable. Select and copy the reference above.')); }
            })}>{tr('Copy reference')}</button></details>
          {row.recovery_status && <p>{tr('Private recovery is unavailable. Ask staff to verify the original operation before submitting again.')}</p>}
         <button disabled={busy || !!row.recovery_status} className="button button-small" onClick={() => recoverOperation(row)}>{tr('Check latest result')}</button>
         {!row.recovery_status && row.missing_receipts >= 2 && !row.sensitive && !row.immutable_conflict && guestWriteAllowed(row.path) && (
           <button className="button button-quiet button-small" disabled={busy} onClick={() => recoverOperation(row, true)}>
             {tr('Retry exact saved action')}
           </button>
         )}
       </div>
     ))}
   </section>
 );
  const person = registration?.registration;
  const offer = registration?.offer;
  const mayReply = action => {
    const matches = guestAllowed ? guestReference === registrationId && !!grant?.grant_token &&
      (grant.expires_at == null || Date.parse(grant.expires_at) > Date.now()) :
      auth.user?.role === 'user' && auth.user.id === actorId && (!person?.participant_user_id || person.participant_user_id === actorId);
    if (!matches || !active.current || busy || readingGuest || retryRead || !registration ||
        registration !== verifiedRecord || registration.booking_state !== 'offered' ||
        person.status !== 'waiting' || person.offer_expired || registration.review?.state !== 'eligible' ||
        !offer?.id || offer.state !== 'offered' || offer.registration_id !== registrationId ||
        !Number.isSafeInteger(offer.version) || offer.version < 1 || !(Date.parse(offer.expires_at) > Date.now()) ||
        !registration.allowed_actions?.includes(action + '_offer')) return false;
    try {
      return !client.pending(actorId).some(row => offerDecision(row.path)?.[1] === offer.id ||
        row.path.startsWith('/registrations/' + registrationId + '/'));
    } catch { return false; }
  };
  const existingDocs = person?.supporting_documents || [];
  const chosenDocs = correctionFiles ?? existingDocs;
  const docsChanged = !!auth.user && (chosenDocs.length !== existingDocs.length ||
    chosenDocs.some((file, i) => file.id !== existingDocs[i]?.id));
  const differentDocSet = docsChanged && (chosenDocs.length !== existingDocs.length ||
    chosenDocs.some(file => !existingDocs.some(existing => existing.id === file.id)));
  const reReview = differentDocSet && ['approved','waiting'].includes(person?.status);
  const personName = person && [person.first_name, person.last_name].filter(Boolean).join(' ');
  const eventTitle = registration?.event_title || person?.event_title || applicationEvent?.title;
  const zone = registration?.event_timezone || person?.event_timezone || current?.workflow.timezone || applicationEvent?.workflow?.timezone;
  const recordReceipt = receiptForRecord && person && <ApplicationSuccess recordReadback eventTitle={eventTitle || tr('Unavailable')}
    submittedAt={person.created_at && momentLabel(person.created_at, zone)}
    reference={person.id} status={{...person, booking_state:registration.booking_state, review:registration.review, offer}} participantName={personName} files={existingDocs}
    runtime={auth.user ? runtime : undefined} canViewDocuments={!!auth.user}
    onDismiss={() => setReceiptForRecord(false)} onView={() => {setReceiptForRecord(false); (existingDocs.length ? recordDocs.current : registrationDetails.current?.querySelector('summary'))?.focus();}}
    onDone={() => {setReceiptForRecord(false); const id = eventId || person.event_public_id || registration.event_public_id;
      navigate(id ? 'event' : 'events', {event: id});}}/>;
  const readAgain = retryRead && <button type="button" className="button button-quiet" disabled={busy}
    onClick={() => run(retryRead, {keepMessage: true})}>{tr('Refresh saved information')}</button>;
  const manualRefresh = fn => {
    const forms = [...dirtyForms.current].filter(form => form.isConnected);
    if (forms.length && !window.confirm(tr('Discard unsaved edits and refresh this record?'))) return;
    for (const form of forms) {
      if (form.getAttribute('aria-label') === tr('Submit application')) clearApplicationDraft(auth, eventId, initialRef);
      form.reset();
    }
    dirtyForms.current.clear();
    dirtyForm.current = null;
    return fn();
  };
  const markDirty = e => {
    const form = e.target.form;
    // Access challenges are transient credentials. Only unsaved booking edits
    // should block a booking change after successful verification.
    if (!form || guestAccess.current?.contains(form)) return;
    dirtyForm.current = form;
    dirtyForms.current.add(form);
  };
  const groupName = (list, code) => {
    const ageLabel = Reflect.get(registrationGroups, 'storedAgeLabel');
    if (ageLabel && groupOptions)
      return (list === 'age_groups' ? ageLabel : registrationGroups.storedIncomeLabel)(person, groupOptions);
    return !code ? tr('Not provided') : groupOptions?.[list]?.find(row => row.code === code)?.name || tr('Unavailable');
  };
  const correctionHistory = registration?.correction_history || person?.correction_history || [];
  const registrationReview = (
    <details onInputCapture={markDirty} className="journey-section booking-review" id={receiptId + "-review"}
      ref={registrationDetails} open={initialRegistration || grant ? true : undefined}>
      <summary>{tr('Registration review and booking')}</summary>
      <div className="booking-review-controls">
        {!initialRegistration && auth.user && <><button className="button button-quiet" disabled={busy} onClick={() => run(loadRegistrationOptions)}>{tr(loaded.registrationOptions ? 'Refresh registration list' : 'Choose a registration')}</button><label>{tr('Participant')}<select value={registrationId} disabled={busy} onChange={e => {
            recordEpoch.current++;
            setError('');setMessage('');
            setCorrectionFiles(null);
            setCorrectionBlocked(false);
            setSelectedDetail(true);
            setRetryRead(null);setReceiptForRecord(false);dirtyForm.current = null;
            setRegistrationId(e.target.value);
            setLoaded(old => ({
              ...old,
              registration: null
            }));
          }}><option value="">{tr('Select registration')}</option>{registrationId && !loaded.registrationOptions?.some(r => r.id === registrationId) && <option value={registrationId}>{tr('Selected registration')}</option>}{loaded.registrationOptions?.filter(r => !eventId || (r.event_public_id ? r.event_public_id === eventId : (current && r.event_id != null && current.event.id != null && r.event_id === current.event.id))).map(r => <option value={r.id} key={r.id}>{r.first_name} {r.last_name} · {tr(bookingLabel(r))} · {r.event_title || current?.event.title}</option>)}</select></label></>}
        <button className="button button-quiet" aria-busy={readingGuest}
          disabled={busy || readingGuest || !registrationId || (guestAllowed && !guestReference)}
          onClick={() => manualRefresh(refreshRegistration)}>{tr('Read registration')}</button>
        {guestReference && (
          <button className="text-button" disabled={busy} onClick={() => recoverOperation(null)}>
            {tr('Check saved offer receipts')}
          </button>
        )}
      </div>
      {readingGuest && <p className={person ? 'sr-only' : 'small muted'} role="status">{tr('Loading registration details…')}</p>}
      {person && <>
      <h3 className="review-location" tabIndex={-1}>{personName}</h3>
      {eventTitle && <p className="small muted">{eventTitle}</p>}
      <BookingSummary record={person} booking={registration.booking_state} review={registration.review}
        reason={registration.review_reason} offer={registration.offer} zone={zone} staff={staff} />
      {registration.review?.state === 'correction_requested' && Array.isArray(registration.review.correction_fields) &&
        <p>{tr('Correction requested')}: {registration.review.correction_fields.filter(k => correctionLabels[k] && (auth.user || k !== 'supporting_documents'))
          .map(k => tr(correctionLabels[k])).join(' · ')}</p>}
      {registration.allocation && <p>{tr('Places available for this application')}: {registration.allocation.allocatable} · {tr(poolName(registration.allocation.pool))}</p>}
      {offer?.state === 'offered' && registration.booking_state === 'offered' &&
        offer.registration_id === registrationId &&
        <OfferDecision key={offer.id + ':' + offer.version} offer={offer} zone={zone} mayReply={mayReply}
          reply={action => mutate('/offers/' + offer.id + '/' + action, {}, offer.version)} />}
      {auth.user?.role === 'user' && typeof person.can_cancel === 'boolean' && <ParticipantWaitlist key={registrationId + ':' + registration.version}
        runtime={runtime} auth={auth} registrationId={registrationId} navigate={navigate}
        eventTimeZone={zone} initialOutcome={person} disabled={busy || readingGuest} onChanged={refreshRegistration} showOfferActions={false} />}
      {guestReference && ['pending', 'waitlisted'].includes(registration.booking_state) &&
        <GuestWaitlistPreference key={registrationId + ':' + registration.version} grant={grant}
          registrationId={registrationId} disabled={busy || readingGuest} />}
      <details className="review-profile" key={person.id} open={staff ? true : undefined}>
        <summary>{tr('Application details')}</summary>
      <dl className="receipt">
        <dt>{tr('Age group')}</dt><dd>{groupName('age_groups', person.age_group_code)}</dd>
        <dt>{tr('Income group (optional)')}</dt><dd>{groupName('income_bands', person.income_band_code)}</dd>
        <dt>{tr('Phone')}</dt><dd>{person.phone || tr('Unavailable')}</dd>
        <dt>{tr('Source')}</dt><dd>{tr(channelLabels[registration.attribution?.source_kind] || 'Source not recorded')}</dd>
      </dl>
      </details>
      <details className="review-reference"><summary>{tr('Application reference')}</summary><p>{person.id}</p></details>

      <button type="button" className="button button-quiet" onClick={() => setReceiptForRecord(true)}>{tr('Open application receipt')}</button>
      <div tabIndex={-1} ref={recordDocs}><PrivateDocuments runtime={runtime} recordId={registrationId} files={existingDocs} contextLabel={[eventTitle, personName, registrationId].filter(Boolean).join(' · ')} /></div>
      {correctionHistory.length > 0 && <details className="correction-history">
        <summary>{tr('Correction history')} ({correctionHistory.length})</summary>
        <ol>{correctionHistory.map((entry, i) => <li key={i}>
          <span className="small muted">{momentLabel(entry.submitted_at, zone)} · {tr(entry.submitted_by?.role || 'Unavailable')}</span>
          <p>{tr('Correction note')}: {entry.note}</p>
        </li>)}</ol>
      </details>}
      {owner && registration.allowed_actions?.some(a => ['approve', 'reject', 'request_correction'].includes(a)) &&
        <ActionForm key={registrationId + ':review:' + registration.version} title="Review application" busy={busy}
          submit={(v, form) => {
            if (!form.reportValidity()) return;
            const reason = v.decision === 'request_correction' ? tr(correctionLabels[v.correction_field]) + ' — ' + v.reason.trim() : v.reason.trim();
            return mutate('/registrations/' + registrationId + '/review', {decision:v.decision, reason}, registration.version);
          }}>
          <ReviewFields actions={registration.allowed_actions} canAttach={!!person.created_by_user_id}/>
        </ActionForm>}
      {registration.allowed_actions?.includes('correct') && <ActionForm key={registrationId + ':correct:' + registration.version}
        title="Submit correction" busy={busy} blocked={correctionBlocked} fields={[
          field('phone', 'Corrected phone', 'tel', {required: false}), field('note', 'Correction note', 'textarea')]}
        submit={v => mutate('/registrations/' + registrationId + '/correction', {
          note: v.note, ...(v.phone ? {phone: v.phone} : {}),
          ...(docsChanged ? {file_ids: chosenDocs.map(f => f.id)} : {}),
          ...(reReview ? {confirm_re_review: v.confirm_re_review === 'on'} : {})
        }, registration.version)}>
        {auth.user && <FilePicker runtime={runtime} initialFiles={existingDocs} operationScope={'correction:' + registrationId} purpose="supporting_document"
          onChange={correctionChanged} onBlocked={setCorrectionBlocked} disabled={busy} />}
        {reReview && <label><input type="checkbox" name="confirm_re_review" required/>
          {tr('Changing these documents sends the booking for review and can release its place or offer.')}</label>}
      </ActionForm>} {registration.allowed_actions?.includes('cancel') && <ActionForm title="Cancel booking" busy={busy} fields={[field('reason', 'Cancellation reason', 'textarea')]} submit={v => mutate('/registrations/' + registrationId + '/cancel', v, registration.version)} />} </>}</details>
  );
  async function openCreated(id, epoch) {
    setLoaded(old => ({...old, createdId:id}));
    setMessage(tr('Draft created'));
    const openNewEvent = async () => {
      const data = await client.get('/events/' + encodeURIComponent(id));
      if (!active.current || epoch !== recordEpoch.current) return;
      if (data.event?.public_id !== id || !data.workflow) throw new Error('The event details could not be verified.');
      setRetryRead(null);
      navigate('operations', {event:id});
    };
    setRetryRead(() => openNewEvent);
    await openNewEvent();
  }
  const createForm = <ActionForm title="Create draft" busy={busy} blocked={filesBlocked || !!loaded.createdId}
    fields={[field('title','Event title'), field('overview','Overview','textarea'), field('location','Location'),
      field('start_time','Start','datetime-local'), field('end_time','End','datetime-local'),
      field('timezone','Timezone','text',{value:'Asia/Kuala_Lumpur'}),
      field('registration_opens_at','Registration opens','datetime-local'), field('registration_closes_at','Registration closes','datetime-local'),
      field('checkin_opens_at','Check-in opens','datetime-local'), field('checkin_closes_at','Check-in closes','datetime-local')]}
    submit={v => run(async () => {
      const times = schedule(v, v.timezone);
      const epoch = recordEpoch.current;
      const receipt = await client.mutate('/events', {
        event:{title:v.title, overview:v.overview, location:v.location, start_time:times.start_time, end_time:times.end_time,
          online_quota:+v.online_quota, offline_quota:+v.offline_quota, image_file_ids:files.map(f => f.id)},
        timezone:v.timezone, registration_opens_at:times.registration_opens_at, registration_closes_at:times.registration_closes_at,
        policy:{allocation_mode:'separate_pools_offer', offer_minutes:30, walkin_pool:'offline', reminder_hours:24,
          low_demand_ratio:0.5, checkin_opens_at:times.checkin_opens_at, checkin_closes_at:times.checkin_closes_at},
      });
      if (!active.current || epoch !== recordEpoch.current) return;
      await openCreated(receipt.resource_id, epoch);
    })}>
    <details><summary>{tr('Registration limits')}</summary><Fields fields={[
      field('online_quota','Online registration places','number',{value:10,min:0}), field('offline_quota','Assisted registration places','number',{value:5,min:0})]}/></details>
    <p>{tr('Attach an event image before publishing.')}</p>
    <FilePicker runtime={runtime} purpose="event_image" operationScope="managed-create" onChange={onFiles} onBlocked={onBlocked} disabled={busy}/>
  </ActionForm>;
  if (createOnly && owner) return <section className="journey-workspace">
    <h1>{tr('Create managed event')}</h1>
    {message && <p role="status" className="notice">{message}</p>}
    {error && <p role="alert" className="notice notice-error">{tr(error)}</p>}
    {readAgain}{pendingOperations}{!loaded.createdId && createForm}
  </section>;
  if (initialRegistration && !initialGuestLookup && !guestAllowed) {
    return (
      <div className="journey-workspace" data-update-pending={writing}>
        <div className="page-heading">
          <h1>{tr(owner ? 'Review application' : 'View application')}</h1>
          <button type="button" className="button button-quiet" onClick={() => navigate(owner ? 'manage' : staff ? 'leader' : 'registrations',
            {event: eventId, ...(staff && !owner ? {} : {registration: registrationId})})}>
            {tr(owner ? 'Manage registrations' : staff ? 'Leader event workspace' : 'My registrations')}
          </button>
        </div>
        {message && <p className="notice" role="status">{message}</p>}
        {error && <p className="notice notice-error" role="alert">{tr(error)}</p>}
        {readAgain}{recordReceipt}{capacityChange && <CapacityChange {...capacityChange}/>} {pendingOperations}
        {loaded.lastRead && <p className="small muted">{tr('Last server read')} · {momentLabel(loaded.lastRead, zone)}</p>}
        {registrationReview}
      </div>
    );
  }
  const readAssignments = async () => {
    const data = await read('leaders', root + '/leaders');
    if (owner) {
      try { await read('leaderAccounts', '/accounts?scope=assignable_leaders'); }
      catch { /* Unidentified assignments remain read-only. */ }
    }
    return data;
  };
  const loadPromotion = () => run(async () => {
    const data = await read('promotion', root + '/promotion');
    if (!owner) await read('leaders', root + '/leaders');
    return data;
  });
  const outreachPanel = <details className="journey-section" ref={outreachDetails} open={owner ? undefined : true}><summary>{tr('Promotion and outreach')}</summary>
    <SectionRead ready={!!loaded.promotion} busy={busy} label="Refresh promotion"
      load={() => loaded.promotion ? manualRefresh(loadPromotion) : loadPromotion()}/>
    <p>{locale().startsWith('ms') ? 'Teks promosi memerlukan kelulusan penganjur. Perkongsian WhatsApp dilakukan secara manual.' : 'Promotion text needs organizer approval. Sharing on WhatsApp is manual.'}</p>{promotion && <><p>{tr('Status')}: {tr(promotion.state)} · {tr(promotion.paused?'Promotion paused':'Promotion active')}</p><p>{(locale().startsWith('ms') ? 'Teks promosi yang disimpan' : 'Saved promotion text')}: {promotion.text || '—'}</p>{owner&&<button className="button button-quiet" disabled={busy} onClick={()=>mutate(root+'/promotion/pause',{paused:!promotion.paused},promotion.version)}>{tr(promotion.paused?'Resume promotion':'Pause promotion')}</button>}{owner && <button className="button" disabled={busy || promotion.state === 'approved'} onClick={() => { if (window.confirm((locale().startsWith('ms') ? 'Luluskan teks promosi yang disimpan ini?' : 'Approve this saved promotion text?') + '\n\n' + promotion.text)) mutate(root + '/promotion/approve', {}, promotion.version); }}>{tr('Approve exact promotion text')}</button>}{promotion.state === 'approved' && !promotion.paused && !!promotion.public_url && (() => {
    const disclosure = tr('Fictional educational activity. No medical appointment is booked.');
    const shareText = [disclosure, promotion.approved_text, promotion.public_url].join('\n');
    return <article className="approved-flyer">
      {location.protocol !== 'https:' && <p>{tr('This local link works on this device only.')}</p>}
      <h2>{promotion.flyer_data?.title}</h2>
      <p>{disclosure}</p>
      <p>{promotion.approved_text}</p>
      <p>{promotion.flyer_data?.location} · {flyerSchedule(promotion.flyer_data)}</p>
      <a href={promotion.public_url}>{tr('Public event link')}</a>
      <p className="flyer-print-url">{promotion.public_url}</p>
      <div className="form-actions">
        <button className="button" onClick={() => run(async () => downloadApprovedFlyer(promotion))}>{tr('Download flyer')}</button>
        <button className="button button-quiet" onClick={() => window.print()}>{tr('Print flyer')}</button>
        <a className="button flyer-share" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}>{tr('Share on WhatsApp')}</a>
        <button className="text-button" onClick={() => run(async () => {
          await navigator.clipboard.writeText(shareText);
          setMessage(tr('Approved text copied.'));
        })}>{tr('Copy approved text')}</button>
      </div>
    </article>;
  })()}</>}<details><summary>{tr('Edit promotion draft')}</summary><ActionForm key={promotion?.version} title="Save promotion draft" busy={busy} fields={[field('text', 'Promotion text', 'textarea', {
        value: promotion?.text || ''
      })]} submit={v => mutate(root + '/promotion', v, promotion?.version ?? 0)} /></details>{auth.user?.role === 'leader' && <ActionForm title="Report outreach" busy={busy} fields={[field('channel', 'Channel', 'text', {
        options: ['flyer', 'whatsapp_manual', 'community_visit']
      }), field('reported_at', 'Reported at', 'datetime-local'), field('quantity', 'Self-reported quantity', 'number', {
        min: 1
      }), field('notes', 'Notes', 'textarea')]} submit={v => mutate(root + '/outreach', () => ({
        ...v,
        reported_at: zonedInputToIso(v.reported_at, current?.workflow.timezone),
        quantity: +v.quantity
      }))} />}
    <details open={owner ? undefined : true}>
      <summary>{tr('Outreach reports')}</summary>
      <SectionRead ready={!!loaded.outreach} busy={busy} label="Read outreach reports" load={() => run(async () => {
        const data = await read('outreach', root + '/outreach');
        if (owner && !loaded.leaderAccounts) {
          try { await read('leaderAccounts', '/accounts?scope=assignable_leaders'); }
          catch { /* A missing display name never permits using an internal ID. */ }
        }
        return data;
      })}/>
      {loaded.outreach?.reports.length === 0 && <p>{tr('No outreach reports yet.')}</p>}{loaded.outreach?.reports.map(report => <article className="journey-message" key={report.id}><p>{tr(channelLabels[report.channel] || 'Unavailable')} · {report.quantity} · {momentLabel(report.reported_at, current?.workflow.timezone)}</p>{owner && <p>{tr('Leader')}: {report.leader_display_name || leaderName(report.leader_id) || tr('Leader name unavailable')}</p>}<p>{report.notes}</p></article>)}
    </details>
  </details>;
  // Give the same recovery step for an unknown reference and a mismatched phone.
  const runLookup = task => run(async () => {
    const epoch = recordEpoch.current;
    try {
      return await task();
    } catch (error) {
      if (!active.current || epoch !== recordEpoch.current) return;
      if (error.status !== 429 && (error.status !== 403 ||
          !['FORBIDDEN', 'OTP_INVALID', 'OTP_EXPIRED', 'OTP_USED'].includes(error.code))) throw error;
      if (error.code === 'OTP_INVALID') throw new Error('Check the lookup code and try again.');
      setChallenge(null);
      setDemoCode('');
      if (error.status === 429) throw new Error('Too many attempts. Try again later.');
      if (error.code === 'OTP_EXPIRED') throw new Error('Your lookup code expired. Get a new code.');
      if (error.code === 'OTP_USED') throw new Error('This code was already used. Get a new code.');
      throw new Error('Check the registration reference and phone number, then try again.');
    }
  });
  const guestLookup = <details className="journey-section guest-lookup" ref={guestAccess} open={initialGuestLookup || undefined}>
    <summary>{tr('Guest lookup')}</summary>
    <p className="small muted">{tr('The code appears here. No SMS is sent and phone ownership is not verified.')}</p>
    <ActionForm key={loaded.applicationReceipt?.registration_id || ""} title="Get lookup code" busy={busy} fields={[field('registration_id', 'Registration reference', 'text', {
        value: registrationId
      }), field('phone', 'Phone', 'tel')]} submit={v => {
        if (lock.current) return;
        const epoch = ++recordEpoch.current;
        setGrant(null);
        setReceiptForRecord(false);setRetryRead(null);
        setChallenge(null);
        setDemoCode('');
        setReadingGuest(false);
        setCorrectionFiles(null);
        dirtyForm.current = null;
        setCorrectionBlocked(false);
        setLoaded(old => ({...old, registration: null}));
        setRegistrationId(v.registration_id);
        return runLookup(async () => {
          const value = await client.publicPost('/guest-access/challenges', {...v, purpose: 'manage_booking'});
          if (!active.current || epoch !== recordEpoch.current) return;
          setChallenge({...value, reference: v.registration_id});
          setMessage(tr('Your lookup code is ready.'));
        });
      }} />
    {challenge && <>
      <div className="guest-code">
        <button type="button" className="button button-quiet" disabled={busy}
          aria-expanded={!!demoCode} onClick={() => {
            if (demoCode) { setDemoCode(''); return; }
            runLookup(async () => {
              const v = await client.publicGet('/guest-access/challenges/' + challenge.challenge_id + '/demo-message', {
                headers: {'X-Demo-Challenge': challenge.demo_access_token},
              });
              setDemoCode(v.code);
            });
          }}>{tr(demoCode ? 'Hide code' : 'Show simulated message')}</button>
        {demoCode && <p role="status">{tr("Lookup code")}: <strong>{demoCode}</strong></p>}
      </div>
      <ActionForm title="Open application" busy={busy} fields={[field('code', 'Lookup code')]} submit={(v, form) => runLookup(async () => {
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
          setMessage(tr('Application access granted.'));
        })} /></>}</details>;
  if (initialGuestLookup && guestAllowed) {
    return <div className="journey-workspace" data-update-pending={writing}>
      <h1>{tr('Check my application')}</h1>
      {message && <p className="notice" role="status">{message}</p>}
      {error && <p className="notice notice-error" role="alert">{tr(error)}</p>}
      {readAgain}{recordReceipt}{guestLookup}
      {guestReference && loaded.lastRead && <p className="small muted">{tr('Last server read')} · {momentLabel(loaded.lastRead, zone)}</p>}
      {guestReference && registrationReview}
      {pendingOperations}
    </div>;
  }
  return <div data-update-pending={writing} className={"journey-workspace" + (staff ? " staff-workspace" : " public-application") + (owner && openEventWorkspace ? " organizer-workbench" : "")} onInputCapture={markDirty}><div className="page-heading"><div><h1>{tr(owner ? 'Manage registrations' : staff ? 'Leader event workspace' : applicationTitle)}</h1>{staff && !owner && !eventId && <p>{tr('Choose an assigned event to share approved materials and report outreach.')}</p>}</div><button className="button button-quiet" onClick={() => navigate('events')}>{tr('Browse events')}</button></div>
 {staff && <nav className="form-actions journey-task-actions" aria-label={tr('Staff tools')}>
   {owner && <button type="button" className="button journey-primary-task" aria-controls={receiptId + '-review'} onClick={() => {
     const section = registrationDetails.current;
     if (!section) return;
     section.open = true;
     section.querySelector('summary')?.focus({preventScroll:true});
     section.scrollIntoView?.({block:'start'});
   }}>{tr('Review applications')}</button>}
   {owner && current && <>{eventId && openEventWorkspace && <button type="button" className="button button-quiet" onClick={() => {
     const details = policySection.current?.querySelector('details');
     if (!details) return; details.open = true; details.querySelector('summary')?.focus({preventScroll:true}); details.scrollIntoView?.({block:'start'});
   }}>{tr('Waitlist policy')}</button>}<button type="button" className="button button-quiet" onClick={() => {
     if (!outreachDetails.current) return; outreachDetails.current.open = true; outreachDetails.current.querySelector('summary')?.focus({preventScroll:true}); outreachDetails.current.scrollIntoView?.({block:'start'});
   }}>{tr('Promotion')}</button><button type="button" className="button button-quiet" onClick={() => {
     if (!editSection.current) return; editSection.current.open = true; editSection.current.querySelector('summary')?.focus({preventScroll:true}); editSection.current.scrollIntoView?.({block:'start'});
   }}>{tr('Event changes')}</button></>}
   {!owner && <button type="button" className="button button-quiet" onClick={() => navigate('offline', {event: eventId})}>{tr('Offline drafts')}</button>}
   {current && <button type="button" className="button button-quiet" aria-controls={receiptId + '-attendance'} onClick={() => {
     const section = attendanceSection.current;
     if (!section) return;
     section.open = true;
     section.querySelector('summary')?.focus({preventScroll:true});
     section.scrollIntoView?.({block:'start'});
   }}>{tr('Check in')}</button>}
 </nav>}
 {!staff && loaded.lastRead && <p className="small muted">{tr('Last server read')} · {momentLabel(loaded.lastRead, zone)}</p>}
 <div aria-live="polite">
   {message && <p className="notice">{message}</p>}
   {loaded.applicationReceipt && <section className="notice" ref={receiptRef} tabIndex={-1}
     aria-labelledby={receiptId + '-title'} aria-describedby={receiptId + '-reference ' + receiptId + '-scope'}>
     <h2 id={receiptId + '-title'}>{tr(loaded.applicationReceipt.historical
       ? 'Original application receipt' : bookingLabel(loaded.applicationReceipt.status))}</h2>
     <p id={receiptId + '-reference'}>{tr('Keep your application reference')}: <strong>{loaded.applicationReceipt.registration_id}</strong></p>
     <p id={receiptId + '-scope'}>{tr(loaded.applicationReceipt.historical
       ? 'This receipt shows the original submission. Open the application for its current status.'
       : 'An application does not confirm a place.')}</p>
     <button type="button" className="button" onClick={() => setApplicationModal(true)}>{tr('Open application receipt')}</button>
     {guestAllowed && <p>{tr('Use your reference in Guest lookup to reopen this application.')}</p>}
   </section>}
   {error && <p className="notice notice-error" role="alert" ref={errorRef} tabIndex={-1}>{tr(error)}</p>}
 </div>
 {applicationModal && loaded.applicationReceipt && applicationEvent && (
   <ApplicationSuccess
     eventTitle={applicationEvent.title}
     reference={loaded.applicationReceipt.registration_id}
     runtime={auth.user ? runtime : undefined}
     submittedAt={loaded.applicationReceipt.recorded_at && momentLabel(loaded.applicationReceipt.recorded_at, zone)}
     status={loaded.applicationReceipt.status} historical={loaded.applicationReceipt.historical}
     submittedName={loaded.applicationReceipt.submittedName}
     participantName={!loaded.applicationReceipt.historical && person?.id === loaded.applicationReceipt.registration_id ? personName : undefined}
     canViewDocuments={!!auth.user} nextLabel="View application"
     files={loaded.applicationReceipt.files}
     onDismiss={dismissApplication}
     onView={viewApplication}
     onDone={() => { setApplicationModal(false); navigate('event', {event: eventId}); }}
   />
 )}
 {recordReceipt}{readAgain}{capacityChange && <CapacityChange {...capacityChange}/>} {pendingOperations}
 <section className={"journey-section" + (staff ? " staff-event" : "")}>
   {staff && current ? <><h2>{current.event.title}</h2>
     <p>{current.event.location} · {momentLabel(current.event.start_time, current.workflow.timezone)}</p>
     <p>{tr('Event status')}: {tr(current.workflow.state)}</p>
   </> : (staff || !loaded.publicEvent) && <h2>{tr(staff && !eventId ? (owner ? 'Your events' : 'Assigned events') : 'Selected event')}</h2>}
   {!staff && loaded.publicEvent && <PublicEventContext event={loaded.publicEvent} waitingList={waitingList && !loaded.applicationReceipt}/>} {(staff||!eventId)&&<><button className="button button-quiet" disabled={busy} onClick={() => loadEventOptions()}>{tr(staff && loaded.eventOptions ? 'Refresh event list' : 'Choose an event')}</button><label>{tr('Event')}<select value={eventId} disabled={busy} onChange={e => {
          const selectedEvent = e.target.value;
          recordEpoch.current++;
          if (selectedEvent) {
            const selected = loaded.eventOptions?.find(row => row.public_id === selectedEvent);
            if (staff && !selected?.workflow) {
              navigate(owner ? 'edit' : 'event', {event:selectedEvent});
              return;
            }
            const destination = auth.user?.role === 'organizer' ? 'operations'
              : auth.user?.role === 'leader' ? 'leader' : 'apply';
            navigate(destination, {event: selectedEvent});
          }
          setEventId(selectedEvent);setSelectedDetail(false);setRegistrationId('');setReceiptForRecord(false);
          setRetryRead(null);setCapacityChange(null);dirtyForm.current = null;
          setApplicationFiles([]);setCorrectionFiles(null);
          setLoaded(old => ({
            eventOptions: old.eventOptions
          }));
          setGrant(null);
          setChallenge(null);
          setDemoCode('');
        }}><option value="">{tr('Select event')}</option>{eventId && !loaded.eventOptions?.some(e => e.public_id === eventId) && <option value={eventId}>{current?.event.title || loaded.publicEvent?.title || tr('Selected event')}</option>}{loaded.eventOptions?.map(e => <option value={e.public_id} key={e.public_id}>{e.title}{loaded.eventOptions.some(other => other.public_id !== e.public_id && other.title === e.title) && e.start_time && ' · ' + momentLabel(e.start_time, e.workflow?.timezone)}</option>)}</select></label>{owner && loaded.eventOptionsPages > 1 && <div className="pagination"><button type="button" disabled={busy || loaded.eventOptionsPage <= 1} onClick={() => loadEventOptions(loaded.eventOptionsPage - 1)}>{tr('Previous page')}</button><span>{tr('Page')} {loaded.eventOptionsPage} {tr('of')} {loaded.eventOptionsPages}</span><button type="button" disabled={busy || loaded.eventOptionsPage >= loaded.eventOptionsPages} onClick={() => loadEventOptions(loaded.eventOptionsPage + 1)}>{tr('Next page')}</button></div>}</>}{staff && eventId && <button className="button button-quiet" disabled={busy} onClick={() => manualRefresh(openEventWorkspace ? openSelectedEvent : loadEvent)}>{tr(current ? 'Refresh event' : 'Read current event')}</button>}
   {current && <button className="text-button" onClick={() => navigate('event', {event: eventId})}>{tr('View public event')}</button>}
 </section>
 {!owner && staff && !eventId && loaded.eventOptions?.length === 0 && <p>{tr('No events are currently assigned to you. Ask an Organizer about an assignment.')}</p>}
 {!owner && staff && current && <section className="journey-section"><h2>{tr('Your assignment')}</h2>
   {ownAssignment && Number.isFinite(ownAssignment.reserved_quota) && <p>{tr('Reserved quota')}: {ownAssignment.reserved_quota}</p>}
   {loaded.stats?.quota?.offline && <p>{tr('Assisted registration places')}: {loaded.stats.quota.offline.allocatable_for_viewer ?? tr('Unavailable')} · {tr('Your remaining reservation')}: {loaded.stats.quota.offline.reserved_remaining_by_leader?.[staffActor.id] ?? tr('Unavailable')}</p>}
   {loaded.stats?.instruction?.text && <p><strong>{tr('Leader instruction')}</strong><br/>{loaded.stats.instruction.text}</p>}

   <div className="form-actions"><button type="button" className="button" onClick={() => { const section=applicationDetails.current; if(section){section.open=true;section.querySelector('summary')?.focus();section.scrollIntoView?.({block:'start'});} }}>{tr('Start an assisted application')}</button></div>
 </section>}
 {!owner && staff && current && outreachPanel}
 {owner && eventId && openEventWorkspace && <>
   <section className="journey-section organizer-overview" aria-labelledby={receiptId + '-overview'}>
     <h2 id={receiptId + '-overview'}>{tr('Applications and places')}</h2>
     {loaded.registrationOptions && <section className="organizer-pending" aria-labelledby={receiptId + '-pending'}>
       <h3 id={receiptId + '-pending'}>{tr('Pending review')}</h3>{(() => {
         const rows = loaded.registrationOptions.filter(r => r.status === 'pending' && (r.event_public_id ? r.event_public_id === eventId : (current && r.event_id != null && current.event.id != null && r.event_id === current.event.id)));
         return rows.length ? <><ul>{rows.slice(0,3).map(row => {
           const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
           return <li key={row.id}><span>{name}</span>
             <button type="button" className="text-button" aria-label={tr('Review application for {{name}}', {name})} onClick={() => {
               const openReview = () => {
                 const section = registrationDetails.current;
                 if (!section) return;
                 section.open = true;
                 section.querySelector('summary')?.focus({preventScroll:true});
                 section.scrollIntoView?.({block:'start'});
               };
               if (row.id === registrationId && selectedDetail) {
                 openReview();
                 return;
               }
               manualRefresh(() => {
                 recordEpoch.current++; setError(''); setMessage(''); setCorrectionFiles(null); setCorrectionBlocked(false); setSelectedDetail(true); setRetryRead(null); setReceiptForRecord(false); setRegistrationId(row.id); setLoaded(old => ({...old, registration:null}));
                 openReview();
               });
             }}>{tr('Review application')}</button>
           </li>;
         })}</ul>{rows.length > 3 && <p>{tr('More applications are available in the review list.')}</p>}</> : <p>{tr('No applications are awaiting review for this event.')}</p>;
       })()}</section>}
     {loaded.stats?.counts && loaded.stats.quota?.online && loaded.stats.quota?.offline ? <>
     <div className="managed-pools">
       {['online','offline'].map(pool => {
         const value = loaded.stats.quota[pool];
         return <CapacityPool pool={pool} key={pool} view="organizer" value={{...value,
           available: value.remaining_total ?? value.available,
           allocatable: value.allocatable_for_viewer ?? value.allocatable}}/>;
       })}
     </div>
     <details className="organizer-pools"><summary>{tr('Capacity and totals')}</summary>
     <dl className="organizer-counts">
       {[['Pending review', loaded.stats.counts.pending], ['Confirmed', loaded.stats.counts.approved], ['Waiting list', loaded.stats.counts.waiting], ['Offer holds', loaded.stats.counts.offer_holds]].map(([label, count]) => <div key={label}><dt>{tr(label)}</dt><dd>{Number.isInteger(count) ? count : '—'}</dd></div>)}
     </dl><div className="organizer-table-scroll"><table><caption className="sr-only">{tr('Places by pool')}</caption><thead><tr><th scope="col">{tr('Pool')}</th><th scope="col">{tr('Confirmed')} / {tr('Total places')}</th><th scope="col">{tr('Offer holds')}</th><th scope="col">{tr('Available')}</th><th scope="col">{tr('Reserved places remaining')}</th><th scope="col">{tr('Assignable places')}</th></tr></thead><tbody>{['online','offline'].map(pool => { const q = loaded.stats.quota[pool]; const value = v => Number.isInteger(v) ? v : '—'; return <tr key={pool}><th scope="row">{tr(poolName(pool))}</th><td data-label={tr('Confirmed') + ' / ' + tr('Total places')}>{value(q.approved)} / {value(q.capacity)}</td><td data-label={tr('Offer holds')}>{value(q.offer_holds)}</td><td data-label={tr('Available')}>{value(q.remaining_total ?? q.available)}</td><td data-label={tr('Reserved places remaining')}>{value(q.reserved_remaining)}</td><td data-label={tr('Assignable places')}>{value(q.allocatable_for_viewer ?? q.allocatable)}</td></tr>; })}</tbody></table></div><p>{tr('Available places include unused reservations; assignable places exclude places reserved for others.')}</p></details></> : <p role="status">{tr(busy ? 'Reading event capacity…' : 'Current availability is unavailable.')}</p>}
   </section>
   {registrationReview}
   <div ref={policySection}><OrganizerWaitlistPolicy key={auth.user.id + eventId} runtime={runtime} user={auth.user} eventId={eventId} /></div>
 </>}
 {staff&&eventId&&current&&<details key={eventId} className="journey-section" ref={attendanceSection} tabIndex={-1} id={receiptId + "-attendance"}><summary>{tr('Check-in')}</summary><AttendanceWorkspace key={staffActor.id+eventId} runtime={runtime} client={client} actor={staffActor} eventId={eventId} onError={setError} onQueueState={setAttendanceBlocked}/></details>}
 {owner && !openEventWorkspace && <details className="journey-section"><summary>{tr('Create managed event')}</summary>{createForm}</details>}
 {owner && current && <details ref={editSection} open={initialMode === 'edit' || undefined} className="journey-section"><summary>{tr('Workflow and event changes')}</summary><ActionForm key={current.workflow.version} title="Edit event" busy={busy} blocked={editBlocked || ['completed','cancelled'].includes(current.workflow.state)} fields={[field('title', 'Event title', 'text', {
        value: current.event.title
      }), field('overview', 'Overview', 'textarea', {
        value: current.event.overview
      }), field('location', 'Location', 'text', {
        value: current.event.location
      }), ...[
        ['start_time','Start',current.event.start_time], ['end_time','End',current.event.end_time],
        ['registration_opens_at','Registration opens',current.workflow.registration_opens_at],
        ['registration_closes_at','Registration closes',current.workflow.registration_closes_at],
        ['checkin_opens_at','Check-in opens',current.policy?.checkin_opens_at],
        ['checkin_closes_at','Check-in closes',current.policy?.checkin_closes_at],
      ].filter(([, , value]) => !!value).map(([name,label,value]) => field(name,label,'datetime-local',
        {value:editableTime(value, current.workflow.timezone)})),field('timezone','Timezone','text',{value:current.workflow.timezone}),field('online_quota', 'Online registration places', 'number', {
        value: current.event.online_quota,
        min: 0
      }), field('offline_quota', 'Assisted registration places', 'number', {
        value: current.event.offline_quota,
        min: 0
      })]} submit={v => mutate(root + '/edit', () => {
        const times = schedule(v, v.timezone);
        if (!times.checkin_opens_at && (Date.parse(times.start_time) !== Date.parse(current.event.start_time) ||
            Date.parse(times.end_time) !== Date.parse(current.event.end_time)))
          throw new Error('Use Postpone event to change the dates and check-in window together.');
        return {event:{title:v.title, overview:v.overview, location:v.location,
          start_time:times.start_time, end_time:times.end_time, online_quota:+v.online_quota, offline_quota:+v.offline_quota,
          image_file_ids:editFiles.map(f=>f.id)}, timezone:v.timezone, registration_opens_at:times.registration_opens_at,
          registration_closes_at:times.registration_closes_at, ...(times.checkin_opens_at && {checkin_opens_at:times.checkin_opens_at,
            checkin_closes_at:times.checkin_closes_at})};
      }, eventVersion)}><FilePicker key={current.workflow.version} runtime={runtime} purpose="event_image" disabled={busy} operationScope={'managed-edit:' + eventId} initialFiles={current.event.image_files||[]} onChange={editFilesChanged} onBlocked={editBlockedChanged}/></ActionForm><div className="form-actions"><button className="button" disabled={busy || current.workflow.state !== 'draft'} onClick={() => { if (window.confirm((locale().startsWith('ms') ? 'Terbitkan acara yang disimpan ini?' : 'Publish this saved event?') + '\n\n' + [current.event.title, current.event.overview, current.event.location, current.event.start_time, current.event.end_time, current.workflow.timezone, tr(poolName('online')) + ': ' + current.event.online_quota, tr(poolName('offline')) + ': ' + current.event.offline_quota].join('\n'))) mutate(root + '/publish', {}, eventVersion); }}>{tr('Publish')}</button><button className="button button-quiet" disabled={busy || current.workflow.state !== 'postponed'} onClick={() => mutate(root + '/resume', {
          notice: 'Synthetic event resumed.'
        }, eventVersion)}>{tr('Resume event')}</button></div><ActionForm title="Postpone event" busy={busy} blocked={['completed','cancelled'].includes(current.workflow.state)} fields={[field('start_time', 'New start', 'datetime-local'), field('end_time', 'New end', 'datetime-local'), field('registration_closes_at', 'Registration closes', 'datetime-local'), field('checkin_opens_at', 'Check-in opens', 'datetime-local'), field('checkin_closes_at', 'Check-in closes', 'datetime-local'), field('notice', 'Change notice', 'textarea')]} submit={v => mutate(root + '/postpone', () => ({...schedule(v, current.workflow.timezone, current.workflow.registration_opens_at), notice:v.notice}), eventVersion)} /><ActionForm title="Cancel event" busy={busy} blocked={['completed','cancelled'].includes(current.workflow.state)} fields={[field('reason', 'Cancellation reason', 'textarea')]} submit={v => mutate(root + '/cancel', v, eventVersion)} /></details>}
 {staff && eventId && <details className="journey-section"><summary>{tr('Leader assignments and referral')}</summary>
   <SectionRead ready={!!loaded.leaders && (!owner || !!loaded.leaderAccounts)} busy={busy}
     label="Refresh assignments" load={() => run(readAssignments)}/>
   {loaded.leaders?.leaders.length === 0 && <p>{tr('No leader assignments yet.')}</p>}
   {loaded.leaders?.leaders.map(leader => {
     const name = leaderName(leader.leader_id);
     return <article key={leader.leader_id} className="leader-assignment">
       <div>
         <p>{name || tr('Leader name unavailable')} · {tr('Reserved quota')}: {leader.reserved_quota} · {tr(leader.active ? 'Active' : 'Inactive')}</p>
         {leader.active && leader.public_url && <a href={leader.public_url}>{tr('Public referral link')}</a>}
       </div>
       {owner && <button className="button button-quiet" disabled={busy || !name} onClick={() => {
         if (!leader.active || window.confirm((locale().startsWith('ms') ? 'Batalkan penugasan untuk' : 'Revoke assignment for') + ' ' + name + '?'))
           mutate(root + '/leaders/' + leader.leader_id, {active: !leader.active}, leader.version);
       }}>{tr(leader.active ? 'Revoke assignment' : 'Activate assignment')}</button>}
     </article>;
   })}
   {owner && current && <ActionForm title="Assign leader" busy={busy} blocked={!loaded.leaderAccounts}
     fields={[field('reserved_quota', 'Reserved quota', 'number', {min: 0})]}
     submit={v => mutate(root + '/leaders', {
       leader_id: v.leader_id,
       reserved_quota: +v.reserved_quota,
       active: true
     }, eventVersion)}>
     {!loaded.leaderAccounts && !busy && loaded.leaders &&
       <button type="button" className="text-button" onClick={() => run(() => read('leaderAccounts', '/accounts?scope=assignable_leaders'))}>{tr('Retry')}</button>}
     <label>{tr('Leader')}<select name="leader_id" required>
       {loaded.leaderAccounts?.accounts.filter(a => a.role === 'leader' && a.enabled).map(a => <option key={a.id} value={a.id}>{a.username}</option>)}
     </select></label>
   </ActionForm>}
 </details>}
 {owner && current && outreachPanel}
 {staff && eventId && <details className="journey-section"><summary>{tr('Demand, quota and instructions')}</summary>
   <SectionRead ready={!!loaded.stats} busy={busy} label="Read current statistics" load={() => loaded.stats ? manualRefresh(() => run(() => read('stats', root + '/stats'))) : run(() => read('stats', root + '/stats'))}/>
   {loaded.stats && <Statistics data={loaded.stats} actor={staffActor} />} {owner && current && loaded.stats && <><ActionForm key={loaded.stats?.as_of_utc} title="Save leader instruction" busy={busy} fields={[field('text', 'Instruction', 'textarea', {
          value: loaded.stats?.instruction?.text
        })]} submit={v => mutate(root + '/instruction', v, eventVersion)} /><button className="button button-quiet" disabled={busy} onClick={() => mutate(root + '/alerts', {}, eventVersion)}>{tr('Process demand alerts')}</button></>}</details>}
 {(!loaded.applicationReceipt || staff) && <ApplicationSection className="journey-section application-primary" ref={applicationDetails}>
   {staff && <summary>{tr('Your application')}</summary>}
   {!loaded.applicationReceipt && <>
     {!staff && (guestAllowed || auth.user?.role === 'user') && <IdentityRow user={auth.user}
       action={<button type="button" className="text-button" disabled={busy || attachmentBlocked} onClick={() => {
         const form = applicationDetails.current?.querySelector('form');
         const changed = form && [...form.elements].some(input =>
           input.matches('input:not([type="hidden"]),select,textarea') &&
           (input.type === 'radio' || input.type === 'checkbox' ? input.checked !== input.defaultChecked :
             input.tagName === 'SELECT' ? [...input.options].some(opt => opt.selected !== opt.defaultSelected &&
               (opt.defaultSelected || input.selectedIndex !== 0)) : input.value !== input.defaultValue));
         if (!identityGuarded && (changed || applicationFiles.length) && !window.confirm(tr('Leave this application? Unsaved details may be lost.'))) return;
         navigate(guestAllowed ? 'login' : 'profile', {event: eventId, ref: initialRef});
       }}>{tr(guestAllowed ? 'Log in' : 'Switch account')}</button>}/>}
     <p className="small muted">{tr('Use sample details only. No medical appointment will be made.')}</p>
     {staff && closed && <p role="status" className="notice">{tr(applicationWindow)}</p>}
     {waitingList && <p role="status">{tr('Approved applications join the waiting list automatically.')}</p>}
   </>}
   {loaded.applicationReceipt ? (
     staff && <button type="button" className="button button-quiet" disabled={busy} onClick={() => {
       setLoaded(old => ({...old, applicationReceipt: null}));
       setApplicationFiles([]);
       setApplicationForm(value => value + 1);
     }}>{tr('Start another application')}</button>
   ) : (
      <ApplicationDraftBoundary auth={auth} eventId={eventId} referral={initialRef} files={applicationFiles}
        pending={pending.some(row => row.path === root + '/applications')}>{({initialFiles}) => <ActionForm
        key={applicationForm}
        title="Submit application"
        button={applicationAction}
        busy={busy} blocked={closed || !eventId || !applicationEvent || attachmentBlocked ||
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
       <fieldset className="application-fields-group application-columns" disabled={busy || closed}>
         <ApplicationGuide hasFiles={!!auth.user}/>
         <div className="application-entry">
         <ParticipantFields preserveNationalId={auth.user?.role === 'user'} account={auth.user} />
         {referral && <p>{tr('Referred by')}: {referral.leader_display_name}</p>}
         {staff && !initialRef && <ApplicationOptions label="Source" name="source_kind" choices={applicationSources} defaultValue="unknown" />}
         {guestAllowed && <p className="small">{tr('Sign in before applying to attach optional documents, or continue as a guest without files.')}</p>}
          {auth.user && <FilePicker runtime={runtime} initialFiles={initialFiles} operationScope={'application:' + eventId} purpose="supporting_document" allowDemoSample ref={applicationPicker}
           onChange={applicationChanged} onBlocked={attachmentChanged} disabled={busy} />}
         </div>
         <ApplicationSummary requireComplete runtime={auth.user ? runtime : undefined} files={applicationFiles}
           source={referral?.leader_display_name} />
       </fieldset>
      </ActionForm>}</ApplicationDraftBoundary>
    )}
  </ApplicationSection>}
  {(!owner || !eventId || !openEventWorkspace) && (!guestAllowed || guestReference) && registrationReview}
 {guestAllowed && guestLookup}
 {owner && current && <details className="journey-section"><summary>{locale().startsWith('ms') ? 'Tawaran dan peringatan' : 'Offers and reminders'}</summary><div className="form-actions">{[['offers/reconcile', 'Reconcile offers'], ['reminders', 'Process due reminders']].map(([path, label]) => <button key={path} className="button button-quiet" disabled={busy} onClick={() => mutate(root + '/' + path, {}, eventVersion)}>{tr(label)}</button>)}</div><details className="organizer-diagnostics"><summary>{locale().startsWith('ms') ? 'Pengurusan penghantaran' : 'Delivery management'}</summary>
      <SectionRead ready={!!loaded.outbox} busy={busy} label="Refresh delivery records"
        load={() => run(() => read('outbox', '/outbox?event_public_id=' + encodeURIComponent(eventId)))}/>
      {loaded.outbox?.messages.length === 0 && <p>{tr('No delivery records yet.')}</p>}
      {loaded.outbox?.messages.map(m => <article className="journey-message" key={m.id}><h3>{tr(m.kind)} · {notificationStatus(m)}</h3><p>{m.recipient_hint} · {m.message}</p><small>{m.scheduled_at || m.created_at}</small>{notificationState(m) === 'failed' && !m.provider_id && <button className="button button-small" disabled={busy} onClick={() => mutate('/outbox/' + m.id + '/retry', {}, m.version)}>{tr('Retry failed Demo message')}</button>}</article>)}</details></details>}
 {staff && current && <details className="journey-section"><summary>{tr('Attendance and closeout')}</summary>{owner && <><ActionForm title="Register eligible walk-in" busy={busy} blocked={['completed','cancelled'].includes(current.workflow.state)} fields={[...applicationFields, field('eligibility_note', 'Synthetic eligibility review note', 'textarea')]} submit={v => mutate(root + '/walkins', () => ({
          application: appCopy(v),
          eligibility_confirmed: true,
          eligibility_note: v.eligibility_note
        }), eventVersion)}><RegistrationGroups /><p>{tr('Submitting explicitly confirms synthetic eligibility review. A cancelled booking is not reused.')}</p></ActionForm>
    <SectionRead ready={!!loaded.closeout} busy={busy} label="Read closeout preview"
      load={() => run(() => read('closeout', root + '/closeout'))}/>
    {loaded.closeout && <Closeout data={loaded.closeout} actor={staffActor} />} <ActionForm title="Finalize completed event" busy={busy} blocked={['completed','cancelled'].includes(current.workflow.state) || !loaded.closeout || loaded.closeout.blockers.length > 0 || attendanceBlocked || pending.some(row=>row.path.startsWith(root+"/attendance"))} fields={[field('attestation', 'Local attendance reconciliation', 'text', {
          options: ['not confirmed', 'all local actions reconciled']
        })]} submit={v => run(async()=>{
          if ([...dirtyForms.current].some(form => form.isConnected && form.dataset.submitting !== 'true')) {
            setError(locale().startsWith('ms') ? 'Simpan atau buang perubahan borang sebelum tindakan lain.' : 'Save or discard the unsaved form before another action.'); return;
          }
          const attendanceStore=createAttendanceStore();
          const unresolved=await attendanceStore.unresolved(staffActor,eventId);await attendanceStore.close();
          const unsyncedForms=(await runtime.offline.drafts(staffActor)).some(row=>row.event_public_id===eventId&&['draft','pending_sync','syncing','needs_review'].includes(row.state));
          if (unresolved || unsyncedForms || v.attestation !== 'all local actions reconciled' || Object.keys(localStorage).some(key=>key.startsWith(`rose.demo.synthetic.attendance.${actorId}.${eventId}.`)) || pending.some(row=>row.path.startsWith(root+'/attendance'))) {
            setError(tr('Confirm local reconciliation first.'));
            return;
          }
           const epoch = recordEpoch.current;
           await client.mutate(root + '/closeout', {attendance_reconciled:true,no_unregistered_local_actions:true},loaded.closeout.version);
           if (!active.current || epoch !== recordEpoch.current) return;
           setMessage(tr('Saved by server.') + ' · ' + tr('Finalize completed event'));
           const refresh = async () => {
             await read('event', root, epoch);
             await read('closeout', root + '/closeout', epoch);
             setRetryRead(null);
             setMessage(tr('Finalize completed event') + ' · ' + tr('Updated from server.'));
           };
           setRetryRead(() => refresh);
           await refresh();
        })} /></>}</details>}
 {owner && <details className="journey-section"><summary>{tr('Synthetic account management')}</summary>
    <SectionRead ready={!!loaded.accounts} busy={busy} label="Refresh accounts"
      load={() => run(() => read('accounts', '/accounts'))}/>
    <ActionForm title="Create synthetic account" busy={busy} fields={[field('username', 'Namespace username'), field('password', 'Temporary password', 'password'), field('role', 'Role', 'text', {
        options: ['user', 'leader', 'organizer']
      })]} submit={async (v, form) => {
        const result = await mutate('/accounts', {
          ...v,
          synthetic: true
        });
        if (result) form.reset();
        else form.elements.namedItem('password').value = '';
      }} />{loaded.accounts?.accounts.map(account => <article className="journey-message" key={account.id}><strong>{account.username}</strong><p>{account.role} · {tr(account.enabled ? 'Enabled' : 'Disabled')}</p><button className="button button-quiet" disabled={busy} onClick={() => mutate('/accounts/' + account.id + '/access', {
          enabled: !account.enabled
        }, account.version)}>{tr(account.enabled ? 'Disable account' : 'Enable account')}</button></article>)}</details>}
 </div>;
}
function PoolPlaces({data}) {
  return ['online','offline'].map(pool => {
    const q = data.quota[pool];
    return q && Number.isInteger(q.allocatable) ? <p key={pool}>{tr(poolName(pool))} · {tr('Assignable places')}: {q.allocatable_for_viewer ?? q.allocatable}
      {' · '}{tr('Reserved places remaining')}: {q.reserved_remaining}</p> : null;
  });
}
function CapacityChange({before, after}) {
  return <details className="organizer-diagnostics"><summary>{tr('Places before and after refresh')}</summary>{['online','offline'].map(pool => {
    const a = before.quota?.[pool], b = after.quota?.[pool];
    if (!a || !b) return null;
    return <p key={pool}>{tr(poolName(pool))} · {tr('Confirmed')}: {a.approved} → {b.approved} · {tr('Offer holds')}: {a.offer_holds} → {b.offer_holds}
      {' · '}{tr('Total places')}: {a.capacity} → {b.capacity}
      {' · '}{tr('Available')}: {a.remaining_total ?? a.available} → {b.remaining_total ?? b.available}</p>;
  })}</details>;
}
function Statistics({
  data, actor
}) {
  if (!data.counts || !data.quota?.online || !data.quota?.offline || !data.attribution || !data.alert || !data.instruction) return <p role="status">{tr('Statistics unavailable. Refresh to retry.')}</p>;
  return <section><p>{tr('As of')}: {data.as_of_utc}</p><div className="journey-metrics">{Object.entries(data.counts).map(([name, value]) => <div key={name}><strong>{value}</strong><span>{tr(metricName(name))}</span></div>)}</div>{['online', 'offline'].map(pool => <p key={pool}>{tr(poolName(pool))}: {tr('Confirmed')} {data.quota[pool].approved} / {data.quota[pool].capacity} · {tr('Offer holds')} {data.quota[pool].offer_holds} · {tr('Available')} {data.quota[pool].available}</p>)}<PoolPlaces data={data}/><p>{tr('Attribution')}: {tr('direct')} {data.attribution.direct} · {tr('leader_referral')} {data.attribution.leader_referral} · {tr('unknown')} {data.attribution.unknown}</p><LeaderBreakdown data={data.leader_breakdown} actor={actor} total={data.counts.applications}/><p>{tr('Demand alert')}: {tr(data.alert.state)} · {tr('Threshold')} {data.alert.threshold} · {tr('Observed ratio')} {data.alert.observed_ratio}</p><p>{tr('Leader instruction')}: {data.instruction.text || tr('No instruction yet')}</p></section>;
}
function Closeout({
  data, actor
}) {
  return <section><p>{tr('As of')}: {data.as_of_utc} · {tr(data.state)}</p><div className="journey-metrics">{Object.entries(data.totals).map(([name, value]) => <div key={name}><strong>{value}</strong><span>{tr(metricName(name))}</span></div>)}</div><p>{tr('Attribution')}: {tr('direct')} {data.attribution?.direct??'—'} · {tr('leader_referral')} {data.attribution?.leader_referral??'—'} · {tr('unknown')} {data.attribution?.unknown??'—'}</p><LeaderBreakdown data={data.leader_breakdown} actor={actor} total={data.totals.applications}/><p>{tr('Pending attendance')}: {data.pending_attendance_count} · {tr('Active offers')}: {data.active_offer_count}</p>{data.blockers.map(code => <p role="alert" key={code}>{({PENDING_ATTENDANCE: ['Attendance actions need reconciliation.', 'Tindakan kehadiran perlu diselaraskan.'], ACTIVE_OFFERS: ['Resolve active offers before finalizing.', 'Selesaikan tawaran aktif sebelum menamatkan acara.'], EVENT_NOT_ENDED: ['The event has not ended.', 'Acara belum tamat.'], EVENT_NOT_PUBLISHED: ['The event must be published before finalizing.', 'Acara mesti diterbitkan sebelum ditamatkan.']})[code]?.[locale().startsWith('ms') ? 1 : 0] || (locale().startsWith('ms') ? 'Penutupan tidak tersedia. Muat semula dan semak acara.' : 'Closeout is unavailable. Refresh and review the event.')}</p>)}</section>;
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
  return row.leader_display_name?.trim() || tr('Leader name unavailable');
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

function PublicEventContext({event, waitingList}) {
  const zone = event.workflow?.timezone || 'Asia/Kuala_Lumpur';
  const format = value => momentLabel(value, zone);
  return <article className="application-event-context">
    <details>
      <summary aria-label={tr('Registration details') + ' · ' + event.title}>
        <span className="application-context-title">
          <strong>{event.title}</strong>
          {waitingList && <span className="status status-waiting">{tr('Waiting list open')}</span>}
          <span className="small muted">{event.location} · {format(event.start_time)}</span>
        </span>
      </summary>
      <p>{event.overview}</p>
      {Number.isInteger(event.online_quota) && Number.isInteger(event.offline_quota) &&
        <p>{tr('Total places')}: {event.online_quota + event.offline_quota}</p>}
      <p>{tr('Ends')}: {format(event.end_time)}</p>
      {event.workflow?.registration_opens_at && <p>{tr('Registration opens')}: {format(event.workflow.registration_opens_at)}</p>}
      {event.workflow?.registration_closes_at && <p>{tr('Registration closes')}: {format(event.workflow.registration_closes_at)}</p>}
    </details>
  </article>;
}
