import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createAttendanceStore, isUnsentAttendance, reconcileAttendanceAction, syncAttendance } from './offline/attendance.js';
import { demoTransport } from './demo-transport.js';
import { locale, tr } from './i18n/index.js';

const resolved = action => ['accepted', 'discarded'].includes(action.state);
const actionStatus = {
  pending: 'Saved on this device',
  accepted: 'Arrival confirmed by server',
  needs_review: 'Check server status',
  conflict: 'Check server status',
  rejected: 'Rejected',
  discarded: 'Discarded',
};

const filters = [['all', 'All bookings'], ['expected', 'Not arrived'], ['arrived', 'Arrived']];
const matchesQuery = (row, query) => {
  const value = query.trim().toLocaleLowerCase();
  const name = [row.first_name, row.last_name].filter(Boolean).join(' ').toLocaleLowerCase();
  const registration = String(row.registration_id).toLocaleLowerCase();
  return !value || name.includes(value) || registration.includes(value) ||
    (/^\d{2}$/.test(value) && row.phone_hint?.endsWith(value));
};

export default function AttendanceWorkspace(props) {
  return <ScopedAttendanceWorkspace key={JSON.stringify([props.actor.id, props.actor.role, props.eventId])} {...props} />;
}

function ScopedAttendanceWorkspace({ runtime, client, actor, eventId, onError, onQueueState = () => {} }) {
  const store = useMemo(() => createAttendanceStore(), []);
  const live = useRef(true);
  const locked = useRef(false);
  const [snapshot, setSnapshot] = useState(null);
  const [actions, setActions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [discardId, setDiscardId] = useState(null);
  const id = useId();
  const root = '/events/' + eventId;

  const refresh = async () => {
    const [saved, rows] = await Promise.all([store.roster(actor, eventId), store.pending(actor, eventId)]);
    if (!live.current) return;
    setSnapshot(saved);
    setActions(rows);
    onQueueState(rows.some(action => !resolved(action)));
  };
  useEffect(() => {
    live.current = true;
    refresh().catch(error => { if (live.current) onError(error.message); });
    return () => { live.current = false; store.close(); };
  }, [actor.id, eventId]);

  const run = async fn => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage('');
    try {
      await fn();
      await refresh();
    } catch (error) {
      if (live.current) onError(error.message);
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  };
  const preload = () => run(async () => {
    await runtime.freshOfflineIdentity(actor);
    const event = await client.get(root);
    const roster = await client.get(root + '/roster?query=');
    await store.saveRoster(actor, eventId, {event, rows: roster.rows});
    if (live.current) setMessage(tr('Approved roster ready.'));
  });
  const send = () => run(async () => {
    if (demoTransport.getSnapshot().mode === 'offline')
      throw new Error('Restore the connection before manual attendance sync.');
    await syncAttendance({store, actor, eventId, client,
      verify: async () => (await runtime.freshOfflineIdentity(actor)).actor});
    if (live.current) setMessage(tr('Attendance sync finished. Read each action result below.'));
  });
  const unresolved = actions.filter(action => !resolved(action));
  const participants = (snapshot?.snapshot.rows || []).filter(row => row.status === 'approved');
  const actionsByRegistration = new Map(actions.filter(action => !['rejected', 'discarded'].includes(action.state))
    .map(action => [action.registration_id, action]));
  const isArrived = row => !!row.arrived || actionsByRegistration.get(row.registration_id)?.state === 'accepted';
  const arrivedCount = participants.filter(isArrived).length;
  const visible = participants.filter(row => matchesQuery(row, query) &&
    (filter === 'all' || isArrived(row) === (filter === 'arrived')));
  const reconciliationRequired = unresolved.filter(action => !isUnsentAttendance(action));
  const canSend = unresolved.some(action => ['pending', 'needs_review'].includes(action.state));

  return <section className="attendance-workspace" data-update-pending={!!unresolved.length || busy} aria-labelledby={id + '-title'}>
    <h2 id={id + '-title'} className="sr-only">{tr('Check-in')}</h2>

    <button className="button button-quiet" disabled={busy} onClick={preload}>{tr(snapshot ? 'Refresh participant list' : 'Download approved roster')}</button>
    {message && <p role="status">{message}</p>}
    {snapshot && <>
      {snapshot.snapshot.event?.event?.title && <h3>{snapshot.snapshot.event.event.title}</h3>}
      <p>{tr('Roster saved on this device')} · {new Date(snapshot.saved_at).toLocaleString(locale())}</p>
      <div className="attendance-filters" data-update-dirty="false">
        <label>{tr('Search approved roster')}
          <input value={query} aria-describedby={id + '-search-help'} onChange={event => setQuery(event.target.value)} />
        </label>
        <label>{tr('Filter by arrival')}
          <select value={filter} onChange={event => setFilter(event.target.value)}>
            {filters.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
          </select>
        </label>
      </div>
      <p id={id + '-search-help'}>{tr('Search by name, registration ID, or the last two digits of the phone number.')}</p>
      <p className="attendance-results">{tr('Bookings shown')} · {visible.length}</p>
      {!visible.length && (participants.length ? <div>
        <p>{tr('No matching bookings.')}</p>
        <button type="button" className="text-button" onClick={() => { setFilter('all'); setQuery(''); }}>{tr('Clear filters')}</button>
      </div> : <p>{tr('No confirmed bookings in this list.')}</p>)}
      {visible.map(row => {
        const action = actionsByRegistration.get(row.registration_id);
        const arrived = isArrived(row);
        return <article className="journey-message" key={row.registration_id}>
          <strong>{[row.first_name, row.last_name].filter(Boolean).join(' ')}</strong>
          <p>{row.phone_hint && <>{row.phone_hint} · </>}{tr(arrived ? 'Arrival confirmed by server' : action ? actionStatus[action.state] || 'Check server status' : 'Confirmed')}</p>
          <button className="button button-quiet" disabled={busy || arrived || !!action} onClick={() => run(async () => {
            await store.capture(actor, eventId, row.registration_id);
            if (live.current) setMessage(tr('Attendance action saved locally. Arrival is not yet confirmed.'));
          })}>{tr('Save check-in on this device')}</button>
        </article>;
      })}
    </>}

    {snapshot && <>
      <dl className="attendance-totals">
        <div><dt>{tr('Expected')}</dt><dd>{participants.length}</dd></div>
        <div><dt>{tr('Server-confirmed arrivals')}</dt><dd>{arrivedCount}</dd></div>
        <div><dt>{tr('Not arrived')}</dt><dd>{participants.length - arrivedCount}</dd></div>
        <div><dt>{tr('Local actions awaiting confirmation')}</dt><dd>{unresolved.length}</dd></div>
      </dl>

    </>}

    <h3>{tr('Saved attendance actions')}</h3>
    {!actions.length && <p>{tr('No saved attendance actions.')}</p>}
    {(canSend || reconciliationRequired.length > 0) && <>
      <p>{tr(canSend
        ? 'Sync when connected and check the saved action for server confirmation.'
        : 'Check the original check-in status before trying again.')}</p>
      <div className="form-actions">
        {canSend && <button className="button" disabled={busy} onClick={send}>{tr('Sync pending attendance')}</button>}
        {!!reconciliationRequired.length && <button className="button button-quiet" disabled={busy} onClick={() => run(async () => {
          for (const action of reconciliationRequired) await reconcileAttendanceAction({store, actor, eventId, action, client});
        })}>{tr('Reconcile attendance')}</button>}
      </div>
    </>}
    {actions.map(action => <article className="journey-message" key={action.attendance_operation_id}>
      <strong>{action.participant_name}</strong>
      <p>{tr(actionStatus[action.state] || 'Check server status')}</p>
      <details>
        <summary>{tr('Action reference')}</summary>
        <p>{action.attendance_operation_id}</p>
        {action.reason && <p>{tr(action.reason)}</p>}
      </details>
      {discardId === action.attendance_operation_id ? <div>
        <p>{tr('Discard this saved check-in? You can save a fresh check-in from the roster.')}</p>
        <div className="form-actions">
          <button className="button button-quiet" disabled={busy} onClick={() => {
            setDiscardId(null);
            run(() => reconcileAttendanceAction({store, actor, eventId, action, client, discard: true}));
          }}>{tr('Confirm discard')}</button>
          <button className="button button-quiet" disabled={busy} onClick={() => setDiscardId(null)}>{tr('Keep check-in')}</button>
        </div>
      </div> : !resolved(action) && <button className="text-button" disabled={busy} onClick={() => {
        if (isUnsentAttendance(action)) setDiscardId(action.attendance_operation_id);
        else run(() => reconcileAttendanceAction({store, actor, eventId, action, client, discard: true}));
      }}>{tr(isUnsentAttendance(action) ? 'Discard local check-in' : action.no_intent_proof ? 'Discard refused local check-in' : 'Discard after server reconciliation')}</button>}
    </article>)}
  </section>;
}
