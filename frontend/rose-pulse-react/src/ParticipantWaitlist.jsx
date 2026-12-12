import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import './participant.css';
import './booking-polish.css';
import {locale, tr} from './i18n/index.js';
import {waitlistRequest} from './waitlist-api.js';
import {createJourneyClient} from './journey-api.js';
import {InlineSaveState} from './InlineSaveState.jsx';
import {bookingDisplay} from './display-state.js';

export const validPreference = data => Number.isSafeInteger(data?.version) && data.version >= 0 &&
  typeof data.editable === 'boolean' && typeof data.auto_confirm === 'boolean' &&
  typeof data.allow_auto_confirm === 'boolean';

const accessLost = error => [401,403,404,410].includes(error?.status);
const canChange = data => data?.editable && !data.offer && !data.offer_expired && !data.confirmation_method &&
  (data.allow_auto_confirm || data.auto_confirm);

// A single owner for account and guest writes. A scope change hides old private
// data synchronously, even before the previous request's effect cleanup runs.
export function usePreference(request, registrationId, reloadKey) {
  const [row, setRow] = useState({});
  const [revision, setRevision] = useState(0);
  const scope = useMemo(() => ({request, registrationId}), [request, registrationId, reloadKey, revision]);
  const active = useRef(null);
  const current = row.scope === scope ? row : {state:'loading'};
  const {value, pending} = current;
  const publish = (session, next) => {
    if (active.current === session) setRow({...next, scope:session.scope});
  };
  async function receive(session, change) {
    const data = await session.scope.request(change, session.controller.signal);
    if (!validPreference(data) || (data.registration_id != null && data.registration_id !== session.scope.registrationId))
      throw new Error('Invalid waiting list response.');
    return data;
  }

  async function check(session, change) {
    session.busy = true;
    if (change) publish(session, {value, state:'checking', pending:change});
    try {
      const latest = await receive(session);
      if (!change) return publish(session, {value:latest, state:'ready'});
      // An unadvanced version can race a timed-out write. Never send another
      // PUT or infer rejection from that read. A conflict is a known refusal.
      if (latest.version < change.version || (!change.rejected && latest.version === change.version))
        return publish(session, {value, state:'unknown', pending:change});
      const saved = !change.rejected && latest.auto_confirm === change.choice;
      publish(session, {value:latest, state:saved ? 'saved' : 'conflict'});
    } catch (error) {
      if (!change || accessLost(error) || change.rejected)
        publish(session, {state:'unavailable'});
      else publish(session, {value, state:'unknown', pending:change});
    } finally {session.busy = false;}
  }

  useEffect(() => {
    const session = {scope, controller:new AbortController()};
    active.current = session;
    check(session);
    return () => {active.current = null; session.controller.abort();};
  }, [scope]);

  async function save(choice) {
    const session = active.current;
    if (!session || session.scope !== scope || session.busy || pending || !canChange(value) ||
        typeof choice !== 'boolean' || choice === value.auto_confirm) return;
    session.busy = true;
    const change = {choice, version:value.version};
    publish(session, {value, state:'saving', pending:change});
    try {
      const result = await receive(session, {expected_version:value.version, auto_confirm:choice});
      if (result.version <= value.version || result.auto_confirm !== choice) throw new Error('Unverified preference.');
      publish(session, {value:result, state:'saved'});
    } catch (error) {
      if (active.current !== session) return;
      if (accessLost(error)) return publish(session, {state:'unavailable'});
      if ([400,422].includes(error.status)) return publish(session, {value, state:'failed'});
      await check(session, {...change, rejected:[409,412].includes(error.status)});
    } finally {session.busy = false;}
  }

  function retry() {
    const session = active.current;
    if (!session || session.scope !== scope || session.busy) return;
    if (pending) check(session, pending);
    else setRevision(n => n + 1);
  }

  async function decide(operation, onChanged) {
    const session = active.current;
    if (!session || session.scope !== scope || session.busy || pending || !value?.offer) return;
    session.busy = true;
    publish(session, {value, state:'deciding'});
    try {
      await operation();
      if (active.current !== session) return;
      publish(session, {state:'changed'});
      onChanged?.();
    } catch (error) {
      publish(session, {state:error.terminal ? 'refused' : 'uncertain'});
    } finally {session.busy = false;}
  }
  return {...current, retry, save, decide};
}

