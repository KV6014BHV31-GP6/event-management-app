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

export function DemoImage({ fallback, ...props }) {
  return <RetryableImage key={props.src} {...props} fallback={fallback} />;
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
