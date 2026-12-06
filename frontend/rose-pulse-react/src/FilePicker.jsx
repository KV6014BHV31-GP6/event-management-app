import { PRESENTER_TOOLS } from "./demo-transport.js";
import { createSyntheticDemoPdfBytes } from "./demo-assets/synthetic-demo-pdf.js";
import { DemoImage, useDemoTool } from "./DemoControls.jsx";
import { locale, tr } from "./i18n/index.js";
import React, { useEffect, useImperativeHandle, useRef, useState, useId, useSyncExternalStore } from "react";
import { documentFileAccept, imageFileAccept, uploadFileProblem } from "./phase2-api.js";

const uploadLabels = {
  existing: "Uploaded file",
  selected: "Selected file — awaiting upload",
  uploading: "Uploading file…",
  uploaded: "Uploaded file",
  error: "Upload failed",
  uncertain: "Unknown upload result",
};

const noSnapshot = () => null;
const noSubscription = () => () => {};
const uploadRoles = {
  event_image: ["organizer"],
  supporting_document: ["user", "organizer", "leader"],
};
const rejectedUpload = new Set(["validation", "unauthorized", "forbidden", "verification", "rate_limit"]);
const receiptMissing = "The server has no receipt for this upload yet. Check again before sending another file.";
const storageUnavailable = "Upload recovery storage is unavailable. Check your browser settings and try again.";

export function FilePicker(props) {
  const { runtime, purpose, operationScope = "default" } = props;
  const auth = useSyncExternalStore(runtime.subscribe || noSubscription, runtime.getSnapshot || noSnapshot);
  const actorId = auth?.user?.id;
  const storageKey = actorId
    ? "rose-upload-receipt:" + JSON.stringify([actorId, purpose, operationScope])
    : null;
  return <FilePickerSession key={storageKey || JSON.stringify([purpose, operationScope])}
    {...props} actorId={actorId} storageKey={storageKey} />;
}

function readUploadJournal(raw) {
  if (!raw) return null;
  try {
    const record = JSON.parse(raw);
    if (typeof record?.id === "string") {
      const proof = record.fingerprint;
      const valid = record.version === 1 && typeof proof?.name === "string" &&
        typeof proof.mime_type === "string" && Number.isSafeInteger(proof.size) &&
        proof.size > 0 && /^[0-9a-f]{64}$/.test(proof.sha256);
      return { id: record.id, ...(valid && { fingerprint: proof }) };
    }
  } catch { /* Older journals contain the operation UUID only. */ }
  return { id: raw };
}

function pendingOperation(storageKey) {
  return storageKey ? readUploadJournal(localStorage.getItem(storageKey)) : null;
}

async function fileFingerprint(file) {
  try {
    const bytes = typeof file.arrayBuffer === "function" ? await file.arrayBuffer() :
      await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new Error("File read cancelled."));
        reader.readAsArrayBuffer(file);
      });
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
    return {
      name: file.name, mime_type: file.type, size: file.size,
      sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""),
    };
  } catch {
    throw new Error("The original file could not be prepared for safe recovery. Select the file again.");
  }
}

const sameFileFingerprint = (left, right) => ["name", "mime_type", "size", "sha256"]
  .every(key => left?.[key] === right?.[key]);