export function ConfirmationPreference({preference, disabled = false}) {
  const helpId = React.useId();
  const {value, state, retry, save, pending} = preference;
  const busy = ['saving','checking'].includes(state);
  const choice = pending?.choice ?? value?.auto_confirm;
  const switchVisible = canChange(value);
  const inviteOnly = value?.editable && !value.allow_auto_confirm && !value.offer && !value.offer_expired && !value.confirmation_method;
  if (!switchVisible && !inviteOnly && state === 'ready') return null;
  return <div className="participant-waitlist-preference" data-update-dirty={false}
    data-update-pending={!!pending} aria-busy={busy}>
    {switchVisible && <label className="booking-switch">
      <span>{tr('auto')}</span>
      <input type="checkbox" role="switch" checked={choice} disabled={disabled || !!pending}
        aria-describedby={pending ? undefined : helpId} onChange={event => save(event.target.checked)}/>
    </label>}
    <div className="booking-preference-actions">
      {!pending && (switchVisible || inviteOnly) && <p id={helpId} className="participant-consent-help">
        {inviteOnly ? tr('This event currently sends invitations.') : choice
          ? tr('If a place opens, no reply is needed.') : tr('If offered a place, reply before the deadline.')}
      </p>}
      <InlineSaveState state={state} onRetry={state === 'unknown' ? retry : undefined} disabled={disabled}/>
    </div>
  </div>;
}

