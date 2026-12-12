import React, {useEffect, useRef, useState} from 'react';
import {tr} from './i18n/index.js';
import {waitlistRequest} from './waitlist-api.js';
import {InlineSaveState} from './InlineSaveState.jsx';

const valid = value => typeof value?.allow_auto_confirm === 'boolean' &&
  Number.isSafeInteger(value.version) && value.version >= 0 &&
  typeof value.editable === 'boolean' && Number.isSafeInteger(value.offer_minutes) &&
  value.offer_minutes > 0 && value.offer_minutes <= 1440;

export default function OrganizerWaitlistPolicy(props) {
  return <Policy key={JSON.stringify([props.user?.id, props.eventId])} {...props}/>;
}

function Policy({runtime, user, eventId}) {
  const [policy, setPolicy] = useState(null);
  const [choice, setChoice] = useState('');
  const [state, setState] = useState('idle');
  const request = useRef(0);
  const locked = useRef(false);
  const uncertain = useRef(null);
  const path = '/events/' + eventId;
  useEffect(() => () => { request.current++; }, []);
  const busy = ['loading','saving','checking'].includes(state);

  async function update(write = false) {
    if (locked.current || !user?.id || !eventId || write && (!policy?.editable || !choice)) return;
    const epoch = ++request.current;
    locked.current = true;
    const intent = write ? {allow_auto_confirm:choice === 'auto', expected_version:policy.version} : null;
    setState(write ? 'saving' : uncertain.current ? 'checking' : 'loading');
    try {
      const result = await (intent
        ? waitlistRequest(runtime, user, path, intent)
        : waitlistRequest(runtime, user, path));
      if (epoch !== request.current) return;
      if (!valid(result) || intent && (result.version !== intent.expected_version + 1 ||
          result.allow_auto_confirm !== intent.allow_auto_confirm)) throw new Error();
      if (!intent && uncertain.current && result.version <= uncertain.current.expected_version) {
        // A timed-out PUT may still be queued. The old version cannot resolve it.
        setState('unknown');
        return;
      }
      setPolicy(result);
      setChoice(result.allow_auto_confirm ? 'auto' : 'offer');
      // A later GET confirms the current setting, never who wrote it.
      setState(write ? 'saved' : uncertain.current ? 'latest' : 'ready');
      uncertain.current = null;
    } catch (error) {
      if (epoch !== request.current) return;
      const refused = [400,401,403,404,409,422].includes(error?.status);
      if (intent && !refused) uncertain.current = intent;
      setPolicy(null);
      setState(uncertain.current ? 'unknown' : error?.status === 409 ? 'conflict' : 'failed');
    } finally {
      if (epoch === request.current) locked.current = false;
    }
  }

  return <details className="journey-section waitlist-policy" onToggle={e => {
    if (e.currentTarget.open && state === 'idle') update();
  }}>
    <summary>{tr('Waitlist allocation policy')}</summary>
    <InlineSaveState state={state} onRetry={() => update()} disabled={busy}
      message={state === 'conflict' ? tr('The policy changed. Reload it before editing.')
        : state === 'failed' ? tr('Policy unavailable. Try again.') : undefined}/>
    {state === 'latest' && <p role="status">{tr('Current policy loaded. Review it before making another change.')}</p>}
    {policy && <>
      <label>{tr('Choose policy')}
        <select value={choice} disabled={busy || !policy.editable}
          data-update-dirty={(choice === 'auto') !== policy.allow_auto_confirm}
          onChange={e => { setState('ready'); setChoice(e.target.value); }}>
          <option value="offer">{tr('Offer and hold')}</option>
          <option value="auto">{tr('Allow automatic confirmation')}</option>
        </select>
      </label>
      <p className="small muted">{tr(choice === 'auto'
        ? 'Confirm the next eligible person if they opted in. Otherwise, hold their place for a reply.'
        : 'Hold a place for the next eligible person while they reply.')}</p>
      <p>{tr('Offer hold (minutes)')}: {policy.offer_minutes}</p>
      {!policy.editable && <p>{tr('This event policy can no longer be changed.')}</p>}
      <button type="button" className="button button-small"
        disabled={busy || !policy.editable || (choice === 'auto') === policy.allow_auto_confirm}
        onClick={() => update(true)}>{tr('Save policy')}</button>
    </>}
  </details>;
}
