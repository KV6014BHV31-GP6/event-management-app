export const DEMO_PROFILE = import.meta.env.VITE_DEMO_PROFILE === 'synthetic';
export function isLoopbackHost(hostname) {
  return ['localhost', '[::1]'].includes(hostname) || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

export const PRESENTER_TOOLS = DEMO_PROFILE && import.meta.env.VITE_DEMO_PRESENTER !== 'off' &&
  isLoopbackHost(globalThis.location?.hostname);

export function createDemoTransport({
  enabled = PRESENTER_TOOLS,
  fetchImpl = (...args) => globalThis.fetch(...args),
  storage = globalThis.sessionStorage
} = {}) {
  let mode = 'connected',
    loseAck = false,
    requests = 0,
    blocked = 0,
    pendingWrites = 0;
  const listeners = new Set();
  try {
    if (enabled && storage?.getItem('rose.demo.synthetic.network') === 'offline') mode = 'offline';
  } catch {}
  let snapshot = {
    enabled,
    mode,
    loseAck,
    requests,
    blocked
  };
  const publish = () => {
    snapshot = {
      enabled,
      mode,
      loseAck,
      requests,
      blocked
    };
    try {
      if (enabled) storage?.setItem('rose.demo.synthetic.network', mode);
    } catch {}
    for (const fn of listeners) fn();
  };
  const api = {
    subscribe: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot: () => snapshot,
    // Per-tab count only. Never retain request bodies, identities or URLs.
    hasPendingWrite: () => pendingWrites > 0,
    offline() {
      if (enabled) {
        mode = 'offline';
        publish();
      }
    },
    restore() {
      mode = 'connected';
      publish();
    },
    reset() {
      mode = 'connected';
      loseAck = false;
      requests = 0;
      blocked = 0;
      publish();
    },
    loseNextAck() {
      if (enabled) {
        loseAck = true;
        publish();
      }
    },
    async fetch(input, options = {}) {
      const path = typeof input === 'string' ? input : input.url;
      const protectedPath = /^\/(api\/v[12](\/|$)|uploads\/)/.test(new URL(path, globalThis.location?.origin || 'http://localhost').pathname);
      if (enabled && mode === 'offline' && protectedPath) {
        blocked++;
        publish();
        throw new TypeError('Simulated offline: app request blocked.');
      }
      requests++;
      publish();
      const isWrite = protectedPath && !/^(GET|HEAD|OPTIONS)$/i.test(options.method || input.method || 'GET');
      if (isWrite) pendingWrites++;
      try {
        const response = await fetchImpl(input, options);
        if (enabled && loseAck && response.ok && options.method === 'POST' && /\/offline-batches$/.test(path)) {
          loseAck = false;
          publish();
          await response.arrayBuffer?.();
          throw new TypeError('Demo: successful sync acknowledgement deliberately lost. Reconcile the saved batch.');
        }
        return response;
      } finally {
        if (isWrite) pendingWrites--;
      }
    }
  };
  return api;
}
export const demoTransport = createDemoTransport();
