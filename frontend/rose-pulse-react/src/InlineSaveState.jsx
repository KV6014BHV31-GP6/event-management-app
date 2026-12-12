import React from 'react';
import {tr} from './i18n/index.js';

const labels = {
  loading: 'Loading…', saving: 'Saving…', checking: 'Checking…', saved: 'Saved',
  failed: 'Failed', unknown: 'Save not confirmed.', conflict: 'Not saved. Showing the current setting.',
};

export function InlineSaveState({state, message, onRetry, disabled = false}) {
  if (!labels[state]) return null;
  const error = ['failed', 'conflict', 'unknown'].includes(state);
  return <span className="inline-save-state" data-state={state}
    data-update-pending={['saving','checking','unknown'].includes(state)}>
    <span role={error ? 'alert' : 'status'} aria-atomic="true">{message || tr(labels[state])}</span>
    {error && onRetry && <button type="button" className="text-button" onClick={onRetry} disabled={disabled}>
      {tr(state === 'unknown' ? 'Check latest result' : 'Retry')}
    </button>}
  </span>;
}
export default InlineSaveState;
