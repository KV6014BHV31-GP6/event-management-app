import React, { useEffect, useId, useRef, useState } from "react";
import { tr } from "./i18n/index.js";
import { PrivateDocuments } from "./PrivateDocuments.jsx";
import { bookingDisplay } from "./display-state.js";

export function useBookingDisplay(status, {booking, review, offer = status?.offer} = {}) {
  const [, tick] = useState(0);
  const display = bookingDisplay(status, {booking, review, offer});
  const expiry = display.label === "Place on hold" ? Date.parse(offer?.expires_at) : NaN;
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    let timer;
    function check() {
      clearTimeout(timer);
      const remaining = expiry - Date.now();
      if (remaining > 0) timer = window.setTimeout(check, Math.min(remaining, 2147483647));
      else tick(value => value + 1);
    }
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiry]);
  return display;
}

export function StatusChip({display}) {
  return <span className={`status status-${display.tone}`}>{tr(display.label)}</span>;
}

export function ApplicationReceiptStatus({status}) {
  const display = useBookingDisplay(status);
  return <StatusChip display={display}/>;
}

export default function ApplicationSuccess({
  eventTitle,
  reference,
  status,
  recordReadback = false,
  historical = false,
  participantName,
  submittedName,
  submittedAt,
  runtime,
  files = [],
  canViewDocuments = false,
  onDismiss,
  onView,
  onDone,
  nextLabel = "View application",
}) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const finished = useRef(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [showReceiptText, setShowReceiptText] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const display = useBookingDisplay(status);
  const {label:statusLabel, next} = display;
  const statusDescription = historical ? "This receipt records the original submission. Read the application for its current status."
    : next || "Check your application for the latest status.";
  const statusField = historical ? "Status at submission" : recordReadback ? "Current status" : "Status";
  const shownSubmittedName = !recordReadback && (historical || !participantName) && submittedName;
  const fields = [
    ["Event", eventTitle],
    ["Application reference", reference],
    [shownSubmittedName ? "Submitted name" : "Participant", shownSubmittedName || (!historical && participantName) || tr("Name unavailable")],
    ...(submittedAt ? [["Submitted at", submittedAt]] : []),
    [statusField, tr(statusLabel)],
  ];
  const receiptText = fields.map(([label, value]) => `${tr(label)}: ${value}`).join("\n");
  const copyReceipt = async () => {
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopyStatus("Receipt copied.");
      setShowReceiptText(false);
    } catch {
      setCopyStatus("Copy is unavailable. Select and copy the receipt below.");
      setShowReceiptText(true);
    }
  };

  const close = (action) => {
    if (finished.current) return;
    finished.current = true;
    if (dialog.current?.open) dialog.current.close();
    action();
  };

  useEffect(() => {
    const panel = dialog.current;
    if (typeof panel.showModal !== "function") {
      onDismiss();
      return;
    }
    finished.current = false;
    panel.showModal();
    closeButton.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      finished.current = true;
      if (panel.open) panel.close();
      document.body.style.overflow = overflow;
    };
  }, []);


  return (
    <dialog
      ref={dialog}
      className="document-viewer application-success"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        close(onDismiss);
      }}
    >
      <div className="section-heading">
        <h2 id={titleId}>{tr(historical ? "Original application receipt" : recordReadback ? "Application receipt" : "Application submitted successfully")}</h2>
        <button
          ref={closeButton}
          className="button button-quiet button-small"
          type="button"
          onClick={() => close(onDismiss)}
        >
          {tr("Close")}
        </button>
      </div>
      <dl className="receipt">
        {fields.map(([label, value]) => <React.Fragment key={label}>
          <dt>{tr(label)}</dt>
          <dd>{label === statusField ? <StatusChip display={display}/> : value}</dd>
        </React.Fragment>)}
      </dl>
      <p id={descriptionId}>{tr(statusDescription)}</p>
      {copyStatus && <p role="status">{tr(copyStatus)}</p>}
      {showReceiptText && <textarea aria-label={tr("Application receipt text")} readOnly rows={4} value={receiptText}
        ref={(field) => { field?.focus(); field?.select(); }} />}
      {runtime && files.length > 0 && (
        <section>
          <h3>{tr("Supporting documents")}</h3>
          <PrivateDocuments runtime={runtime} files={files} recordId={reference} thumbnailOnly />
          {canViewDocuments && <button className="text-button" type="button" onClick={() => close(onView)}>
            {tr("View submitted documents")}
          </button>}
        </section>
      )}
      <div className="form-actions">
        <button className="button" type="button" onClick={() => close(onView)}>
          {tr(nextLabel)}
        </button>
        <button className="button button-quiet" type="button" onClick={copyReceipt}>
          {tr("Copy receipt")}
        </button>
        <button className="button button-quiet" type="button" onClick={() => close(onDone)}>
          {tr("Back to event")}
        </button>
      </div>
    </dialog>
  );
}
