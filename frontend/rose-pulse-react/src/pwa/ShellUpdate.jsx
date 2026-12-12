import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { demoTransport } from "../demo-transport.js";
import { registerPublicShell, requestPublicShellActivation, watchPublicShell } from "./register.js";
import "./update.css";

const build = import.meta.env.VITE_DEMO_BUILD_SHA || import.meta.env.VITE_RELEASE_SHA || (import.meta.env.PROD ? new URL(import.meta.url).pathname.split("/").pop() : "development");
const reloadCurrentShell = () => window.location.reload();
const laterKey = "rose.pwa.later";
const wasDeferred = revision => {
  try { return Boolean(revision && sessionStorage.getItem(laterKey) === revision); }
  catch { return false; }
};

function workPending() {
  return demoTransport.hasPendingWrite() || Boolean(document.querySelector(
    '[data-update-pending="true"],form[aria-busy="true"],form[data-submitting="true"]',
  ));
}

// Keep only a transient baseline on the edited element. Controlled fields can
// change their defaultValue after input. Read them before React handles edits.
function fieldValue(field, initial = false) {
  if (field.type === "checkbox" || field.type === "radio")
    return initial ? field.defaultChecked : field.checked;
  if (field.tagName === "SELECT")
    return initial ? ([...field.options].find(option => option.defaultSelected) || field.options[0])?.value : field.value;
  return initial ? field.defaultValue : field.value;
}

function useEdits() {
  const initial = useRef(new WeakMap());
  const edited = useRef(new WeakSet());
  const generation = useRef(0);
  useEffect(() => {
    const remember = ({target, type}) => {
      if (target.type === "file" && type === "change") generation.current++;
      if (!target.matches?.("input,select,textarea") || target.readOnly ||
          target.matches('[type="hidden"],[type="search"],[type="file"]') ||
          target.closest('[role="search"],[data-update-dirty="false"],.pagination,#page-jump') ||
          (!target.form && target.matches('select,[type="checkbox"],[type="radio"]'))) return;
      const editing = type === "input" || type === "change";
      if (!initial.current.has(target)) initial.current.set(target, fieldValue(target, editing));
      if (editing) {
        edited.current.add(target);
        generation.current++;
      }
    };
    const events = ["focusin", "beforeinput", "input", "change"];
    events.forEach(type => document.addEventListener(type, remember, true));
    return () => events.forEach(type => document.removeEventListener(type, remember, true));
  }, []);
  const dirty = () => {
    if (document.querySelector('[data-update-dirty="true"],[data-pending="true"]')) return true;
    return [...document.querySelectorAll("input,select,textarea")].some(field => {
      if (field.closest('[data-update-dirty="false"]')) return false;
      if (field.type === "file") return field.files?.length > 0;
      return edited.current.has(field) && fieldValue(field) !== initial.current.get(field);
    });
  };
  return { dirty, generation };
}

export function UpdateNotice({update, activating, message, onApply, onLater, actionRef}) {
  const { t } = useTranslation();
  return <section className="shell-update" aria-label={t("App update available")}>
    <div className="update-row">
      <span role="status">{t(update.state === "active" ? "Update ready" : "Update available")}</span>
      <div className="update-actions">
        <button type="button" className="text-button" disabled={activating} onClick={onLater}>{t("Later")}</button>
        <button type="button" className="button button-small" ref={actionRef} disabled={activating} onClick={onApply}>
          {t(activating ? "Applying update…" : update.state === "active" ? "Reload app" : "Apply update")}
        </button>
      </div>
    </div>
    <details>
      <summary aria-label={t("Update details")} title={t("Update details")}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="8"/><path d="M10 9v5m0-8v1.6"/>
        </svg>
      </summary>
      <p>{t("Current build")} <code>{build}</code></p>
      {update.revision && <p>{t("Asset revision")} <code>{update.revision}</code></p>}
    </details>
    {message && <p role="alert">{t(message)}</p>}
  </section>;
}