function useOfferClock(expiresAt) {
  const [, tick] = useState(0);
  useEffect(() => {
    const expiry = Date.parse(expiresAt);
    if (!Number.isFinite(expiry)) return;
    let timer;
    const schedule = () => {
      clearTimeout(timer);
      const delay = expiry - Date.now();
      if (delay <= 0) tick(n => n + 1);
      else timer = setTimeout(schedule, Math.min(delay, 2147483647));
    };
    schedule();
    window.addEventListener('focus', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [expiresAt]);
}

export function ParticipantWaitlist({runtime, auth, registrationId, navigate, onChanged, compact = false,
  reloadKey, showOfferActions = true, initialOutcome = null, eventTimeZone = 'Asia/Kuala_Lumpur', disabled = false}) {
  const actorId = auth.user?.role === 'user' ? auth.user.id : null;
  const request = useCallback(change => {
    if (!actorId) throw new Error('Participant access required.');
    return waitlistRequest(runtime, auth.user, '/registrations/' + registrationId, change);
  }, [runtime, actorId, auth.revision, registrationId]);
  const preference = usePreference(request, registrationId, reloadKey);
  const {state, value, retry} = preference;
  const loading = state === 'loading';
  const latest = value || (loading && initialOutcome?.id === registrationId ? initialOutcome : null);
  const confirmed = !!latest?.confirmation_method;
  const display = bookingDisplay({id:registrationId, ...latest, status:confirmed ? 'approved' : 'waiting'});
  const offer = !confirmed && latest?.offer?.registration_id === registrationId ? latest.offer : null;
  const expiry = Date.parse(offer?.expires_at);
  const current = offer?.state === 'offered' && Number.isFinite(expiry);
  useOfferClock(current && offer.expires_at);
  const expired = !confirmed && (latest?.offer_expired || (current && expiry <= Date.now()));
  const held = current && !expired;
  const deciding = state === 'deciding';
  const client = createJourneyClient({registrationReference:registrationId, authorize: fn => runtime.withVerifiedAccount((token, actor) => {
    if (!actorId || actor?.id !== actorId || actor?.role !== 'user') throw new Error('The selected account changed.');
    return fn(token, actor);
  })});
  const invalidReceipts = useMemo(() => new Set(), [actorId, auth.revision, registrationId]);
  const pendingFor = () => {
    if (invalidReceipts.has(offer.id)) return true;
    try {return client.pending(actorId).some(row => row.path?.startsWith('/offers/' + offer.id + '/'));}
    catch {return true;}
  };
  // The preference endpoint only returns current, eligible offers. If a
  // booking also supplies an allowed-actions list, require its permission.
  const permitted = decision => held && showOfferActions && !disabled && value?.editable && !deciding &&
    !!actorId && (initialOutcome?.id == null || initialOutcome.id === registrationId) &&
    [value, initialOutcome].every(record =>
      (!record?.status || record.status === 'waiting') &&
      (!record?.booking_state || record.booking_state === 'offered') &&
      !record?.offer_expired && !record?.confirmation_method) &&
    Number.isSafeInteger(offer.version) && offer.version >= 0 &&
    typeof offer.id === 'string' && /^[A-Za-z0-9_-]+$/.test(offer.id) && expiry > Date.now() &&
    [value.allowed_actions, offer.allowed_actions, initialOutcome?.allowed_actions].every(actions =>
      actions === undefined || (Array.isArray(actions) && actions.includes(decision + '_offer')));
  const blocked = held && pendingFor();
  function decide(decision) {
    if (!permitted(decision) || pendingFor()) return;
    preference.decide(async () => {
      const result = await client.mutate('/offers/' + offer.id + '/' + decision, {}, offer.version);
      if (result?.resource_id !== offer.id || result?.effects?.registration_id !== registrationId ||
          result?.kind !== 'offer_' + decision ||
          result?.effects?.status !== (decision === 'accept' ? 'approved' : 'cancelled')) {
        // A generic receipt can be valid while naming another registration.
        // Keep this decision blocked even after a preference refresh.
        invalidReceipts.add(offer.id);
        throw new Error('Unverified receipt');
      }
    }, onChanged);
  }
  let expiryLabel = '';
  if (held) {
    try {expiryLabel = new Intl.DateTimeFormat(locale(), {year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short',timeZone:eventTimeZone}).format(new Date(expiry));}
    catch {expiryLabel = new Date(expiry).toISOString();}
  }
  const error = {
    unavailable:'Could not load your waiting list status.',
    refused:'Your decision wasn’t accepted. Refresh your booking.',
    uncertain:'The result is unknown. Check the saved receipt before replying again.',
  }[state];
  if (!actorId || (compact && !error && state !== 'changed' && !held && !expired)) return null;
  return <section className="participant-waitlist booking-waitlist" aria-label={tr('Waiting list')}
    data-update-pending={deciding || state === 'uncertain' || blocked}>
    {loading && !latest && <p role="status">{tr('Checking your booking…')}</p>}
    {error && <p role="alert">{tr(error)}</p>}
    {state === 'changed' && <p role="status">{tr('Decision saved. Refresh your booking for the latest status.')}</p>}
    {(error || state === 'changed') && <button type="button" className="button button-quiet button-small" disabled={disabled} onClick={retry}>{tr('Refresh waiting list')}</button>}
    {held && showOfferActions && <>
      {!initialOutcome && <strong>{tr(display.label)}</strong>}
      <p>{tr('Offer expires')} · <time dateTime={offer.expires_at}>{expiryLabel}</time></p>
      {blocked ? <p role="alert">{tr('The result is unknown. Check the saved receipt before replying again.')}</p>
        : <p className="participant-decline-help">{tr('Declining this place cancels this application.')}</p>}
      <div className="form-actions" aria-busy={deciding}>
        <button type="button" className="button button-small" disabled={!permitted('accept') || blocked} onClick={() => decide('accept')}>{tr('Accept place')}</button>
        <button type="button" className="button button-quiet button-small" disabled={!permitted('decline') || blocked} onClick={() => decide('decline')}>{tr('Decline place')}</button>
      </div>
    </>}
    {expired && showOfferActions && <p role="status">{tr('Your offer has expired. Contact the organiser about your options.')}</p>}
    {!compact && value && !held && !expired && <>
      {confirmed && !initialOutcome?.confirmation_method && <p role="status">
        {tr(display.label)}{value.confirmation_method === 'automatic' && <> · {tr(display.next)}</>}
      </p>}
      <ConfirmationPreference preference={preference} disabled={disabled}/>
    </>}
    {!compact && value && navigate && <button type="button" className="button button-quiet button-small" onClick={() => navigate('whatsapp', {registration:registrationId})}>{tr('Booking updates')}</button>}
  </section>;
}