function FilePickerSession({
  runtime,
  purpose,
  actorId,
  storageKey,
  initialFiles = [],
  allowDemoSample = false,
  ref,
  onChange,
  onBlocked,
  disabled = false,
}) {
  const image = purpose === "event_image";
  const inputId = `${purpose}-${useId()}`;
  const [entries, setEntries] = useState(() =>
    initialFiles.map((reference) => ({
      key: reference.id,
      reference,
      status: "existing",
    })),
  );
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [selectionErrors, setSelectionErrors] = useState([]);
  const [progress, setProgress] = useState(null);
  const [checking, setChecking] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [checkingFile, setCheckingFile] = useState(false);
  const [missingReceipt, setMissingReceipt] = useState(false);
  const [retryFile, setRetryFile] = useState(null);
  const [uncertain, setUncertain] = useState(() => {
    try {
      return pendingOperation(storageKey);
    } catch {
      return null;
    }
  });
  const [synthetic, setSynthetic] = useState(false);
  const picker = useRef(null);
  const replacement = useRef(null);
  const replaceKey = useRef(null);
  const photo = useRef(null);
  const camera = useRef(null);
  const busy = useRef(false);
  const receiptRequest = useRef(null);
  const active = useRef(false);
  const objectUrls = useRef(new Set());
  const locked = !!uncertain || entries.some((entry) => entry.status === "uploading");
  const canChoose = !disabled && !locked && entries.length < 3;
  const useCamera = navigator.maxTouchPoints > 0 && "capture" in HTMLInputElement.prototype;
  const pendingEntries = entries.filter((entry) => !entry.reference);
  const originalFile = entries.find(entry => entry.key === uncertain?.entryKey)?.file || retryFile;
  const pending = pendingEntries.length > 0;
  const demoSubmitEnabled = PRESENTER_TOOLS && Boolean(ref) && allowDemoSample &&
    purpose === "supporting_document" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location.hostname);
  const hasDemoUpload = demoSubmitEnabled && pendingEntries.length === 1 &&
    pendingEntries[0].bundledDemo && !locked;

  useEffect(() => {
    onChange(entries.filter((entry) => entry.reference).map((entry) => entry.reference));
    onBlocked(locked || entries.length > 3 || (pending && !hasDemoUpload));
  }, [entries, locked, pending, hasDemoUpload, onChange, onBlocked]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      receiptRequest.current?.abort();
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current.clear();
    };
  }, []);
  useEffect(() => {
    const recoverOtherTabUpload = (event) => {
      if (storageKey && event.key === storageKey && event.newValue && !busy.current) {
        const journal = readUploadJournal(event.newValue);
        setUncertain((current) => current?.id === journal.id ? current : journal);
        setMissingReceipt(false);
        setRetryFile(null);
      }
    };
    window.addEventListener("storage", recoverOtherTabUpload);
    return () => window.removeEventListener("storage", recoverOtherTabUpload);
  }, [storageKey]);

  const revoke = (entry) => {
    if (!entry.localUrl) return;
    URL.revokeObjectURL(entry.localUrl);
    objectUrls.current.delete(entry.localUrl);
  };
  const remove = (key) => {
    if (busy.current || locked || disabled) return;
    const entry = entries.find((item) => item.key === key);
    if (!entry) return;
    revoke(entry);
    setEntries((current) => current.filter((item) => item.key !== key));
  };

  const selectFiles = (files, key = null, bundledDemo = false) => {
    if (!files.length || busy.current || locked || disabled) return;
    setMessage("");
    setNotice("");
    const available = key ? 1 : 3 - entries.length;
    const selected = [];
    const errors = [];
    for (const file of files) {
      const problem = uploadFileProblem(file, purpose) ||
        (selected.length >= available ? "Choose no more than three files." : "");
      if (problem) {
        errors.push({ name: file.name, problem });
        continue;
      }
      const localUrl = URL.createObjectURL?.(file);
      if (localUrl) objectUrls.current.add(localUrl);
      selected.push({ key: crypto.randomUUID(), file, localUrl, status: "selected", bundledDemo });
    }
    setSelectionErrors(errors);
    if (!selected.length) return;
    if (errors.length) setNotice("Valid files were added to your selection.");
    if (key) {
      const previous = entries.find((entry) => entry.key === key);
      if (previous) revoke(previous);
      setEntries((current) => current.map((entry) => entry.key === key ? selected[0] : entry));
    } else {
      setEntries((current) => [...current, ...selected]);
    }
  };

  const select = (event, key = null) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    selectFiles(files, key);
  };

  const demoName = "sample-supporting-document.pdf";
  const demoSampleEnabled = PRESENTER_TOOLS && allowDemoSample && purpose === "supporting_document";
  const canChooseDemo = demoSampleEnabled && canChoose &&
    !entries.some((entry) => entry.bundledDemo);
  const chooseDemoDocument = () => {
    if (!canChooseDemo || busy.current) return;
    const section = picker.current?.closest("details");
    if (section) section.open = true;
    const bytes = createSyntheticDemoPdfBytes();
    selectFiles([new File([bytes], demoName, { type: "application/pdf" })], null, true);
  };
  useDemoTool("Select synthetic demo document", chooseDemoDocument, canChooseDemo);

  const currentIdentity = () => {
    const identity = runtime.getSnapshot?.();
    return () => {
      const current = runtime.getSnapshot?.();
      return active.current && current?.revision === identity?.revision &&
        current?.user?.id === identity?.user?.id;
    };
  };
  const verifyActor = (actor) => {
    if (actorId && actor?.id !== actorId) {
      throw new Error("Your account identity or permissions changed. Log in again.");
    }
  };
  const forgetOperation = (id) => {
    if (storageKey && pendingOperation(storageKey)?.id === id) localStorage.removeItem(storageKey);
  };
  const update = (key, changes) => {
    setEntries((current) => current.map((item) => item.key === key ? { ...item, ...changes } : item));
  };

  const acceptRecoveredFile = (reference, operation) => {
    forgetOperation(operation.id);
    if (operation.entryKey) {
      update(operation.entryKey, { reference, status: "uploaded", error: "" });
    } else {
      setEntries((current) => current.some((entry) => entry.reference?.id === reference.id)
        ? current
        : [...current, { key: reference.id, reference, status: "uploaded" }]);
    }
    setUncertain(null);
    setMissingReceipt(false);
    setRetryFile(null);
    setNotice("Upload confirmed. The server returned the original file.");
  };

  const checkReceipt = async () => {
    if (!uncertain || busy.current || disabled) return;
    const isCurrent = currentIdentity();
    const operation = uncertain;
    const { id } = operation;
    const controller = new AbortController();
    receiptRequest.current = controller;
    busy.current = true;
    setChecking(true);
    setMissingReceipt(false);
    setMessage("");
    try {
      const reference = await runtime.withVerifiedAccount((token, actor) => {
        if (!isCurrent() || controller.signal.aborted) throw new Error("The selected account or record changed.");
        verifyActor(actor);
        return runtime.api.getUploadReceipt(id, purpose, token, { signal: controller.signal });
      }, { roles: uploadRoles[purpose] });
      if (!isCurrent()) return;
      acceptRecoveredFile(reference, operation);
    } catch (error) {
      if (isCurrent()) {
        setMissingReceipt(error.status === 404);
        setMessage(error.status === 404 ? receiptMissing
          : "The upload result could not be checked. Wait and check again.");
      }
    } finally {
      receiptRequest.current = null;
      busy.current = false;
      if (active.current) setChecking(false);
    }
  };

  const chooseOriginalFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !uncertain?.fingerprint || !missingReceipt || busy.current || disabled) return;
    const isCurrent = currentIdentity();
    busy.current = true;
    setCheckingFile(true);
    setRetryFile(null);
    setMessage("");
    setNotice("");
    try {
      const fingerprint = await fileFingerprint(file);
      if (!isCurrent()) return;
      if (!sameFileFingerprint(uncertain.fingerprint, fingerprint)) {
        setMessage("This is not the original file. Choose the same filename, type, size and content.");
        return;
      }
      setRetryFile(file);
      setNotice("The selected file matches the original upload. Retry when you are ready.");
    } catch (error) {
      if (isCurrent()) setMessage(error.message);
    } finally {
      busy.current = false;
      if (active.current) setCheckingFile(false);
    }
  };

  const retryOriginalUpload = async () => {
    if (!uncertain || !missingReceipt || !originalFile || busy.current || disabled) return;
    const isCurrent = currentIdentity();
    const operation = uncertain;
    const file = originalFile;
    busy.current = true;
    setRetrying(true);
    setMissingReceipt(false);
    setMessage("");
    setNotice("");
    try {
      if (operation.fingerprint && !sameFileFingerprint(operation.fingerprint, await fileFingerprint(file)))
        throw new Error("This is not the original file. Choose the same filename, type, size and content.");
      const reference = await runtime.withVerifiedAccount((token, actor) => {
        if (!isCurrent()) throw new Error("The selected account or record changed.");
        verifyActor(actor);
        if (storageKey && pendingOperation(storageKey)?.id !== operation.id)
          throw new Error("The saved upload reference changed. Reload this form before continuing.");
        return runtime.api.uploadFile(file, purpose, token, { operationId: operation.id });
      }, { roles: uploadRoles[purpose] });
      if (!isCurrent()) return;
      acceptRecoveredFile(reference, operation);
    } catch {
      if (isCurrent()) setMessage("The retry did not confirm the upload. Check the original result again.");
    } finally {
      busy.current = false;
      if (active.current) setRetrying(false);
    }
  };

  const upload = async ({ onSubmit = false } = {}) => {
    if (!active.current || busy.current || locked || disabled || entries.length > 3 ||
      (onSubmit ? !hasDemoUpload : !synthetic)) return null;
    const isCurrent = currentIdentity();
    const uploaded = new Map();
    let failed = false;
    busy.current = true;
    setMessage("");
    setNotice("");
    try {
      for (const [index, entry] of pendingEntries.entries()) {
        if (!isCurrent()) return null;
        setProgress({ current: index + 1, total: pendingEntries.length, done: uploaded.size });
        update(entry.key, { status: "uploading", error: "" });
        const operationId = crypto.randomUUID();
        let sent = false;
        let fingerprint;
        try {
          fingerprint = await fileFingerprint(entry.file);
          if (!isCurrent()) return null;
          const reference = await runtime.withVerifiedAccount((token, actor) => {
            const send = () => {
              if (!isCurrent()) throw new Error("The selected account or record changed.");
              verifyActor(actor);
              if (storageKey) {
                let previousId;
                try {
                  previousId = pendingOperation(storageKey);
                  if (!previousId) localStorage.setItem(storageKey, JSON.stringify({
                    version: 1, id: operationId, fingerprint,
                  }));
                } catch {
                  throw new Error(storageUnavailable);
                }
                if (previousId) {
                  setUncertain(previousId);
                  throw new Error(receiptMissing);
                }
              }
              sent = true;
              return runtime.api.uploadFile(entry.file, purpose, token, { operationId });
            };
            return storageKey && navigator.locks
              ? navigator.locks.request(storageKey, send)
              : send();
          }, { roles: uploadRoles[purpose] });
          if (!isCurrent()) return null;
          forgetOperation(operationId);
          uploaded.set(entry.key, reference);
          update(entry.key, { reference, status: "uploaded" });
        } catch (error) {
          if (!isCurrent()) return null;
          failed = true;
          const known = !sent || rejectedUpload.has(error.kind);
          if (sent && known) {
            try {
              forgetOperation(operationId);
            } catch {
              setUncertain({ id: operationId, entryKey: entry.key, fingerprint });
            }
          }
          update(entry.key, {
            status: known ? "error" : "uncertain",
            error: known ? (error.kind === "rate_limit"
              ? "The server is limiting uploads. Wait and retry this file."
              : error.message) : "",
          });
          if (!known) {
            setUncertain({ id: operationId, entryKey: entry.key, fingerprint });
          }
          if (image || !known || error.kind !== "validation") break;
        }
      }
      return failed ? null : entries.map((entry) => entry.reference || uploaded.get(entry.key));
    } finally {
      busy.current = false;
      if (active.current) setProgress(null);
    }
  };

  useImperativeHandle(ref, () => ({
    hasDemoUpload,
    prepareSubmission() {
      if (!active.current || busy.current || locked || disabled || entries.length > 3) return null;
      try {
        const operation = pendingOperation(storageKey);
        if (operation) {
          setUncertain(operation);
          return null;
        }
      } catch {
        setMessage(storageUnavailable);
        return null;
      }
      return pending ? upload({ onSubmit: true }) : entries.map((entry) => entry.reference);
    },
  }));

  return (
    <section ref={picker} data-pending={!!pending || !!locked} className={`image-upload file-picker${image ? "" : " supporting-file-picker"}`}>
      <label htmlFor={inputId}>
        {tr(image ? "Event image" : "Supporting documents")}{" "}
        <span className="muted">{tr("(optional)")}</span>
      </label>
      <p className="small muted" id={inputId + "-help"}>
        {tr(image
          ? "Up to three event images. Remove an image before selecting a replacement."
          : "If the organizer asks for evidence, attach a synthetic example such as proof of address or income. Choose up to three PNG, JPEG, GIF, WebP or PDF files, up to 8 MiB each.")}
      </p>
      {!image && !hasDemoUpload && !locked && <p className="small">{tr(pending
        ? "Files selected. Upload them before submitting."
        : entries.length ? "Uploaded files are ready to attach when you submit."
        : "Choose files, upload them, then submit your application.")}</p>}
      {hasDemoUpload && <p className="small">{tr("The demo PDF will be uploaded when you submit.")}</p>}
      <div className="file-previews">
        {entries.map((entry, index) => {
          const name = entry.file?.name || entry.reference.name;
          const mime = entry.file?.type || entry.reference.mime_type;
          const size = entry.file?.size || entry.reference.size;
          return (
            <div className="file-preview" key={entry.key}>
              {image && (entry.localUrl || entry.reference?.url) ? (
                <DemoImage src={entry.localUrl || entry.reference.url}
                  alt={tr("Selected event image {{number}}", { number: index + 1 })} />
              ) : mime.startsWith("image/") && entry.localUrl ? (
                <img src={entry.localUrl} alt={tr("Selected document image {{number}}", { number: index + 1 })} />
              ) : (
                <div className="document-symbol">{tr(mime === "application/pdf" ? "PDF document" : "Image")}</div>
              )}
              <strong className="document-file-name" title={name}>{name}</strong>
              {!image && <small>{mime.split('/').at(-1).toUpperCase()} · {new Intl.NumberFormat(locale(), {
                maximumFractionDigits: 1,
              }).format(size >= 1e6 ? size / 1e6 : size >= 1000 ? size / 1000 : size)} {size >= 1e6 ? 'MB' : size >= 1000 ? 'kB' : 'B'}</small>}
              <small role={image ? undefined : "status"}>{tr(uploadLabels[entry.status])}</small>
              {entry.error && <small role="alert">{name} · {tr(entry.error)}</small>}
              {!image && mime === "application/pdf" && entry.localUrl && (
                <a className="text-link" href={entry.localUrl} download={name}>{tr("Download to view PDF")}</a>
              )}
              <button
                className="text-button" type="button" disabled={disabled || locked}
                onClick={() => remove(entry.key)}
                aria-label={tr("Remove file {{number}}", { number: index + 1 })}
              >
                {tr(entry.reference ? "Detach file" : "Remove selection")}
              </button>
              {!image && !entry.reference && <button
                className="text-button" type="button" disabled={disabled || locked}
                onClick={() => {
                  replaceKey.current = entry.key;
                  replacement.current.click();
                }}
                aria-label={tr("Replace file {{number}}", { number: index + 1 })}
              >
                {tr("Replace")}
              </button>}
            </div>
          );
        })}
      </div>
      <input
        id={inputId} aria-describedby={inputId + "-help"} type="file" multiple accept={image ? imageFileAccept : documentFileAccept}
        disabled={!canChoose} onChange={select}
      />
      {PRESENTER_TOOLS && demoSampleEnabled && (
        <div className="form-inline-actions">
          <button type="button" className="button button-quiet button-small"
            disabled={!canChooseDemo}
            onClick={chooseDemoDocument}>
            {tr("Select synthetic demo document")}
          </button>
        </div>
      )}
      {!image && <>
        <input ref={replacement} type="file" hidden aria-label={tr("Choose replacement file")}
          accept={documentFileAccept} disabled={disabled || locked}
          onChange={(event) => {
            const key = replaceKey.current;
            replaceKey.current = null;
            if (key) select(event, key);
          }} />
        <input ref={photo} type="file" hidden accept={imageFileAccept}
          disabled={!canChoose} onChange={select} />
        <input ref={camera} type="file" hidden accept={imageFileAccept} capture="environment"
          disabled={!canChoose} onChange={select} />
        <div className="form-inline-actions">
          <button type="button" className="text-button" disabled={!canChoose} onClick={() => photo.current.click()}>
            {tr("Choose a photo")}
          </button>
          {useCamera && <button type="button" className="text-button" disabled={!canChoose} onClick={() => camera.current.click()}>
            {tr("Take a photo")}
          </button>}
        </div>
      </>}
      <p className="small muted">
        {tr("Maximum 8 MiB per file. Removing a selection does not delete an uploaded server file.")}
      </p>
      <div className="file-upload-actions">
        <label className="checkbox-label">
          <input
            type="checkbox" checked={synthetic} disabled={disabled || locked}
            onChange={(event) => setSynthetic(event.target.checked)}
          />
          {tr("I confirm these files contain synthetic test data only.")}
        </label>
        {pending && !synthetic && !locked && !hasDemoUpload && <p className="small">{tr("Confirm that the selected files are synthetic to enable upload.")}</p>}
        <div className="form-inline-actions">
          <button className="button button-quiet button-small" type="button"
            disabled={disabled || locked || !synthetic || !pending || entries.length > 3} onClick={() => upload()}>
            {tr("Upload selected files")}
          </button>
          <button className="text-button" type="button" disabled={disabled || locked || !pending}
            onClick={() => {
              if (busy.current) return;
              pendingEntries.forEach(revoke);
              setEntries((current) => current.filter((entry) => entry.reference));
              setSelectionErrors([]);
              setMessage("");
              setNotice(tr("Unuploaded files cleared ({{count}}). Uploaded files are still selected.", { count: pendingEntries.length }));
            }}>
            {tr("Clear unuploaded files")}
          </button>
        </div>
      </div>
      {progress && <p role="status">{tr("Uploading file {{current}} of {{total}}. {{done}} completed.", progress)}</p>}
      {uncertain && <div className="notice">
        <p role="alert">{tr("The file upload result is unknown. Check the original upload before sending the file again.")}</p>
        <button className="button button-quiet button-small" type="button" onClick={checkReceipt}
          disabled={disabled || checking || retrying || checkingFile}>
          {tr(checking ? "Checking upload result…" : "Check upload result")}
        </button>
        {missingReceipt && <div>
          <p>{tr("No upload will be sent automatically. A retry uses the original upload reference.")}</p>
          {!originalFile && uncertain.fingerprint && <label className="field">
            <span>{tr("Choose the original file to retry this upload")}</span>
            <input type="file" accept={image ? imageFileAccept : documentFileAccept}
              disabled={disabled || checking || retrying || checkingFile} onChange={chooseOriginalFile} />
          </label>}
          {!originalFile && !uncertain.fingerprint && <p>{tr("This older upload record has no file fingerprint. Keep this reference and check again; do not upload a replacement.")}</p>}
          <button className="button button-quiet button-small" type="button" onClick={retryOriginalUpload}
            disabled={disabled || checking || retrying || checkingFile || !originalFile}>
            {tr("Retry original upload (same reference)")}
          </button>
        </div>}
        {checkingFile && <p role="status">{tr("Comparing the selected file with the original upload…")}</p>}
        {retrying && <p role="status">{tr("Retrying the original upload…")}</p>}
      </div>}
      {entries.length > 3 && <p role="alert">{tr("Choose no more than three files.")}</p>}
      {message && <p className="notice notice-error" role="alert">{tr(message)}</p>}
      {selectionErrors.map(({ name, problem }, index) => (
        <p key={index} className="notice notice-error" role="alert">{name} · {tr(problem)}</p>
      ))}
      {notice && <p role="status">{tr(notice)}</p>}
    </section>
  );
}
export { PrivateDocuments } from "./PrivateDocuments.jsx";
