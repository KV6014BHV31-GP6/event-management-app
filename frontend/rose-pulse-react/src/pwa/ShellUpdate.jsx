import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { registerPublicShell, requestPublicShellActivation, watchPublicShell } from "./register.js";

const build = import.meta.env.VITE_DEMO_BUILD_SHA || import.meta.env.VITE_RELEASE_SHA || (import.meta.env.PROD ? new URL(import.meta.url).pathname.split("/").pop() : "development");

const reloadCurrentShell = () => window.location.reload();

export default function ShellUpdate({ reloadShell = reloadCurrentShell } = {}) {
  const { t } = useTranslation();
  const [update, setUpdate] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [activatingWorker, setActivatingWorker] = useState(null);
  const [activationMessage, setActivationMessage] = useState("");
  const activation = useRef(null);
  const reloadApproved = useRef(false);
  useEffect(() => {
    if (update?.state === "active" && reloadApproved.current) {
      reloadApproved.current = false;
      activation.current?.close?.();
      activation.current = null;
      reloadShell();
    }
  }, [update, reloadShell]);
  useEffect(() => () => activation.current?.close?.(), []);
  useEffect(() => {
    let current = true;
    let stop;
    registerPublicShell().then(({ registration }) => {
      if (!current || !registration) return;
      const unwatch = watchPublicShell(registration, navigator.serviceWorker, setUpdate);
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
    };
  }, []);
  if (!update) return null;
  if (dismissed) return <button type="button" className="text-button shell-update-reopen" onClick={() => setDismissed(false)}>
    {t("App update available")}
  </button>;
  const readyToReload = update.state === "active";
  const activating = update.worker && update.worker === activatingWorker;
  return <section className="notice shell-update" aria-label={t("App update available")}>
    <p role="status">{t(readyToReload
      ? "The update is active. Reload when you are ready."
      : "An app update is ready. Save your work before reloading.")}</p>
    <p className="small">{t("Current build")} <code>{build}</code>
      {update.revision && <> · {t("Available update")} <code>{update.revision}</code></>}
    </p>
    {activationMessage && <p role="status">{t(activationMessage)}</p>}
    <div className="form-actions">
      <button className="button button-small" type="button"
        disabled={activating && !readyToReload}
        onClick={() => {
          if (activation.current || !window.confirm(t("Reload now? Any unsaved form entries will be lost."))) return;
          setActivationMessage("");
          if (readyToReload) {
            reloadShell();
          } else {
            const attempt = { worker: update.worker, close: null };
            activation.current = attempt;
            reloadApproved.current = true;
            setActivatingWorker(update.worker);
            attempt.close = requestPublicShellActivation(update.worker, reply => {
              if (activation.current !== attempt || reply.status !== "blocked") return;
              // Only a matching explicit refusal (or an unsent request) releases this attempt.
              reloadApproved.current = false;
              activation.current = null;
              setActivatingWorker(null);
              setActivationMessage(reply.reason === "other_windows"
                ? "Save your work and close the other app tabs, then try the update again."
                : reply.reason === "check_failed"
                  ? "The other app tabs could not be checked. The update is still waiting. Try again."
                  : "The update request could not be sent. Save your work and reload this tab when you are ready.");
            });
          }
        }}>
        {t(readyToReload ? "Reload app" : activating ? "Applying update…" : "Apply update")}
      </button>
      <button className="button button-quiet button-small" type="button" disabled={Boolean(activating && !readyToReload)} onClick={() => setDismissed(true)}>
        {t("Later")}
      </button>
    </div>
  </section>;
}
