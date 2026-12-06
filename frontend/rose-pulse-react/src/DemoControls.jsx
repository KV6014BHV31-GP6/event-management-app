import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { demoTransport, PRESENTER_TOOLS } from './demo-transport.js';
import { tr } from './i18n/index.js';
const DemoToolsContext = createContext(null);

export function DemoToolsProvider({ children }) {
  const [actions, setActions] = useState({});
  const register = useCallback((name, action) => {
    setActions((current) => ({ ...current, [name]: action }));
    return () => setActions((current) =>
      current[name] === action ? { ...current, [name]: undefined } : current);
  }, []);
  return <DemoToolsContext.Provider value={{ actions, register }}>{children}</DemoToolsContext.Provider>;
}

export function useDemoTool(name, action, enabled = true) {
  const register = useContext(DemoToolsContext)?.register;
  const current = useRef(action);
  current.current = action;
  useEffect(() => {
    if (PRESENTER_TOOLS && enabled && register) return register(name, () => current.current());
  }, [enabled, name, register]);
}

// Only immutable public image IDs from the practice imports. A new upload,
// including one with the same filename, continues to use its own URL.
const coverPhotos = {
  "01M937DF2VHZ0KXT5NVX4Q56TQ": "health-stethoscope-alt",
  "01M937DF4J0R9V8ZDVJ9RCCF8C": "health-stethoscope-second",
  "01M937DEBHVE2NA81Q9Q746590": "movement-yoga-2020",
  "01M937DECTR1JKRRZ7ZS6VCQS8": "movement-studio",
  "01M937DDK215AG9H71ND76AV4N": "cooking-vegetables",
  "01M937DDM53X5T2VM6M4DXHQGQ": "cooking-stir-fry",
  "01M937DS9MWS3EJNRYAJT8CR3Y": "health-stethoscope-alt",
  "01M937DSAR98AP4KJ0HN76CRPK": "health-stethoscope-second",
  "01M937DRMD18EVSG2RF2FGA1CB": "movement-yoga-2020",
  "01M937DRNH1BZK61EHQG347RSQ": "movement-studio",
  "01M937DR0RNHWJ66C4SAC2TA0V": "cooking-vegetables",
  "01M937DR256A0EJTN7JP0CYHBA": "cooking-stir-fry",
  "4QDCDEYFEKHPAC3A4XWN5BGXR5": "health-stethoscope-alt",
  "7PSDXYJZWFMHE1ZCKVTE4AG67N": "movement-yoga-2020",
  "5N9QMJGVVJ8AC7254BC21DGV85": "cooking-vegetables",
  "6DTHMFZ5Z17568VDBC6WNHGNTD": "health-stethoscope-second",
  "36RMWHWRSMPKKTHDJQ48ANKY3A": "wellness-forest",
  "6TGNN5APPYJKG13R0C0FV46DEP": "health-stethoscope-second"
};
export function DemoImage({ fallback, src, ...props }) {
  const id = /^\/api\/v2\/files\/([A-Z0-9]{26})\/content$/.exec(src)?.[1];
  const image = Object.hasOwn(coverPhotos, id) ? '/images/events/' + coverPhotos[id] + '.jpg' : src;
  return <RetryableImage key={image} src={image} {...props} fallback={fallback} />;
}

function RetryableImage({ fallback, announceLoading, onError, onLoad, ...props }) {
  const state = useSyncExternalStore(demoTransport.subscribe, demoTransport.getSnapshot);
  const [outcome, setOutcome] = useState('pending');
  const simulatedOffline = PRESENTER_TOOLS && state.mode === 'offline' &&
    props.src && !/^(blob:|data:|\/images\/)/.test(props.src);
  useEffect(() => {
    if (outcome !== 'failed' || !fallback) return;
    const retry = () => setOutcome('pending');
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [outcome, fallback]);
  if (simulatedOffline && outcome !== 'loaded')
    return <span role="img" aria-label={props.alt} className="image-fallback" data-load-state="failed">{tr('Image unavailable in simulated offline mode')}</span>;
  if (outcome === 'failed' && fallback)
    return <div className="event-image-retry" data-load-state="failed">
      {fallback}
      <button className="button button-quiet button-small" type="button" onClick={() => setOutcome('pending')}>
        {tr('Retry image')}
      </button>
    </div>;
  return <>
    <img {...props} data-load-state={props.src ? outcome : undefined}
      onLoad={event => { setOutcome('loaded'); onLoad?.(event); }}
      onError={event => { setOutcome('failed'); onError?.(event); }} />
    {props.src && announceLoading && outcome === 'pending' &&
      <span className="status event-image-loading" role="status">{tr('Loading event image…')}</span>}
  </>;
}
export function DemoControls({
  onOpenDrafts
}) {
  const actions = useContext(DemoToolsContext)?.actions || {};
  const s = useSyncExternalStore(demoTransport.subscribe, demoTransport.getSnapshot);
  if (!PRESENTER_TOOLS) return null;
  return (
    <details className="demo-tools" aria-label={tr('Synthetic demo controls')}>
      <summary tabIndex={0}>{tr('Demo tools · Synthetic data')}</summary>
      <div className="demo-controls">
        <strong>{tr('SYNTHETIC DEMO — fictional data')}</strong>
        <span role="status">{tr(s.mode === 'offline' ? 'Simulated Offline' : 'Connected')}</span>
        <button className="button button-small" onClick={() => demoTransport.offline()}>
          {tr('Simulated Offline')}
        </button>
        <button className="button button-quiet button-small" onClick={() => demoTransport.restore()}>
          {tr('Restore Connection')}
        </button>
        <button className="button button-quiet button-small" disabled={s.loseAck} onClick={() => demoTransport.loseNextAck()}>
          {tr(s.loseAck ? 'Next sync ACK will be lost' : 'Lose next sync acknowledgement')}
        </button>
        <button className="button button-quiet button-small" onClick={() => demoTransport.reset()}>
          {tr('Reset demo controls')}
        </button>
        {onOpenDrafts && <button className="button button-quiet button-small" onClick={onOpenDrafts}>
          {tr('Reconcile')}
        </button>}
        {Object.entries(actions).map(([label, action]) => action && (
          <button key={label} className="button button-quiet button-small" type="button" onClick={action}>
            {tr(label)}
          </button>
        ))}
        <small>
          {tr('Restore never syncs automatically. Use the saved batch Reconcile action.')} · {tr('Requests')}: {s.requests} · {tr('Blocked')}: {s.blocked} · {import.meta.env.VITE_DEMO_BUILD_SHA || import.meta.env.VITE_RELEASE_SHA || 'development'}
        </small>
      </div>
    </details>
  );
}
