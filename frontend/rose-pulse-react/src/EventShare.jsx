import { tr } from "./i18n/index.js";
import React, { useId, useRef, useState } from "react";
import { downloadEventCalendar, canAddToCalendar } from './event-calendar.js';
import { PRESENTER_TOOLS } from "./demo-transport.js";
import { formatEventSchedule } from "./shell-event-time.js";

function shareOrigin(value) {
  try {
    const address = new URL(value);
    const host = address.hostname.replace(/\.$/, "");
    if (
      address.origin === value &&
      address.protocol === "https:" &&
      !address.port &&
      host.includes(".") &&
      !/^[\d.]+$/.test(host) &&
      !/^localhost\./.test(host) &&
      !/\.(?:localhost|local|localdomain|test|invalid|example)$/.test(host)
    ) return address.origin;
  } catch {
    // An invalid origin has no external share destination.
  }
  return "";
}

function eventLink(publicId, origin, referralCode) {
  if (!origin || !/^[A-Za-z0-9_-]{21}$/.test(publicId)) return "";
  const url = new URL("/", origin);
  url.search = new URLSearchParams({ view: "event", event: publicId });
  if (/^[A-Za-z0-9_-]{24}$/.test(referralCode || "")) url.searchParams.set("ref", referralCode);
  return url.href;
}

function localDemoLink(event, referralCode) {
  const { origin, protocol, hostname } = globalThis.location;
  const loopback = hostname === "localhost" || hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname);
  return PRESENTER_TOOLS && loopback && ["http:", "https:"].includes(protocol)
    ? eventLink(event.public_id, origin, referralCode)
    : "";
}

export function publicShare(event, origin = globalThis.location.origin, referralCode) {
  const title = event.title;
  const formatted = event.start_time && event.end_time && formatEventSchedule(event, { fullZone: true });
  const schedule = formatted && formatted !== tr("Unavailable") ? formatted : "";
  const text = [tr("Fictional educational activity. No medical appointment is booked."), title, schedule, event.location].filter(Boolean).join("\n");
  const url = title?.trim() && schedule && event.location?.trim()
    ? eventLink(event.public_id, shareOrigin(origin), referralCode)
    : "";
  return { title, text, url, message: url ? `${text}\n${url}` : text };
}

function WhatsAppDemo({ text, url }) {
  const dialog = useRef(null);
  const trigger = useRef(null);
  const closeButton = useRef(null);
  const titleId = useId();
  const noticeId = useId();
  const messageId = useId();
  const [status, setStatus] = useState("");
  const message = [text, url].filter(Boolean).join("\n");
  const close = () => {
    dialog.current.close();
    trigger.current?.focus();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("Event share message copied.");
    } catch {
      setStatus("Copy is unavailable. Select and copy the message below.");
    }
  };
  return (
    <>
      <button ref={trigger} type="button" className="button button-quiet button-small"
        aria-haspopup="dialog"
        onClick={() => {
          setStatus("");
          dialog.current.showModal();
          closeButton.current?.focus();
        }}>
        {tr("WhatsApp demo")}
      </button>
      <dialog ref={dialog} className="document-viewer whatsapp-demo-dialog" aria-modal="true"
        aria-labelledby={titleId} aria-describedby={noticeId}
        onClose={() => trigger.current?.focus()}
        onCancel={(event) => { event.preventDefault(); close(); }}>
        <div className="section-heading">
          <h2 id={titleId}>{tr("WhatsApp demo")}</h2>
          <button ref={closeButton} type="button" className="button button-quiet button-small" onClick={close}>
            {tr("Close")}
          </button>
        </div>
        <p id={noticeId}>{tr("Simulated WhatsApp preview. No message was sent.")}</p>
        {status && <p className="notice" role="status">{tr(status)}</p>}
        <label htmlFor={messageId}>{tr("WhatsApp demo message")}</label>
        <textarea id={messageId} className="whatsapp-demo-message" rows={5} readOnly value={message} />
        <div className="form-actions">
          <button type="button" className="button button-small" onClick={copy}>{tr("Copy message")}</button>
          <a className="button button-quiet button-small" href={url}>{tr("Open event")}</a>
        </div>
      </dialog>
    </>
  );
}

