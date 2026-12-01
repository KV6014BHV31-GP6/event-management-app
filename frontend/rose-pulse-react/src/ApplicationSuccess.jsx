import React, { useEffect, useId, useRef, useState } from "react";
import { tr } from "./i18n/index.js";
import { PrivateDocuments } from "./PrivateDocuments.jsx";

const statuses = {
  pending: ["Pending", "Awaiting organiser review. A place is not confirmed.", "pending"],
  waiting: ["Waiting", "You are on the waiting list.", "waiting"],
  waitlisted: ["Waiting", "You are on the waiting list.", "waiting"],
  approved: ["Approved", "The organiser approved this application.", "approved"],
  rejected: ["Rejected", "The organiser declined this application.", "rejected"],
  cancelled: ["Cancelled", "This application was cancelled.", "cancelled"],
};

function receiptStatus(status) {
  return Object.hasOwn(statuses, status) ? statuses[status] : ["Unavailable", "Check your application for the latest status.", ""];
}

export function ApplicationReceiptStatus({ status }) {
  const [label, , style] = receiptStatus(status);
  return <span className={style ? `status status-${style}` : "status"}>{tr(label)}</span>;
}

export default function ApplicationSuccess({
  eventTitle,
  reference,
  status,
  recordReadback = false,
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
  const shownStatus = status ?? (recordReadback ? "unavailable" : "pending");
  const [statusLabel, statusDescription] = receiptStatus(shownStatus);
  const shownSubmittedName = !recordReadback && !participantName && submittedName;
  const fields = [
    ["Event", eventTitle],
    ["Application reference", reference],
    [shownSubmittedName ? "Submitted name" : "Participant", participantName || shownSubmittedName || tr("Name unavailable")],
    ...(submittedAt ? [["Submitted at", submittedAt]] : []),
    ["Status", tr(statusLabel)],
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
        <h2 id={titleId}>{tr(recordReadback ? "Application receipt" : "Application submitted successfully")}</h2>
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
          <dd>{label === "Status" ? <ApplicationReceiptStatus status={shownStatus} /> : value}</dd>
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
