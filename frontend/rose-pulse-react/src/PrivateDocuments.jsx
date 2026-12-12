import {createPortal} from 'react-dom';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { tr } from './i18n/index.js';
const noop = () => () => {};
const empty = () => null;
const shownName = file => file.name === 'synthetic-demo-supporting-document.pdf' ? 'sample-supporting-document.pdf' : file.name;
export function PrivateDocuments({
  runtime,
  files = [],
  recordId = '',
  thumbnailOnly = false,
  contextLabel = '',
  initialIndex
}) {
  const auth = useSyncExternalStore(runtime.subscribe || noop, runtime.getSnapshot || empty);
  const identity = JSON.stringify([auth?.revision, auth?.user?.id, recordId, files.map(f => f.id)]);
  const previewOwner = useRef({ runtime, id: auth?.user?.id, revision: auth?.revision });
  if (files.length > 0 && runtime.getSnapshot && (!auth?.user || auth.checking || auth.identityBlocked ||
    previewOwner.current.runtime !== runtime || previewOwner.current.id !== auth.user.id ||
    previewOwner.current.revision !== auth.revision)) return null;
  return <DocumentSession key={identity} runtime={runtime} files={files} thumbnailOnly={thumbnailOnly}
    contextLabel={contextLabel || (recordId ? tr('Application reference') + ': ' + recordId : '')}
    initialIndex={initialIndex} />;
}
function DocumentSession({ runtime, files, thumbnailOnly, contextLabel, initialIndex }) {
  const [selected, setSelected] = useState(null);
  const start = Number.isInteger(initialIndex) && initialIndex >= 0 && initialIndex < files.length ? initialIndex : 0;
  const cards = (
    <div className={thumbnailOnly ? "document-cards document-cards-compact" : "document-cards"}>
      {files.map((file, index) => <DocumentCard key={file.id} runtime={runtime} file={file}
        thumbnailOnly={thumbnailOnly} onPreview={trigger => setSelected({ index, trigger })} />)}
    </div>
  );
  if (thumbnailOnly) return cards;
  return <section className="private-documents"><h4>{tr('Supporting documents')} ({files.length})</h4>
 <p className="small muted">{tr('Private downloads verify your current account. No document is cached for offline access.')}</p>
 {!files.length && <p>{tr('No supporting documents.')}</p>}
 {initialIndex !== undefined && files.length > 0 &&
   <button type="button" className="button button-quiet" onClick={event => setSelected({ index: start, trigger: event.currentTarget })}>
     {tr('View submitted documents')}
   </button>}
 {cards}
 {selected && <DocumentViewer runtime={runtime} files={files} index={selected.index} contextLabel={contextLabel} trigger={selected.trigger}
   onNavigate={index => setSelected(current => ({ ...current, index }))} onClose={() => {
      setSelected(null);
    }} />}</section>;
}
function usePrivateBlob(runtime, file, enabled = true, attempt = 0) {
  const [state, setState] = useState({
    url: null,
    error: '',
    loading: enabled
  });
  useEffect(() => {
    if (!enabled) return;
    let active = true,
      url;
    const controller = new AbortController();
    setState({
      url: null,
      error: '',
      loading: true
    });
    Promise.resolve().then(() => active && runtime.withVerifiedAccount(token => active && runtime.api.downloadSupportingDocument(file, token, {
      signal: controller.signal
    }))).then(blob => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setState({
        url,
        error: '',
        loading: false
      });
    }).catch(error => {
      if (active) setState({
        url: null,
        error: error.message || 'The document could not be downloaded.',
        loading: false
      });
    });
    return () => {
      active = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [runtime, file.id, enabled, attempt]);
  return state;
}
function DocumentCard({
  runtime,
  file,
  onPreview,
  thumbnailOnly
}) {
  const image = file.mime_type?.startsWith('image/');
  const state = usePrivateBlob(runtime, file, image);
  const [failed, setFailed] = useState(false);
  const [download, setDownload] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const original = usePrivateBlob(runtime, file, download, attempt);
  useEffect(() => {
    if (!original.url) return;
    const link = document.createElement('a');
    link.href = original.url;
    link.download = file.name;
    link.click();
    const timer = setTimeout(() => setDownload(false), 0);
    return () => clearTimeout(timer);
  }, [original.url]);
  const label = <>
    {image && state.url && !failed
      ? <img src={state.url} alt={`${tr('Document thumbnail')}: ${shownName(file)}`} onError={() => setFailed(true)} />
      : <span className="document-symbol">{image ? tr('Image') : tr('PDF document')}</span>}
    <strong className="document-file-name" title={file.name}>{shownName(file)}</strong>
  </>;
  return <article className="document-card">
 {thumbnailOnly ? label : (
   <button type="button" className="document-preview-trigger"
     aria-label={tr('Preview') + ' ' + shownName(file)} onClick={event => onPreview(event.currentTarget)}>
     {label}
   </button>
 )}
 <span className="small muted">{file.mime_type?.split('/').at(-1).toUpperCase()}</span>
 <span role="status" className="small">{tr(state.loading ? 'Loading private document…' : state.error || failed ? 'Preview unavailable' : 'Private document')}</span>
 {state.error && <p role="alert">{tr(state.error)}</p>}
 {!thumbnailOnly && <div className="form-actions">
 <button type="button" className="text-button" disabled={original.loading && download} onClick={() => {
   setAttempt(current => current + 1);
   setDownload(true);
 }}>{tr('Download')} {shownName(file)}</button></div>}
 {original.error && <p role="alert">{tr(original.error)}</p>}
 </article>;
}
function DocumentViewer({
  runtime,
  trigger,
  files,
  index,
  contextLabel,
  onClose,
  onNavigate
}) {
  const file = files[index];
  const panel = useRef(null);
  const title = useRef(null);
  useEffect(() => {
    panel.current?.querySelector('button')?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const outside = Array.from(document.body.children).filter(element => !element.inert && !element.contains(panel.current));
    outside.forEach(element => { element.inert = true; });
    return () => {
      outside.forEach(element => { element.inert = false; });
      document.body.style.overflow = previous;
      if (trigger?.isConnected) trigger.focus({preventScroll:true});
    };
  }, [trigger]);
  const keyboard = event => {
    if (['Escape','Tab'].includes(event.key)) event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
    if (event.key === 'Tab') {
      const nodes = [...panel.current.querySelectorAll('button:not(:disabled),a[href]')];
      const first = nodes[0],
        last = nodes.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === title.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };
  const navigate = next => {
    // Keep Escape in the viewer when the navigation button becomes disabled.
    title.current?.focus();
    onNavigate(next);
  };
  return createPortal(<div className="document-backdrop"><section ref={panel} className="document-viewer" role="dialog" aria-modal="true" aria-label={shownName(file)} onKeyDown={keyboard}>
 <h2 ref={title} tabIndex={-1} className="document-file-name" title={file.name}>{shownName(file)}</h2>
 {contextLabel && <p className="small muted">{contextLabel}</p>}
 <p className="small" aria-live="polite">{tr('Document {{current}} of {{total}}', { current: index + 1, total: files.length })}</p>
 <div className="document-toolbar">
   <button className="button" onClick={onClose}>{tr('Close')}</button>
   {files.length > 1 && <>
     <button className="button button-quiet" disabled={index === 0} onClick={() => navigate(index - 1)}>{tr('Previous document')}</button>
     <button className="button button-quiet" disabled={index === files.length - 1} onClick={() => navigate(index + 1)}>{tr('Next document')}</button>
   </>}
 </div>
 <DocumentPreview key={file.id} runtime={runtime} file={file} />
 </section></div>, document.body);
}

function DocumentPreview({ runtime, file }) {
  const state = usePrivateBlob(runtime, file);
  const image = file.mime_type.startsWith('image/');
  const pdf = file.mime_type === 'application/pdf';
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const pdfFallback = tr('Open the PDF in a new tab or download the original.');
  return <>
 <div className="document-toolbar">
   {image && <>
     <button className="button button-quiet" onClick={() => setZoom(1)}>{tr('Fit')}</button>
     <button className="button button-quiet" aria-label={tr('Zoom out')} disabled={zoom <= 0.5} onClick={() => setZoom(z => Math.max(.5, z - .25))}>−</button>
     <span>{Math.round(zoom * 100)}%</span>
     <button className="button button-quiet" aria-label={tr('Zoom in')} disabled={zoom >= 3} onClick={() => setZoom(z => Math.min(3, z + .25))}>+</button>
   </>}
   {state.url && <>
     <a className="button" href={state.url} target="_blank" rel="noopener noreferrer">{tr('Open original')}</a>
     <a className="button button-quiet" href={state.url} download={file.name}>{tr('Download')}</a>
   </>}
 </div>
 {state.loading && <p role="status">{tr('Loading private document…')}</p>}{state.error && <p role="alert">{tr(state.error)}</p>}
 <div className="document-stage">{state.url && (image && !failed ? <img src={state.url} style={{
          width: `${zoom * 100}%`, objectFit: 'contain', marginInline: 'auto',
          maxHeight: `calc(max(35dvh, 90dvh - 20rem) * ${zoom})`
        }} alt={shownName(file)} onError={() => setFailed(true)} /> : pdf ? <>
          {navigator.pdfViewerEnabled && !failed &&
            <object className="document-pdf" data={state.url} type="application/pdf"
              aria-label={shownName(file)} height="480" width="100%" onError={() => setFailed(true)}>
              <p>{pdfFallback}</p>
            </object>}
          <p>{pdfFallback}</p>
        </> : <p>{tr('Preview unavailable. Download the original document to inspect it in a trusted viewer.')}</p>)}</div>
 </>;
}