const blocked = {
  other_windows: "Save your work and close the other app tabs, then try the update again.",
  check_failed: "The other app tabs could not be checked. The update is still waiting. Try again.",
  request_not_sent: "The update request could not be sent. Save your work and reload this tab when you are ready.",
};
const pendingMessage = "Finish the current action or check its result before updating.";

export default function ShellUpdate({ reloadShell = reloadCurrentShell } = {}) {
  const { t } = useTranslation();
  const [update, setUpdate] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [activating, setActivating] = useState(false);
  const [message, setMessage] = useState("");
  const activation = useRef(null);
  const actionRef = useRef(null);
  const focusAfterToggle = useRef(false);
  useEffect(() => {
    if (focusAfterToggle.current) actionRef.current?.focus({preventScroll:true});
    focusAfterToggle.current = false;
  }, [dismissed]);
  const { dirty, generation } = useEdits();

  useEffect(() => {
    let current = true;
    let stop;
    registerPublicShell().then(({ registration }) => {
      if (!current || !registration) return;
      const unwatch = watchPublicShell(registration, navigator.serviceWorker, next => {
        const attempt = activation.current;
        setUpdate(next);
        setDismissed(wasDeferred(next.revision));
        setMessage("");
        if (!attempt) return;
        if (next.worker && attempt.worker !== next.worker) attempt.finish();
        else if (next.state === "active") {
          attempt.controlled = true;
          attempt.check();
        }
      });
      const check = () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      };
      const timer = window.setInterval(check, 15 * 60_000);
      document.addEventListener("visibilitychange", check);
      stop = () => {
        unwatch();
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", check);
      };
    });
    return () => {
      current = false;
      stop?.();
      activation.current?.close();
      activation.current = null;
    };
  }, []);

  function defer(later) {
    focusAfterToggle.current = true;
    setDismissed(later);
    try {
      if (later && update.revision) sessionStorage.setItem(laterKey, update.revision);
      if (!later && wasDeferred(update.revision)) sessionStorage.removeItem(laterKey);
    } catch { /* Keep the current tab usable without storage. */ }
  }

  function apply() {
    if (activation.current) return;
    if (workPending()) return setMessage(pendingMessage);
    const unsaved = dirty();
    if (unsaved && !window.confirm(t("Reload now? Any unsaved form entries will be lost."))) return;
    setMessage("");
    if (update.state === "active") return reloadShell();

    // The controller event and the matching reply can arrive in either order.
    // Neither alone can authorize a reload, and new edits revoke the old consent.
    const version = generation.current;
    const attempt = {
      worker: update.worker,
      close() {
        clearTimeout(attempt.timeout);
        attempt.closePort?.();
      },
      finish(reason = "") {
        if (activation.current !== attempt) return;
        attempt.close();
        activation.current = null;
        setActivating(false);
        setMessage(reason);
      },
      check() {
        if (!attempt.acknowledged || !attempt.controlled || activation.current !== attempt) return;
        if (workPending()) return attempt.finish(pendingMessage);
        if (generation.current !== version || (!unsaved && dirty())) return attempt.finish();
        attempt.finish();
        reloadShell();
      },
    };
    activation.current = attempt;
    setActivating(true);
    attempt.timeout = setTimeout(() => attempt.finish("Update not confirmed. Try again."), 15000);
    attempt.closePort = requestPublicShellActivation(update.worker, reply => {
      if (activation.current !== attempt) return;
      if (reply.status === "blocked") return attempt.finish(blocked[reply.reason]);
      attempt.acknowledged = true;
      attempt.check();
    });
  }

  if (!update) return null;
  if (dismissed) return <button type="button" ref={actionRef} className="text-button shell-update-reopen" onClick={() => defer(false)}>
    {t("App update available")}
  </button>;
  return <UpdateNotice update={update} message={message} activating={activating} actionRef={actionRef}
    onApply={apply} onLater={() => defer(true)}/>;
}