export default function EventShare({ event, referralCode }) {
  const [message, setMessage] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [publicLinkVisible, setPublicLinkVisible] = useState(false);
  const localLink = useRef(null);
  const previewId = useId();
  const previewLabelId = useId();
  const menuId = useId();
  const demoLinkId = useId();
  const publicLinkId = useId();
  const demoUrl = localDemoLink(event, referralCode);
  const { title, text, url, message: preview } = publicShare(event, undefined, referralCode);
  const copyablePreview = [preview, demoUrl].filter(Boolean).join("\n");
  const data = { title, text, url };
  let canShare = false;
  try {
    canShare = Boolean(url && globalThis.isSecureContext &&
      typeof navigator.share === "function" &&
      (typeof navigator.canShare !== "function" || navigator.canShare(data)));
  } catch {
    // The fallback below remains available.
  }
  const copy = async (value, success, {
    fallback = "Copy is unavailable. Select and copy the message below.",
    onFailure = () => setPreviewOpen(true),
  } = {}) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(success);
    } catch {
      onFailure();
      setMessage(fallback);
    }
  };
  const share = async () => {
    setMessage("");
    if (menuOpen) {
      setMenuOpen(false);
      setPublicLinkVisible(false);
      return;
    }
    if (!canShare) {
      setMenuOpen(true);
      return;
    }
    try {
      await navigator.share(data);
      setMenuOpen(false);
    } catch (error) {
      // Dismissing the OS share sheet is normal, not an error.
      if (error?.name !== "AbortError") setMenuOpen(true);
    }
  };
  return (
    <section className="event-share" aria-label={tr("Share this event")}>
      <h3 className="sr-only">{tr("Share this event")}</h3>
      <div className="form-actions share-primary">
        {canAddToCalendar(event) && <button type="button" className="button button-quiet button-small"
          onClick={() => downloadEventCalendar(event, url)}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5"/>
          </svg>
          {tr("Add to calendar")}
        </button>}
        <div className="share-shortcuts">
        <button type="button" className="button button-quiet button-small"
          aria-expanded={!canShare || menuOpen ? menuOpen : undefined} aria-controls={menuId} onClick={share}>
          {tr("Share")}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 15V3m-4 4 4-4 4 4M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/>
          </svg>
        </button>
        {url && <a className="button button-quiet button-small share-whatsapp"
          href={"https://wa.me/?text=" + encodeURIComponent(preview)} target="_blank" rel="noopener noreferrer"
          aria-label={tr("Share on WhatsApp")} title={tr("Share on WhatsApp")}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
            {/* WhatsApp glyph from Simple Icons (CC0). */}
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
          </svg>
        </a>}
        </div>
      </div>
      <div id={menuId} hidden={!menuOpen} className="share-fallback">
        {menuOpen && <>
          {!url && <p className="small muted">{tr(demoUrl
            ? "This local demo link opens on this computer while the demo is running. Another phone cannot open it."
            : "Sharing is available on the HTTPS event site. This preview has no shareable link.")}</p>}
          {demoUrl && <>
            <label className="small" htmlFor={demoLinkId}>{tr("Local demo link")}</label>
            <input ref={localLink} id={demoLinkId} className="public-share-link" type="url" readOnly value={demoUrl}
              onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="text-button" onClick={() => copy(demoUrl, "Local demo link copied.", {
              fallback: "Copy is unavailable. Select the local demo link and copy it manually.",
              onFailure: () => localLink.current?.focus(),
            })}>{tr("Copy demo link")}</button>
          </>}
          <div className="form-actions">
            {url ? <a className="button button-quiet button-small"
              href={"https://wa.me/?text=" + encodeURIComponent(preview)} target="_blank" rel="noopener noreferrer">
              {tr("Share on WhatsApp")}
            </a> : demoUrl ? <WhatsAppDemo text={text} url={demoUrl} /> : null}
            {url && <button type="button" className="button button-quiet button-small"
              onClick={() => copy(url, "Public event link copied.", {
                fallback: "Copy is unavailable. Select and copy the event link.",
                onFailure: () => setPublicLinkVisible(true),
              })}>{tr("Copy event link")}</button>}
            <button type="button" className="button button-quiet button-small"
              onClick={() => copy(copyablePreview, "Event share message copied.")}>{tr("Copy share message")}</button>
          </div>
          {url && publicLinkVisible && <>
            <label className="small" htmlFor={publicLinkId}>{tr("Public event link")}</label>
            <input id={publicLinkId} className="public-share-link" type="url" readOnly value={url}
              onFocus={(event) => event.currentTarget.select()} />
          </>}
          {url && new URL(url).hostname.endsWith(".ts.net") &&
            <p className="small muted">{tr("Recipients need access to this private event site.")}</p>}
        </>}
      </div>
      <div role="status">{message && <p className="small">{tr(message)}</p>}</div>
      <div className="share-preview-heading">
        <span id={previewLabelId} className="small">{tr("Event share message")}</span>
        <button type="button" className="text-button share-preview-toggle" aria-expanded={previewOpen}
          aria-controls={previewId} aria-describedby={previewLabelId} onClick={() => setPreviewOpen(open => !open)}>
          {tr(previewOpen ? "Hide" : "Show")}
        </button>
      </div>
      <div id={previewId} hidden={!previewOpen}>
        {previewOpen && <textarea aria-labelledby={previewLabelId} className="public-share-link"
          readOnly value={copyablePreview} rows={4} />}
      </div>
    </section>
  );
}
