import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { registerPublicShell, watchPublicShell } from "./register.js";

const build = import.meta.env.VITE_DEMO_BUILD_SHA || import.meta.env.VITE_RELEASE_SHA || (import.meta.env.PROD ? new URL(import.meta.url).pathname.split("/").pop() : "development");

export default function ShellUpdate() {
  const { t } = useTranslation();
  const [update, setUpdate] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [activatingWorker, setActivatingWorker] = useState(null);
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
    <div className="form-actions">
      <button className="button button-small" type="button"
        disabled={activating && !readyToReload}
        onClick={() => {
          if (readyToReload) {
            if (window.confirm(t("Reload now? Any unsaved form entries will be lost."))) window.location.reload();
          } else {
            update.worker.postMessage({ type: "ACTIVATE_PUBLIC_SHELL" });
            setActivatingWorker(update.worker);
          }
        }}>
        {t(readyToReload ? "Reload app" : activating ? "Applying update…" : "Apply update")}
      </button>
      <button className="button button-quiet button-small" type="button" onClick={() => setDismissed(true)}>
        {t("Later")}
      </button>
    </div>
  </section>;
}
