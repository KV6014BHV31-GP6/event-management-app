const CACHE = "rose-public-shell-__REVISION__";
const SHELL = __SHELL_ASSETS__;
const allowed = new Set(SHELL);

// Explicit public build assets only. No runtime API/upload/file/image discovery.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(
          SHELL.map(
            (path) =>
              new Request(path, { credentials: "omit", cache: "reload" }),
          ),
        ),
      ),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith("rose-public-shell-") && key !== CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type === "ACTIVATE_PUBLIC_SHELL") {
    const port = event.ports?.[0];
    const requestId = event.data.request_id;
    if (!port || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId || "")) return;
    const reply = (status, reason) => port.postMessage({
      type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: requestId, status,
      ...(reason ? { reason } : {}),
    });
    event.waitUntil((async () => {
      try {
        const scope = new URL(self.registration.scope);
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const inScope = windows.filter(client => {
          const url = new URL(client.url);
          return url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
        });
        if (!event.source?.id || !inScope.some(client => client.id === event.source.id)) {
          reply("blocked", "check_failed");
          return;
        }
        if (inScope.some(client => client.id !== event.source.id)) {
          reply("blocked", "other_windows");
          return;
        }
      } catch {
        reply("blocked", "check_failed");
        return;
      }
      // No cached/private records, tab URLs or account data enter the reply.
      reply("activating");
      await self.skipWaiting();
    })());
  }
  if (event.data?.type === "PUBLIC_SHELL_REVISION")
    event.ports[0]?.postMessage({ revision: CACHE.slice("rose-public-shell-".length) });
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    request.headers.has("Authorization") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/uploads/")
  )
    return;
  if (
    request.mode === "navigate" &&
    ["/", "/index.html"].includes(url.pathname)
  ) {
    event.respondWith((async () => {
      const response = await fetch(request).catch(() => null);
      if (response && ![500, 502, 503, 504].includes(response.status)) return response;
      const shell = await caches.open(CACHE).then(cache => cache.match("/index.html")).catch(() => null);
      if (!shell) return response || Response.error();
      if (!response) return shell;
      // Tag only the returned public shell. Keep the installed copy untouched.
      const html = await shell.clone().text();
      if (!html.includes("<html ")) return shell;
      const headers = new Headers(shell.headers);
      headers.delete("Content-Length");
      headers.delete("Content-Encoding");
      return new Response(html.replace("<html ", '<html data-shell-unavailable="true" '), { headers });
    })());
    return;
  }
  if (!allowed.has(url.pathname) || url.search) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then(
        async (cache) => (await cache.match(url.pathname)) || fetch(request),
      ),
  );
});
