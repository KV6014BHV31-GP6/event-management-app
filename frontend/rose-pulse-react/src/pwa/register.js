export async function registerPublicShell({
  production = import.meta.env.PROD,
  navigatorImpl = globalThis.navigator,
} = {}) {
  if (
    !production ||
    !navigatorImpl?.serviceWorker ||
    !globalThis.isSecureContext
  )
    return { available: false };
  try {
    const registration = await navigatorImpl.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    return { available: true, registration };
  } catch {
    return { available: false };
  }
}

export function watchPublicShell(registration, serviceWorker, onUpdate) {
  let installing;
  let waiting;
  let revision;
  let stopRevision;
  let controlled = Boolean(serviceWorker.controller);
  const checkWaiting = () => {
    const worker = registration.waiting;
    // A first install can briefly wait before claiming this uncontrolled page.
    if (!controlled || !worker || worker === serviceWorker.controller || waiting === worker) return;
    stopRevision?.();
    waiting = worker;
    revision = undefined;
    // Resolve the public revision before rendering a notice deferred on this tab.
    // Old workers and unavailable message ports still get a usable update action.
    let channel, timer, closed = false;
    stopRevision = () => {
      closed = true;
      clearTimeout(timer);
      channel?.port1.close();
      channel?.port2.close();
    };
    const announce = value => {
      if (closed || waiting !== worker) return;
      stopRevision();
      if (typeof value === "string" && /^[a-f0-9]{16}$/.test(value)) revision = value;
      onUpdate({state: "waiting", worker, ...(revision ? {revision} : {})});
    };
    try {
      channel = new MessageChannel();
      channel.port1.onmessage = ({ data }) => announce(data?.revision);
      timer = setTimeout(announce, 1500);
      worker.postMessage({ type: "PUBLIC_SHELL_REVISION" }, [channel.port2]);
    } catch {
      announce();
    }
  };
  const checkInstalling = () => {
    installing?.removeEventListener("statechange", checkWaiting);
    installing = registration.installing;
    installing?.addEventListener("statechange", checkWaiting);
    checkWaiting();
  };
  const controllerChanged = () => {
    if (!serviceWorker.controller) return;
    stopRevision?.();
    const matches = serviceWorker.controller === waiting;
    if (controlled) onUpdate({ state: "active", revision: matches ? revision : undefined,
      worker: serviceWorker.controller });
    controlled = true;
    waiting = null;
  };
  registration.addEventListener("updatefound", checkInstalling);
  serviceWorker.addEventListener("controllerchange", controllerChanged);
  checkInstalling();
  return () => {
    stopRevision?.();
    waiting = null;
    installing?.removeEventListener("statechange", checkWaiting);
    registration.removeEventListener("updatefound", checkInstalling);
    serviceWorker.removeEventListener("controllerchange", controllerChanged);
  };
}

/** One explicit update request. The worker replies only with a public outcome. */
export function requestPublicShellActivation(worker, onReply) {
  let channel;
  let requestId;
  try {
    channel = new MessageChannel();
    requestId = crypto.randomUUID();
  } catch {
    onReply({ status: "blocked", reason: "request_not_sent" });
    return () => {};
  }
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.port1.onmessage = null;
    channel.port1.close();
    channel.port2.close();
  };
  channel.port1.onmessage = ({ data }) => {
    if (closed || data?.type !== "PUBLIC_SHELL_ACTIVATION_RESULT" ||
        data.request_id !== requestId) return;
    if (data.status !== "activating" && !(data.status === "blocked" &&
        ["other_windows", "check_failed"].includes(data.reason))) return;
    try { onReply({ status: data.status, reason: data.reason }); }
    finally { close(); }
  };
  try {
    worker.postMessage({ type: "ACTIVATE_PUBLIC_SHELL", request_id: requestId }, [channel.port2]);
  } catch {
    close();
    onReply({ status: "blocked", reason: "request_not_sent" });
  }
  return close;
}
