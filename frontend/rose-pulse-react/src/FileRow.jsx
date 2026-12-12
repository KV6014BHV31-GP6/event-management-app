import React from "react";
import { locale, tr } from "./i18n/index.js";
import "./file-row.css";

const labels = {
  existing: "Ready",
  selected: "Awaiting upload",
  preparing: "Preparing file…",
  uploading: "Uploading file…",
  uploaded: "Ready",
  error: "Upload failed",
  uncertain: "Unknown upload result",
  checking: "Checking upload result…",
  offline: "Selected on this device",
  savedLocal: "Saved on this device",
  offlineReceived: "File received",
  rejected: "Upload refused. Replace this file before syncing again.",
  unresolved: "Upload outcome unknown. Sync this event to check the original receipt.",
};

function fileSize(size) {
  if (!Number.isSafeInteger(size) || size < 0) return null;
  const [scale, unit] = size >= 1048576 ? [1048576, "MiB"] : size >= 1024 ? [1024, "KiB"] : [1, "B"];
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(size / scale) + " " + unit;
}

// A local document can be selected or saved without having been uploaded.
// Network progress is indeterminate until a confirmed file reference arrives.
export function FileRow({ name, size, mime, status, preview, error, children }) {
  const working = ["preparing", "uploading", "checking"].includes(status);
  const label = tr(labels[status] || "Unknown upload result");
  const metadata = [mime?.split("/").at(-1)?.toUpperCase(), fileSize(size)].filter(Boolean).join(" · ");
  return <div className="file-row" data-state={status} role="group" aria-label={name}>
    <div className="file-row-main">
      {preview && <div className="file-row-preview">{preview}</div>}
      <div className="file-row-info">
        <strong className="document-file-name" title={name}>{name}</strong>
        {metadata && <small>{metadata}</small>}
      </div>
      <span className="file-row-status" role="status">{label}</span>
    </div>
    {working && <progress aria-label={name + " · " + label} />}
    {error && <p className="small" role="alert">{name} · {tr(error)}</p>}
    {children && <div className="file-row-actions">{children}</div>}
  </div>;
}
