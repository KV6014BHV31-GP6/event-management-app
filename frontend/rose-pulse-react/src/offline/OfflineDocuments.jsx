import React, { useEffect, useImperativeHandle, useState } from "react";
import { documentFileAccept, uploadFileProblem } from "../phase2-api.js";
import { tr } from "../i18n/index.js";
import { FileRow } from "../FileRow.jsx";

export function LocalDocumentPreview({ name, mime, load }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let current = true;
    let objectUrl;
    Promise.resolve().then(load).then(blob => {
      if (!current) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (current) setFailed(true); });
    return () => {
      current = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  // A preview is bound to the selected immutable document until it is closed.
  }, [open]);
  return <div className="offline-document-preview">
    <button type="button" className="text-button" aria-expanded={open} onClick={() => {
      setUrl(null);
      setFailed(false);
      setOpen(value => !value);
    }}>{tr(open ? "Close local preview" : "Preview local file")}</button>
    {open && (failed ? <p role="alert">{tr("This file could not be read from this device.")}</p>
      : !url ? <p role="status">{tr("Reading from this device…")}</p>
      : <>
        {mime.startsWith("image/") && <img src={url} alt={name} />}
        {mime === "application/pdf" && navigator.pdfViewerEnabled &&
          <iframe src={url} title={name} />}
        <a href={url} download={name}>{tr("Download local file")}</a>
      </>)}
  </div>;
}

export function OfflineDocuments({ ref }) {
  const [documents, setDocuments] = useState([]);
  const [error, setError] = useState([]);
  useImperativeHandle(ref, () => ({
    selected: () => documents,
    clear() { setDocuments([]); setError([]); },
  }), [documents]);

  function choose(event) {
    const files = Array.from(event.target.files);
    event.target.value = "";
    const accepted = [];
    const problems = [];
    for (const file of files) {
      const problem = uploadFileProblem(file, "supporting_document") ||
        (file.name.length > 160 || /[\\/\u0000-\u001f]/.test(file.name) ? "Check the document name." : "") ||
        (documents.length + accepted.length >= 3 ? "Choose up to three supporting documents." : "");
      if (problem) problems.push({ name: file.name, problem });
      else accepted.push({ file, operation_id: crypto.randomUUID() });
    }
    setError(problems);
    setDocuments([...documents, ...accepted]);
  }
  return <fieldset data-pending={documents.length > 0} data-update-dirty={documents.length > 0}>
    <legend>{tr("Supporting documents (optional)")}</legend>
    <label className="field">
      <span>{tr("Choose synthetic files to save with this draft")}</span>
      <input type="file" accept={documentFileAccept} multiple onChange={choose} />
      <small>{tr("Up to 3 PNG, JPEG, GIF, WebP or PDF files, 8 MiB each.")}</small>
    </label>
    {documents.map(({ file, operation_id }) => <div key={operation_id} className="offline-document-row">
      <FileRow name={file.name} mime={file.type} size={file.size} status="offline">
        <LocalDocumentPreview name={file.name} mime={file.type} load={async () => file} />
        <button type="button" className="text-button" aria-label={tr("Remove this selection") + " " + file.name}
          onClick={() => setDocuments(current => current.filter(doc => doc.operation_id !== operation_id))}>
          {tr("Remove")}
        </button>
      </FileRow>
    </div>)}
    {error.length > 0 && <ul role="alert">{error.map(({ name, problem }, index) =>
      <li key={index}>{name} · {tr(problem)}</li>)}</ul>}
  </fieldset>;
}
