import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { registerPublicShell, watchPublicShell } from "./register.js";
function harness({windows = [{id: "initiator", url: "http://127.0.0.1:5205/"}],
  scope = "http://127.0.0.1:5205/"} = {}) {
  const handlers = {};
  const cache = {
    addAll: vi.fn().mockResolvedValue(undefined),
    match: vi.fn().mockResolvedValue(new Response("public static shell")),
  };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue([]),
    delete: vi.fn(),
  };
  const context = {
    self: {
      location: { origin: "http://127.0.0.1:5205" },
      addEventListener: (name, callback) => {
        handlers[name] = callback;
      },
      registration: { scope },
      clients: { claim: vi.fn(), matchAll: vi.fn().mockResolvedValue(windows) },
      skipWaiting: vi.fn().mockResolvedValue(undefined),
    },
    caches,
    URL,
    Response,
    Headers,
    Request: class extends Request {
      constructor(path, options) {
        super(new URL(path, "http://127.0.0.1:5205"), options);
      }
    },
    fetch: vi.fn().mockRejectedValue(new Error("offline")),
  };
  const source = readFileSync("src/pwa/sw-template.js", "utf8")
    .replace("__REVISION__", "synthetic-test")
    .replace(
      "__SHELL_ASSETS__",
      JSON.stringify([
        "/index.html",
        "/assets/app.js",
        "/assets/app.css",
        "/icon.svg",
      ]),
    );
  vm.runInNewContext(source, context);
  return { handlers, cache, caches, context };
}
describe("production public AppShell boundary", () => {
  it.each([502, 503, 403, 404])("uses a marked public fallback only for transient failures (%s)", async status => {
    const {handlers, cache, context} = harness();
    const original = new Response('<html lang="en"></html>');
    cache.match.mockResolvedValue(original);
    context.fetch.mockResolvedValue(new Response("error", {status}));
    const respondWith = vi.fn();
    handlers.fetch({request: {method:"GET", mode:"navigate", url:context.self.location.origin+"/?view=offline", headers:new Headers()}, respondWith});
    const response = await respondWith.mock.calls[0][0];
    expect(response.status).toBe(status >= 500 ? 200 : status);
    expect((await response.text()).includes("data-shell-unavailable")).toBe(status >= 500);
    expect(await original.text()).not.toContain("data-shell-unavailable");
  });
  it("never registers in Vite development mode", async () => {
    const register = vi.fn();
    expect(
      await registerPublicShell({
        production: false,
        navigatorImpl: { serviceWorker: { register } },
      }),
    ).toEqual({ available: false });
    expect(register).not.toHaveBeenCalled();
  });
  it("observes install and activation without automatically applying or reloading", () => {
    const events = new EventTarget();
    const registration = new EventTarget();
    const worker = new EventTarget();
    worker.postMessage = vi.fn();
    events.controller = {};
    const updates = vi.fn();
    vi.stubGlobal("MessageChannel", undefined);
    try {
      const stop = watchPublicShell(registration, events, updates);
      registration.installing = worker;
      registration.dispatchEvent(new Event("updatefound"));
      expect(updates).not.toHaveBeenCalled();
      registration.waiting = worker;
      worker.dispatchEvent(new Event("statechange"));
      expect(updates).toHaveBeenLastCalledWith({ state: "waiting", worker });
      expect(worker.postMessage).not.toHaveBeenCalled();
      registration.waiting = null;
      events.dispatchEvent(new Event("controllerchange"));
      expect(updates).toHaveBeenLastCalledWith({ state: "active", revision: undefined, worker: events.controller });
      stop();
      events.dispatchEvent(new Event("controllerchange"));
      expect(updates).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each([false, true])("does not report the first installation as an update when already waiting is %s", alreadyWaiting => {
    const events = new EventTarget();
    const registration = new EventTarget();
    const firstWorker = new EventTarget();
    firstWorker.postMessage = vi.fn();
    events.controller = null;
    registration.installing = firstWorker;
    if (alreadyWaiting) registration.waiting = firstWorker;
    const updates = vi.fn();
    vi.stubGlobal("MessageChannel", undefined);
    const stop = watchPublicShell(registration, events, updates);
    try {
      expect(updates).not.toHaveBeenCalled();
      registration.waiting = firstWorker;
      firstWorker.dispatchEvent(new Event("statechange"));
      expect(updates).not.toHaveBeenCalled();
      expect(firstWorker.postMessage).not.toHaveBeenCalled();
      events.controller = firstWorker;
      registration.waiting = null;
      events.dispatchEvent(new Event("controllerchange"));
      expect(updates).not.toHaveBeenCalled();

      const nextWorker = new EventTarget();
      nextWorker.postMessage = vi.fn();
      registration.installing = nextWorker;
      registration.dispatchEvent(new Event("updatefound"));
      registration.waiting = nextWorker;
      nextWorker.dispatchEvent(new Event("statechange"));
      expect(updates).toHaveBeenLastCalledWith({ state: "waiting", worker: nextWorker });
      expect(nextWorker.postMessage).not.toHaveBeenCalled();
      events.controller = nextWorker;
      registration.waiting = null;
      events.dispatchEvent(new Event("controllerchange"));
      expect(updates).toHaveBeenLastCalledWith({ state: "active", revision: undefined, worker: events.controller });
      expect(updates).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      vi.unstubAllGlobals();
    }
  });
  it("pre-caches a finite public build list without API, token or uploaded records", async () => {
    const { handlers, cache } = harness();
    let work;
    handlers.install({
      waitUntil: (promise) => {
        work = promise;
      },
    });
    await work;
    const requests = cache.addAll.mock.calls[0][0];
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/index.html",
      "/assets/app.js",
      "/assets/app.css",
      "/icon.svg",
    ]);
    expect(
      requests.every(
        (request) =>
          request.credentials === "omit" &&
          !request.headers.has("Authorization"),
      ),
    ).toBe(true);
  });
  it("does not intercept private APIs, uploaded content, authenticated requests or writes", () => {
    const { handlers } = harness();
    for (const [path, method, authorization] of [
      ["/api/v1/me/registrations", "GET"],
      ["/api/v2/files/abc/content", "GET"],
      ["/uploads/events/demo.png", "GET"],
      ["/assets/app.js", "GET", "Bearer synthetic"],
      ["/index.html", "POST"],
    ]) {
      const respondWith = vi.fn();
      handlers.fetch({
        request: {
          method,
          url: `http://127.0.0.1:5205${path}`,
          headers: new Headers(
            authorization ? { Authorization: authorization } : {},
          ),
          mode: "cors",
        },
        respondWith,
      });
      expect(respondWith).not.toHaveBeenCalled();
    }
  });
  it("serves the static shell on an offline query-route navigation without caching its response", async () => {
    const { handlers, cache, context } = harness();
    let response;
    handlers.fetch({
      request: {
        method: "GET",
        url: "http://127.0.0.1:5205/?view=offline",
        headers: new Headers(),
        mode: "navigate",
      },
      respondWith: (promise) => {
        response = promise;
      },
    });
    expect(await (await response).text()).toBe("public static shell");
    expect(cache.match).toHaveBeenCalledWith("/index.html");
    expect(context.fetch).toHaveBeenCalledTimes(1);
  });
});

const activationId = "00000000-0000-4000-8000-000000000001";
async function requestActivation(h, {source = {id: "initiator"}, requestId = activationId, withPort = true} = {}) {
  const port = {postMessage: vi.fn()};
  let work;
  h.handlers.message({
    data: {type: "ACTIVATE_PUBLIC_SHELL", request_id: requestId},
    source, ports: withPort ? [port] : [],
    waitUntil: promise => { work = promise; },
  });
  await work;
  return port;
}

describe("explicit multi-window update guard", () => {
  it("keeps the waiting worker and public caches intact while another app window exists", async () => {
    const h = harness({windows: [
      {id: "initiator", url: "http://127.0.0.1:5205/?view=leader"},
      {id: "other", url: "http://127.0.0.1:5205/?view=apply&event=synthetic", visibilityState: "hidden"},
    ]});
    const port = await requestActivation(h);
    expect(h.context.self.clients.matchAll).toHaveBeenCalledExactlyOnceWith({type: "window", includeUncontrolled: true});
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: activationId, status: "blocked", reason: "other_windows",
    });
    expect(h.context.self.skipWaiting).not.toHaveBeenCalled();
    expect(h.context.self.clients.claim).not.toHaveBeenCalled();
    expect(h.caches.delete).not.toHaveBeenCalled();
    expect(h.cache.addAll).not.toHaveBeenCalled();
    expect(JSON.stringify(port.postMessage.mock.calls)).not.toContain("synthetic");
  });

  it("does not retry when a tab closes and accepts a later explicit request from the remaining tab", async () => {
    const h = harness();
    h.context.self.clients.matchAll.mockResolvedValueOnce([
      {id: "initiator", url: "http://127.0.0.1:5205/"},
      {id: "other", url: "http://127.0.0.1:5205/?view=manage"},
    ]);
    await requestActivation(h);
    expect(h.context.self.skipWaiting).not.toHaveBeenCalled();
    expect(h.context.self.clients.matchAll).toHaveBeenCalledTimes(1);
    const port = await requestActivation(h, {requestId: "00000000-0000-4000-8000-000000000002"});
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: "00000000-0000-4000-8000-000000000002", status: "activating",
    });
    expect(h.context.self.skipWaiting).toHaveBeenCalledTimes(1);
    expect(h.caches.delete).not.toHaveBeenCalled();
  });

  it("counts only windows in the current app scope", async () => {
    const h = harness({scope: "http://127.0.0.1:5205/app/", windows: [
      {id: "initiator", url: "http://127.0.0.1:5205/app/?view=leader"},
      {id: "outside", url: "http://127.0.0.1:5205/another-app/"},
      {id: "origin", url: "https://example.invalid/app/"},
    ]});
    const port = await requestActivation(h);
    expect(port.postMessage.mock.calls[0][0].status).toBe("activating");
    expect(h.context.self.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("refuses activation when the requesting window cannot be identified", async () => {
    const h = harness();
    const port = await requestActivation(h, {source: {id: "unknown"}});
    expect(port.postMessage.mock.calls[0][0]).toEqual({
      type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: activationId, status: "blocked", reason: "check_failed",
    });
    expect(h.context.self.skipWaiting).not.toHaveBeenCalled();
  });

  it("fails closed on a window inventory error without exposing its details", async () => {
    const h = harness();
    h.context.self.clients.matchAll.mockRejectedValue(new Error("private diagnostic"));
    const port = await requestActivation(h);
    expect(port.postMessage.mock.calls[0][0]).toEqual({
      type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: activationId, status: "blocked", reason: "check_failed",
    });
    expect(JSON.stringify(port.postMessage.mock.calls)).not.toContain("private diagnostic");
    expect(h.context.self.skipWaiting).not.toHaveBeenCalled();
    expect(h.caches.delete).not.toHaveBeenCalled();
  });

  it.each([{withPort: false}, {requestId: "unbound-message"}])("does not activate from an uncorrelated message: %j", async options => {
    const h = harness();
    await requestActivation(h, options);
    expect(h.context.self.clients.matchAll).not.toHaveBeenCalled();
    expect(h.context.self.skipWaiting).not.toHaveBeenCalled();
  });

  it("keeps the existing cache cleanup limited to old public shell versions on actual activation", async () => {
    const h = harness();
    h.caches.keys.mockResolvedValue(["rose-public-shell-old", "rose-public-shell-synthetic-test", "unrelated-private-cache"]);
    let work;
    h.handlers.activate({waitUntil: promise => { work = promise; }});
    await work;
    expect(h.caches.delete).toHaveBeenCalledExactlyOnceWith("rose-public-shell-old");
    expect(h.context.self.clients.claim).toHaveBeenCalledTimes(1);
  });

  it("does not expand the static allowlist to old or arbitrary assets", () => {
    const h = harness();
    for (const pathname of ["/assets/old-build.js", "/private-document.pdf"]) {
      const respondWith = vi.fn();
      h.handlers.fetch({request: {
        method: "GET", url: "http://127.0.0.1:5205" + pathname, headers: new Headers(), mode: "cors",
      }, respondWith});
      expect(respondWith).not.toHaveBeenCalled();
    }
  });
});

it("uses a verified asset revision once, with no provisional flash, and propagates it only to that controller", () => {
  const events = new EventTarget();
  const registration = new EventTarget();
  events.controller = {};
  registration.waiting = {postMessage:vi.fn()};
  const updates = vi.fn();
  vi.stubGlobal("MessageChannel", class {
    constructor() {
      this.port1 = {close:vi.fn()};
      this.port2 = {close:vi.fn(), reply:data => this.port1.onmessage({data})};
    }
  });
  const stop = watchPublicShell(registration, events, updates);
  try {
    expect(updates).not.toHaveBeenCalled();
    const [query, ports] = registration.waiting.postMessage.mock.calls[0];
    expect(query).toEqual({type:"PUBLIC_SHELL_REVISION"});
    ports[0].reply({revision:"abcdef0123456789"});
    expect(updates).toHaveBeenCalledExactlyOnceWith({
      state:"waiting", revision:"abcdef0123456789", worker:registration.waiting,
    });
    events.controller = registration.waiting;
    events.dispatchEvent(new Event("controllerchange"));
    expect(updates).toHaveBeenLastCalledWith({
      state:"active", revision:"abcdef0123456789", worker:registration.waiting,
    });
  } finally { stop(); }
});

it("does not lose the update action if reading a waiting worker revision fails", () => {
  const events = new EventTarget();
  const registration = new EventTarget();
  events.controller = {};
  registration.waiting = {postMessage:vi.fn(() => {throw new Error("port closed");})};
  const updates = vi.fn();
  const stop = watchPublicShell(registration, events, updates);
  try {
    expect(updates).toHaveBeenCalledExactlyOnceWith({state:"waiting", worker:registration.waiting});
  } finally { stop(); }
});
