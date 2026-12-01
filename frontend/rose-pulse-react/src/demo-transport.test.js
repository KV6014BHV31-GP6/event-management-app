import { it, expect, vi } from 'vitest';
import { createDemoTransport, isLoopbackHost } from './demo-transport.js';
it('blocks v1 v2 and file paths offline without a request', async () => {
  const fetch = vi.fn();
  const t = createDemoTransport({
    enabled: true,
    fetchImpl: fetch,
    storage: null
  });
  t.offline();
  for (const path of ['/api/v1/events', '/api/v2/events', '/uploads/a']) await expect(t.fetch(path)).rejects.toThrow(/Simulated offline/);
  expect(fetch).not.toHaveBeenCalled();
});
it('drops only a successful sync acknowledgement, preserving auth failures', async () => {
  const fetch = vi.fn().mockResolvedValueOnce({
    ok: false,
    status: 403
  }).mockResolvedValueOnce({
    ok: true,
    status: 200
  });
  const t = createDemoTransport({
    enabled: true,
    fetchImpl: fetch,
    storage: null
  });
  t.loseNextAck();
  expect((await t.fetch('/api/v2/events/a/offline-batches', {
    method: 'POST'
  })).status).toBe(403);
  await expect(t.fetch('/api/v2/events/a/offline-batches', {
    method: 'POST'
  })).rejects.toThrow(/acknowledgement/);
});

it('keeps synthetic draft profile but cannot arm public presenter transport', async () => {
  vi.stubEnv('VITE_DEMO_PROFILE', 'synthetic');
  vi.stubEnv('VITE_DEMO_PRESENTER', 'off');
  vi.resetModules();
  try {
    const { DEMO_PROFILE, PRESENTER_TOOLS, demoTransport } = await import('./demo-transport.js');
    expect(DEMO_PROFILE).toBe(true);
    expect(PRESENTER_TOOLS).toBe(false);
    demoTransport.offline();
    demoTransport.loseNextAck();
    expect(demoTransport.getSnapshot()).toMatchObject({enabled:false, mode:'connected', loseAck:false});
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('limits presenter tools to loopback hostnames', () => {
  for (const host of ['localhost', '[::1]', '127.0.0.7']) expect(isLoopbackHost(host)).toBe(true);
  for (const host of ['0.0.0.0', 'preview.example.com', 'localhost.example.com', undefined])
    expect(isLoopbackHost(host)).toBe(false);
});

it('clears armed faults, counters and saved simulated offline mode on reset', async () => {
  const storage = { getItem: vi.fn(), setItem: vi.fn() };
  const transport = createDemoTransport({ enabled: true, storage });
  transport.offline();
  transport.loseNextAck();
  await expect(transport.fetch('/api/v2/events')).rejects.toThrow(/Simulated offline/);
  transport.reset();
  expect(transport.getSnapshot()).toMatchObject({ mode: 'connected', loseAck: false, requests: 0, blocked: 0 });
  expect(storage.setItem).toHaveBeenLastCalledWith('rose.demo.synthetic.network', 'connected');
});
