import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tr } from './i18n/index.js';
import { validateFileReference } from './phase2-api.js';

const prefix = 'rose.journey.application-draft.v1/';
const lifetime = 30 * 60 * 1000;
const fields = new Map([
  ['first_name', ['text', 20]], ['last_name', ['text', 20]], ['phone', ['tel', 20]],
  ['gender', ['radio', 20]], ['age_group_code', ['select-one', 20]], ['income_band_code', ['select-one', 20]],
]);
const emptyFiles = [];

function storageKey(auth, eventId, referral) {
  if (auth?.checking || auth?.identityBlocked || auth?.user?.role !== 'user' || !auth.user.id || !eventId) return '';
  return prefix + JSON.stringify([String(auth.user.id), String(eventId), String(referral || '')]);
}

function safeFiles(files) {
  if (!Array.isArray(files)) return [];
  return files.slice(0, 3).flatMap(file => {
    try { return [validateFileReference(file, 'supporting_document')]; } catch { return []; }
  });
}

function pruneExpired() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) read(key);
    }
  } catch { /* Draft storage is optional. */ }
}

function read(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!(Number.isFinite(data.until) && data.until > Date.now() && data.until <= Date.now() + lifetime)) {
      sessionStorage.removeItem(key);
      return null;
    }
    const values = {};
    for (const [name, [, limit]] of fields) {
      if (typeof data.values?.[name] === 'string') values[name] = data.values[name].slice(0, limit);
    }
    return { values, files: safeFiles(data.files) };
  } catch { return null; }
}

export function clearApplicationDraft(auth, eventId, referral) {
  const key = storageKey(auth, eventId, referral);
  try { if (key) sessionStorage.removeItem(key); } catch { /* Storage can be unavailable. */ }
}

export function ApplicationDraftBoundary({ auth, eventId, referral, pending, files = emptyFiles, children }) {
  const key = storageKey(auth, eventId, referral);
  if (!key) return children({ initialFiles: emptyFiles });
  if (pending) return <p role="status">{tr('Check the pending application receipt before starting another application.')}</p>;
  return <ScopedDraft key={key} storageId={key} files={files}>{children}</ScopedDraft>;
}

function ScopedDraft({ storageId, files, children }) {
  const [prompt, setPrompt] = useState(() => Boolean(read(storageId)));
  useEffect(pruneExpired, []);
  const [initial, setInitial] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const host = useRef(null);
  const draft = useRef({ values: {}, files: [] });
  const previousFiles = useRef(null);

  function save() {
    try {
      sessionStorage.setItem(storageId, JSON.stringify({ ...draft.current, until: Date.now() + lifetime }));
    } catch { setUnavailable(true); }
  }

  useEffect(() => {
    if (prompt) return;
    const next = safeFiles(files);
    const signature = JSON.stringify(next);
    if (signature === previousFiles.current) return;
    previousFiles.current = signature;
    if (!next.length && !draft.current.files.length) return;
    draft.current.files = next;
    save();
  }, [files, prompt, storageId]);

  useLayoutEffect(() => {
    if (!initial || !host.current) return;
    const waiting = new Map(Object.entries(initial.values));
    function apply() {
      for (const el of host.current.querySelectorAll('input[name],select[name]')) {
        const value = waiting.get(el.name);
        if (value === undefined || el.type !== fields.get(el.name)?.[0]) continue;
        if (el.type === 'radio' && el.value !== value) continue;
        if (el.type === 'select-one' && !Array.from(el.options).some(option => option.value === value)) continue;
        if (el.type === 'radio') el.checked = true;
        else el.value = value;
        waiting.delete(el.name);
        el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      }
    }
    apply();
    const node = host.current;
    const observer = new MutationObserver(apply);
    observer.observe(node, { childList: true, subtree: true });
    // A later option load must never replace an intervening manual choice.
    const edited = event => waiting.delete(event.target.name);
    node.addEventListener('change', edited);
    return () => { observer.disconnect(); node.removeEventListener('change', edited); };
  }, [initial]);

  function capture(event) {
    const el = event.target;
    const definition = fields.get(el.name);
    if (!definition || definition[0] !== el.type || (el.type === 'radio' && !el.checked)) return;
    draft.current.values[el.name] = el.value.slice(0, definition[1]);
    save();
  }

  function restore() {
    const saved = read(storageId);
    if (saved) {
      draft.current = { values: { ...saved.values }, files: saved.files };
      previousFiles.current = JSON.stringify(safeFiles(files));
      setInitial(saved);
    }
    setPrompt(false);
  }

  if (prompt) return <div className="notice">
    <p>{tr('An application draft for this account and event is available in this tab.')}</p>
    <button type="button" className="button" onClick={restore}>{tr('Continue saved application')}</button>
    <button type="button" className="button button-quiet" onClick={() => {
      try { sessionStorage.removeItem(storageId); } catch { setUnavailable(true); }
      setPrompt(false);
    }}>{tr('Discard saved application')}</button>
  </div>;
  return <div ref={host} onInputCapture={capture} onChangeCapture={capture}>
    {initial && <p role="status">{tr('Review the restored fields, re-enter your National ID and reselect any files that were not uploaded.')}</p>}
    {unavailable && <p role="status">{tr('This browser could not save your application draft.')}</p>}
    {children({ initialFiles: initial?.files || emptyFiles })}
  </div>;
}
