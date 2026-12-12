import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App.jsx";
import { ApiError, createRuntime } from "./service.js";
import { createPhase2Api } from "./phase2-api.js";
import { changeLanguage, tr } from "./i18n/index.js";

const ID = "01K00000000000000000000001";
const event = {
  id: 1,
  public_id: "ABCDEFGHIJKLMNOPQRSTU",
  organizer_id: ID,
  title: "Synthetic community gathering",
  overview: "A synthetic event for UI testing.",
  location: "Synthetic community hall",
  start_time: "2027-03-15T10:00:00Z",
  end_time: "2027-03-15T12:00:00Z",
  online_quota: 1,
  offline_quota: 0,
  status: "active",
  image_path: null,
  created_at: "2026-11-02T00:00:00Z",
  updated_at: "2026-11-02T00:00:00Z",
};
const record = {
  id: ID,
  event_id: 1,
  participant_id: ID,
  created_by_user_id: ID,
  channel: "online",
  status: "pending",
  created_at: event.created_at,
  updated_at: event.updated_at,
};
async function setup({ view = "home", params = "", role, methods = {} } = {}) {
  window.history.replaceState({}, "", `/?view=${view}${params}`);
  const profile = { id: ID, username: "synthetic-user", role: role || "user" };
  const api = {
    getEvents: vi
      .fn()
      .mockImplementation(async ({ page = 1, pageSize = 6 }) => ({
        data: [event],
        page,
        page_size: pageSize,
        total_count: 1,
        total_pages: 1,
      })),
    getEvent: vi.fn().mockResolvedValue(event),
    getMyRegistrations: vi.fn().mockResolvedValue([]),
    login: vi.fn().mockResolvedValue("synthetic-token"),
    getMe: vi.fn().mockResolvedValue(profile),
    ...methods,
  };
  const storage = {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };
  const runtime = createRuntime({ api, storage });
  if (role)
    await runtime.signIn({
      username: profile.username,
      password: "synthetic-password",
    });
  await runtime.restore();
  render(<App runtime={runtime} />);
  return { user: userEvent.setup(), runtime, api, storage };
}
beforeEach(() => {
  window.history.replaceState({}, "", "/");
});

it.each([undefined, "user"])("keeps staff destinations out of the %s menu and direct offline route", async role => {
  await setup({ view: "offline", role });
  expect(screen.queryByRole("link", {name: "Offline drafts"})).toBeNull();
  expect(screen.queryByRole("link", {name: "Applications & check-in"})).toBeNull();
  expect(screen.queryByRole("link", {name: "Manage registrations"})).toBeNull();
  expect(screen.queryByText("Device storage and retention")).toBeNull();
  expect(screen.getByRole("link", {name: "My registrations"})).toHaveAttribute("href",
    role ? "?view=registrations" : "?view=operations&booking=1");
});

it("opens the exact application from a long list and returns focus to its View button", async () => {
  const rows = Array.from({length: 40}, (_, i) => ({
    ...record, id: "01K" + String(i).padStart(23, "0"), first_name: "Sample", last_name: String(i),
  }));
  const target = rows[32];
  const getRegistration = vi.fn(async () => ({...target, income_band_code: null}));
  const {user} = await setup({view: "manage", role: "organizer", methods: {
    getOrganizerRegistrations: async () => rows, getRegistration,
  }});
  const row = (await screen.findByText(target.id)).closest("article");
  await user.click(within(row).getByRole("button", {name: "View"}));
  expect(await screen.findByRole("heading", {name: "Application details"})).toHaveFocus();
  await screen.findByText("Not provided");
  expect(screen.getByText(target.id)).toBeVisible();
  expect(screen.queryByText(rows[31].id)).toBeNull();
  expect(getRegistration.mock.calls.map(([id]) => id)).toEqual([target.id]);
  await user.click(screen.getByRole("button", {name: "Back to applications"}));
  const restored = (await screen.findByText(target.id)).closest("article");
  expect(within(restored).getByRole("button", {name: "View"})).toHaveFocus();
});

async function loginApp(fetchImpl, params = '') {
  window.history.replaceState({}, '', `/?view=login${params}`);
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
  const runtime = createRuntime({ api: createPhase2Api({ fetchImpl }), storage });
  await runtime.restore();
  const view = render(<App runtime={runtime} />);
  return { ...view, runtime, storage, user: userEvent.setup() };
}

it('LF01 keeps the real App401 refusal visible after the real runtime advances its security revision without reading the body', async () => {
  const json = vi.fn(() => new Promise(() => {}));
  const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, json }));
  const { user, runtime, storage } = await loginApp(fetchImpl);
  const before = runtime.getSnapshot().revision, subtree = document.querySelector('.view-transition');
  await user.type(screen.getByLabelText('Username'), 'synthetic-denied');
  const password = crypto.randomUUID();
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: /^Log in/ }));
  await waitFor(() => expect(runtime.getSnapshot().revision > before).toBe(true), { onTimeout: error => error });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/auth/login');
  expect(fetchImpl.mock.calls[0][1].method).toBe('POST');
  expect(json).not.toHaveBeenCalled();
  expect(document.querySelector('.view-transition') !== subtree).toBe(true);
  expect(runtime.getSnapshot()).toMatchObject({ user: null, hasToken: false, identityBlocked: true });
  expect(screen.getByLabelText('Password').value === '').toBe(true);
  expect(screen.getByRole('button', { name: /^Log in/ })).toBeEnabled();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes('Incorrect username or password. Please try again.'))).toBe(true);
});

const loginRefusal = 'Incorrect username or password. Please try again.';
const httpReply = data => ({ ok: true, status: 200, json: async () => data });
function publicLoginRead(path, profile = { id: ID, username: 'synthetic-user', role: 'user' }) {
  if (path === '/api/v1/users/me') return httpReply(profile);
  if (path.startsWith('/api/v1/events/')) return httpReply(event);
  if (path.startsWith('/api/v1/events')) {
    const query = new URL(path, 'http://localhost').searchParams;
    return httpReply({ data: [event], page: Number(query.get('page')) || 1,
      page_size: Number(query.get('page_size')) || 24, total_count: 1, total_pages: 1 });
  }
  throw new TypeError('Unexpected controlled read.');
}
function fillLogin() {
  fireEvent.change(screen.getByLabelText(tr('Username')), { target: { value: 'synthetic-login' } });
  fireEvent.change(screen.getByLabelText(tr('Password')), { target: { value: crypto.randomUUID() } });
  return screen.getByLabelText(tr('Password')).form;
}

it('LF03 bounds pending double submit and clears old feedback for an intentional successful retry', async () => {
  let posts = 0, releaseFirst, releaseSecond;
  const json401 = vi.fn(() => new Promise(() => {}));
  const fetchImpl = vi.fn(async path => {
    if (path === '/api/v1/auth/login') {
      posts++;
      return new Promise(resolve => {
        if (posts === 1) releaseFirst = () => resolve({ ok: false, status: 401, json: json401 });
        else releaseSecond = () => resolve(httpReply({ access_token: crypto.randomUUID(), token_type: 'bearer' }));
      });
    }
    return publicLoginRead(path);
  });
  const { runtime, storage } = await loginApp(fetchImpl);
  const form = fillLogin(), submittedPassword = screen.getByLabelText('Password');
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  fireEvent.submit(form); fireEvent.submit(form);
  expect(posts).toBe(1);
  expect(screen.getByRole('button', { name: /^Please wait/ })).toBeDisabled();
  await act(async () => releaseFirst());
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(true);
  expect(submittedPassword.value === '').toBe(true);
  expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
  fireEvent.submit(fillLogin());
  expect(posts).toBe(2);
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(false);
  expect(screen.getByRole('button', { name: /^Please wait/ })).toBeDisabled();
  await act(async () => releaseSecond());
  await waitFor(() => expect(runtime.getSnapshot().user?.id === ID).toBe(true), { onTimeout: error => error });
  expect(window.location.search.includes('view=home')).toBe(true);
  expect(posts).toBe(2);
  expect(json401).not.toHaveBeenCalled();
  expect(Boolean(screen.queryByLabelText('Password'))).toBe(false);
  expect(storage.setItem.mock.calls.every(([key]) => key === 'rose.live.access-token')).toBe(true);
});

it.each(['failure', 'success'])('LF04 a late%s cannot navigate or repaint after leaving Login', async outcome => {
  let release;
  const fetchImpl = vi.fn(async path => path === '/api/v1/auth/login'
    ? new Promise(resolve => { release = () => resolve(outcome === 'failure'
      ? { ok: false, status: 401, json: vi.fn() }
      : httpReply({ access_token: crypto.randomUUID(), token_type: 'bearer' })); }) : publicLoginRead(path));
  const { user } = await loginApp(fetchImpl);
  fireEvent.submit(fillLogin());
  await user.click(screen.getByRole('link', { name: 'Recover account access' }));
  expect(window.location.search).toBe('?view=recovery');
  await act(async () => release());
  expect(window.location.search).toBe('?view=recovery');
  expect(Boolean(Array.from(document.querySelectorAll('[role="alert"]')).find(node => node.textContent.includes(loginRefusal)))).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Cancel and return to Login' }));
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(false);
  expect(screen.getByLabelText('Password').value === '').toBe(true);
});

it('LF04 popstate exit and re-entry invalidate an older pending failure on the same Login route', async () => {
  let release;
  const fetchImpl = vi.fn(async () => new Promise(resolve => { release = () => resolve({ ok: false, status: 401, json: vi.fn() }); }));
  await loginApp(fetchImpl);
  fireEvent.submit(fillLogin());
  act(() => { window.history.pushState({}, '', '?view=help'); window.dispatchEvent(new PopStateEvent('popstate')); });
  act(() => { window.history.pushState({}, '', '?view=login'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await act(async () => release());
  expect(window.location.search).toBe('?view=login');
  expect(Boolean(screen.queryByRole('alert'))).toBe(false);
  expect(screen.getByRole('button', { name: /^Log in/ }).disabled).toBe(false);
});

it('LF04 an older transport failure cannot replace the refusal from a newer explicit login attempt', async () => {
  let posts = 0, rejectOld;
  const fetchImpl = vi.fn(async () => {
    if (++posts === 1) return new Promise((resolve, reject) => { rejectOld = reject; });
    return { ok: false, status: 401, json: vi.fn() };
  });
  const { user } = await loginApp(fetchImpl);
  fireEvent.submit(fillLogin());
  await user.click(screen.getByRole('link', { name: 'Recover account access' }));
  await user.click(screen.getByRole('button', { name: 'Cancel and return to Login' }));
  fireEvent.submit(fillLogin());
  await waitFor(() => expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(true), { onTimeout: error => error });
  await act(async () => rejectOld(new TypeError()));
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(true);
  expect(posts).toBe(2);
});

it.each(['logout', 'another actor'])('LF04 late failure cannot repaint after%s changes the session revision', async transition => {
  let posts = 0, releaseOld, currentToken;
  const other = { id: '01K00000000000000000000002', username: 'synthetic-other', role: 'user' };
  const fetchImpl = vi.fn(async path => {
    if (path === '/api/v1/auth/login') {
      if (++posts === 1) return new Promise(resolve => { releaseOld = () => resolve({ ok: false, status: 401, json: vi.fn() }); });
      currentToken = crypto.randomUUID();
      return httpReply({ access_token: currentToken, token_type: 'bearer' });
    }
    return publicLoginRead(path, other);
  });
  const { runtime } = await loginApp(fetchImpl);
  fireEvent.submit(fillLogin());
  await act(async () => {
    if (transition === 'logout') runtime.logout();
    else await runtime.signIn({ username: 'synthetic-other', password: crypto.randomUUID() });
  });
  const currentRevision = runtime.getSnapshot().revision;
  await act(async () => releaseOld());
  expect(runtime.getSnapshot().revision).toBe(currentRevision);
  expect(runtime.getSnapshot().user?.id === other.id).toBe(transition === 'another actor');
  expect(runtime.getSnapshot().identityBlocked).toBe(false);
  if (transition === 'another actor') {
    let calls = 0, correct = false;
    await runtime.withVerifiedAccount(async (token, profile) => { calls++; correct = token === currentToken && profile.id === other.id; });
    expect(calls).toBe(1); expect(correct).toBe(true);
  }
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(false);
  expect(window.location.search).toBe('?view=login');
});

it('LF05 the visible rejected account switch keeps the previous offline actor locked', async () => {
  let posts = 0;
  const leader = { id: ID, username: 'synthetic-leader', role: 'leader' };
  const fetchImpl = vi.fn(async path => path === '/api/v1/auth/login'
    ? ++posts === 1 ? httpReply({ access_token: crypto.randomUUID(), token_type: 'bearer' }) : { ok: false, status: 401, json: vi.fn() }
    : publicLoginRead(path, leader));
  const storage = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() };
  const runtime = createRuntime({ api: createPhase2Api({ fetchImpl }), storage });
  await runtime.signIn({ username: 'synthetic-leader', password: crypto.randomUUID() });
  await runtime.restore();
  window.history.replaceState({}, '', '?view=login'); render(<App runtime={runtime} />);
  const revision = runtime.getSnapshot().revision;
  fireEvent.submit(fillLogin());
  await waitFor(() => expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(true), { onTimeout: error => error });
  expect(runtime.getSnapshot().revision > revision).toBe(true);
  expect(runtime.getSnapshot()).toMatchObject({ identityBlocked: true, hasToken: false, user: null, offlineActor: null });
  await expect(runtime.freshOfflineIdentity(leader)).rejects.toMatchObject({ status: 401 });
  const restarted = createRuntime({ api: createPhase2Api({ fetchImpl }), storage: { getItem: () => null } });
  expect(() => restarted.unlockSyntheticWorkspace({ syntheticConfirmed: true })).toThrow();
});

it('LF04 a successful old runtime cannot navigate the App after its runtime prop is replaced', async () => {
  let releaseOld;
  const oldFetch = vi.fn(async path => path === '/api/v1/auth/login'
    ? new Promise(resolve => { releaseOld = () => resolve(httpReply({ access_token: crypto.randomUUID(), token_type: 'bearer' })); })
    : publicLoginRead(path));
  const view = await loginApp(oldFetch);
  fireEvent.submit(fillLogin());
  const other = { id: '01K00000000000000000000002', username: 'synthetic-replacement', role: 'user' };
  const replacement = createRuntime({ api: createPhase2Api({ fetchImpl: async path => path === '/api/v1/auth/login'
    ? httpReply({ access_token: crypto.randomUUID(), token_type: 'bearer' }) : publicLoginRead(path, other) }),
    storage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() } });
  await replacement.signIn({ username: 'synthetic-replacement', password: crypto.randomUUID() });
  await replacement.restore();
  view.rerender(<App runtime={replacement} />);
  await act(async () => releaseOld());
  expect(window.location.search).toBe('?view=login');
  expect(replacement.getSnapshot().user?.id === other.id).toBe(true);
  expect(Boolean(screen.queryByRole('alert')?.textContent.includes(loginRefusal))).toBe(false);
});

it('LF06 Malay refusal uses the existing translation and retains the selected event route', async () => {
  await changeLanguage('ms');
  const json = vi.fn(() => new Promise(() => {}));
  const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, json }));
  await loginApp(fetchImpl, `&event=${event.public_id}`);
  fireEvent.submit(fillLogin());
  await waitFor(() => expect(Boolean(screen.queryByRole('alert')?.textContent.includes(tr(loginRefusal)))).toBe(true), { onTimeout: error => error });
  expect(window.location.search.includes(`event=${event.public_id}`)).toBe(true);
  expect(screen.getByLabelText(tr('Password')).value === '').toBe(true);
  expect(fetchImpl).toHaveBeenCalledTimes(1); expect(json).not.toHaveBeenCalled();
});

it('discovers assisted account recovery from Login and keeps its code out of the route', async () => {
  const { user } = await setup({ view: 'login' });
  await user.click(screen.getByRole('link', { name: 'Recover account access' }));
  expect(await screen.findByRole('heading', { name: 'Recover account access' })).toBeInTheDocument();
  expect(screen.getByLabelText('Recovery code')).toHaveAttribute('type', 'password');
  expect(window.location.search).toBe('?view=recovery');
  expect(screen.getByText(/No message is sent or identity checked/)).toBeInTheDocument();
});
it('keeps verified Profile identity and local Logout alongside the real own-profile form', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200, json: async () => ({
    contract_version: 'rose.demo-journey.v1', account: { id: ID, username: 'synthetic-user', role: 'user' },
    profile: { display_name: 'Editable synthetic display', preferred_language: 'en', version: 0, updated_at: null },
    as_of_utc: '2026-11-03T08:00:00Z',
  }) });
  const { user, storage } = await setup({ view: 'profile', role: 'user' });
  expect(screen.getByRole('heading', { name: 'synthetic-user' })).toBeInTheDocument();
  await screen.findByDisplayValue('Editable synthetic display');
  await user.click(screen.getByRole('button', { name: 'Log out of this tab' }));
  expect(screen.queryByRole('form', { name: 'Personal profile' })).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue('Editable synthetic display')).not.toBeInTheDocument();
  expect(storage.removeItem).toHaveBeenCalledWith('rose.live.access-token');
});

describe("React application workflows (controlled API fixtures)", () => {
  it.each([
    [undefined, "en"],
    ["user", "ms"],
  ])(
    "shows a public preview but blocks sharing the local origin for role %s in %s",
    async (role, language) => {
      await changeLanguage(language);
      const canary = "synthetic-private-must-not-share";
      const registerGuestForEvent = vi.fn();
      const registerForEvent = vi.fn();
      const { user, api } = await setup({
        view: "event",
        role,
        params: `&event=${event.public_id}&token=${canary}&registration=${canary}&national_id=${canary}`,
        methods: {
          getEvent: vi
            .fn()
            .mockResolvedValue({
              ...event,
              national_id: canary,
              token: canary,
              registration_id: canary,
            }),
          registerGuestForEvent,
          registerForEvent,
        },
      });
      const copy = vi
        .spyOn(navigator.clipboard, "writeText")
        .mockResolvedValue();
      await user.click(await screen.findByRole("button", { name: tr("Show"), exact: true }));
      const preview = (await screen.findByLabelText(tr("Event share message"))).value;
      expect(screen.queryByRole("link", { name: tr("Share on WhatsApp") })).toBeNull();
      expect(screen.queryByRole("button", { name: tr("Share via device") })).toBeNull();
      expect(preview).toContain(event.title);
      expect(preview).toContain(event.location);
      expect(preview).not.toContain(canary);
      expect(preview).not.toContain(window.location.origin);
      expect(copy).not.toHaveBeenCalled();
      expect(api.getEvent).toHaveBeenCalledWith(
        event.public_id,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(registerGuestForEvent).not.toHaveBeenCalled();
      expect(registerForEvent).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: tr("Share"), exact: true }));
      await user.click(
        screen.getByRole("button", { name: tr("Copy share message") }),
      );
      expect(copy).toHaveBeenCalledWith(preview);
      expect(screen.queryByRole("button", { name: tr("Copy event link") })).toBeNull();
      expect(registerGuestForEvent).not.toHaveBeenCalled();
      expect(registerForEvent).not.toHaveBeenCalled();
    },
  );
  it("renders the live list and explicit EN/MS choices with formal review still pending", async () => {
    const { user, api } = await setup();
    expect(
      await screen.findByRole("heading", { name: event.title }),
    ).toBeVisible();
    expect(api.getEvents).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 24, keyword: "" }),
    );
    await user.click(screen.getByRole("button", { name: "EN" }));
    expect(
      screen.getByText(/Malay wording and consent for sensitive information are still under review/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "English" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Bahasa Melayu" })).toBeEnabled();
    expect(screen.queryByText("5,000")).not.toBeInTheDocument();
  });
  it("searches displayed event content and resets pagination", async () => {
    const { user, api } = await setup({
      view: "events",
      params: "&page=3&pageSize=12",
    });
    await screen.findByRole("heading", { name: event.title });
    const search = screen.getByRole("searchbox", { name: "Search events" });
    await user.clear(search);
    await user.type(search, "Synthetic community hall");
    await user.click(screen.getByRole("button", { name: "Search events" }));
    await waitFor(() =>
      expect(api.getEvents).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, pageSize: 24, keyword: "" }),
      ),
    );
    expect(new URLSearchParams(window.location.search).get("keyword")).toBe("Synthetic community hall");
    expect(await screen.findByRole("heading", { name: event.title })).toBeVisible();
    expect(screen.queryByLabelText("Category")).not.toBeInTheDocument();
  });
  it("keeps API failure visible and provides a read-only retry without mock fallback", async () => {
    const getEvents = vi
      .fn()
      .mockRejectedValue(
        new ApiError("server", "The service is temporarily unavailable."),
      );
    const { user } = await setup({ methods: { getEvents } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "temporarily unavailable",
    );
    expect(
      screen.queryByRole("heading", { name: event.title }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(getEvents).toHaveBeenCalledTimes(2));
  });
  it("requires an explicit guest choice and submits exactly one application", async () => {
    const registerGuestForEvent = vi
      .fn()
      .mockResolvedValue({ ...record, created_by_user_id: null });
    const { user, storage } = await setup({
      view: "apply",
      params: `&event=${event.public_id}`,
      methods: { registerGuestForEvent },
    });
    await screen.findByRole("button", { name: /Continue as guest/ });
    expect(registerGuestForEvent).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Continue as guest/ }));
    await user.type(screen.getByLabelText("First name"), "Synthetic");
    await user.type(screen.getByLabelText("Last name"), "Example");
    await user.type(screen.getByLabelText("Phone"), "TEST");
    await user.type(screen.getByLabelText("National ID"), "SYNTHETIC-ONLY-001");
    fireEvent.change(screen.getByLabelText("Age group"), {
      target: { value: "18_29" },
    });
    await user.click(screen.getByRole("radio", { name: "Female" }));
    for (const field of ["Marital status", "Address", "Income band code"])
      expect(screen.queryByLabelText(field)).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /Submit application/ }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Application submitted successfully" });
    expect(dialog).toHaveTextContent(record.id);
    expect(dialog).toHaveTextContent("Pending");
    expect(dialog).toHaveTextContent("Submitted name");
    expect(dialog).toHaveTextContent("Synthetic Example");
    expect(dialog).not.toHaveTextContent("Name unavailable");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("heading", { name: "Pending review" })).toHaveFocus();
    expect(registerGuestForEvent).toHaveBeenCalledTimes(1);
    expect(registerGuestForEvent).toHaveBeenCalledWith(
      event.public_id,
      expect.objectContaining({
        first_name: "Synthetic",
        income_band_code: null,
      }),
      1,
    );
    for (const field of [
      "address",
      "marriage_status",
      "medical_record",
    ])
      expect(Object.hasOwn(registerGuestForEvent.mock.calls[0][1], field)).toBe(
        false,
      );
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        /Guest applications cannot be retrieved here after you leave/,
      ),
    ).toBeInTheDocument();
  });
  it("retains selected event through Signup → Login and does not automatically log in", async () => {
    const createUser = vi
      .fn()
      .mockResolvedValue({ id: ID, username: "synthetic-new", role: "user" });
    const { user, api } = await setup({
      view: "signup",
      params: `&event=${event.public_id}`,
      methods: { createUser },
    });
    await user.type(screen.getByLabelText("Username"), "synthetic-new");
    await user.type(screen.getByLabelText("Password"), "synthetic-password");
    await user.click(screen.getByRole("button", { name: /Create account/ }));
    expect(
      await screen.findByRole("heading", { name: "Account created" }),
    ).toBeVisible();
    expect(api.login).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Create another account" }),
    ).toBeEnabled();
    const panel = screen.getByRole("heading", {
      name: "Account created",
    }).parentElement;
    await user.click(within(panel).getByRole("link", { name: /Log in/ }));
    expect(window.location.search).toContain(`event=${event.public_id}`);
    expect(screen.getByLabelText("Username")).toHaveValue("synthetic-new");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    await user.type(screen.getByLabelText("Password"), "synthetic-password");
    await user.click(screen.getByRole("button", { name: /^Log in/ }));
    await screen.findByRole("heading", { name: "Join this event" });
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(window.location.search).toContain("view=apply");
  });
  it("blocks a Leader write and keeps offline drafts reachable from the Leader workspace", async () => {
    const createEvent = vi.fn();
    const { user } = await setup({
      view: "create",
      role: "leader",
      methods: { createEvent },
    });
    expect(
      await screen.findByRole("heading", {
        name: "Organizer account required",
      }),
    ).toBeVisible();
    expect(screen.queryByLabelText("Event title")).not.toBeInTheDocument();
    expect(createEvent).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("navigation", { name: "Main navigation" })).getByRole("link", { name: "Leader workspace" }));
    expect(screen.getByRole("heading", { name: "Leader workspace" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Offline drafts" }));
    expect(await screen.findByRole("heading", { name: "Offline registration drafts" })).toBeVisible();
  });
  it("opens managed creation, blocks unsent image selections and sends a single versioned create", async () => {
    const createEvent = vi.fn();
    const writes = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (path, options) => {
      if (options?.method !== "POST" || !path.endsWith("/events")) return {ok: false, status: 404, json: async () => ({})};
      const body = JSON.parse(options.body);
      writes.push({path, body});
      return httpReply({contract_version:body.contract_version, operation_id:body.operation_id,
        outcome:"applied", kind:"event_create", resource_id:event.public_id, effects:{}});
    });
    const { user } = await setup({view:"create", role:"organizer", methods:{createEvent}});
    const form = (await screen.findByLabelText("Event title")).form;
    if (form.closest("details")) form.closest("details").open = true;
    const submit = within(form).getByRole("button", {name:"Create draft"});
    await user.upload(within(form).getByLabelText(/Event image/), new File(["synthetic"], "synthetic.png", {type:"image/png"}));
    expect(submit).toBeDisabled();
    await user.click(within(form).getByRole("button", {name:"Clear unuploaded files"}));
    expect(submit).toBeEnabled();
    for (const [name,value] of Object.entries({
      title:event.title, overview:event.overview, location:event.location, start_time:"2027-03-15T10:00",
      end_time:"2027-03-15T12:00", registration_opens_at:"2027-03-01T08:00",registration_closes_at:"2027-03-14T22:00",
      checkin_opens_at:"2027-03-15T09:30",checkin_closes_at:"2027-03-15T12:00",
    })) fireEvent.change(form.elements.namedItem(name), {target:{value}});
    await user.click(submit);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].path).toMatch(/operations\/events$/);
    expect(writes[0].body.data.event).toMatchObject({title:event.title,image_file_ids:[]});
    expect(writes[0].body.operation_id).toBeTruthy();
    expect(createEvent).not.toHaveBeenCalled();
    const nav = within(screen.getByRole("navigation", {name:"Main navigation"}));
    await user.click(nav.getByRole("link",{name:"Events"}));
    await user.click(nav.getByRole("link",{name:"Create event"}));
    expect(await screen.findByLabelText("Event title")).toHaveValue("");
    expect(writes).toHaveLength(1);
  });
  it("requires cancellation confirmation and rereads the authoritative status", async () => {
    let status = "pending";
    const getMyRegistrations = vi.fn(async () => [{ ...record, status }]);
    const cancelRegistration = vi.fn(async () => {
      status = "cancelled";
      return { ...record, status };
    });
    const { user } = await setup({
      view: "registrations",
      role: "user",
      methods: { getMyRegistrations, cancelRegistration },
    });
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(cancelRegistration).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText("Cancelled", { selector: ".status" }),
      ).toBeVisible(),
    );
    expect(cancelRegistration).toHaveBeenCalledTimes(1);
    expect(getMyRegistrations).toHaveBeenCalledTimes(2);
  });
  it("loads organizer details and displays a server waiting response after approval", async () => {
    let status = "pending";
    const getOrganizerRegistrations = vi.fn(async () => [
      { ...record, first_name: "Synthetic", last_name: "Example", status },
    ]);
    const getRegistration = vi.fn(async () => ({ ...record, status }));
    const approveRegistration = vi.fn(async () => {
      status = "waiting";
      return { ...record, status };
    });
    const { user } = await setup({
      view: "manage",
      role: "organizer",
      methods: {
        getOrganizerRegistrations,
        getRegistration,
        approveRegistration,
      },
    });
    await user.click(await screen.findByRole("button", { name: "View" }));
    expect(
      await screen.findByRole("heading", { name: "Application details" }),
    ).toBeVisible();
    expect(getRegistration).toHaveBeenCalledWith(ID, "synthetic-token");
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(
        screen.getByText("Waiting list", { selector: ".status" }),
      ).toBeVisible(),
    );
    expect(approveRegistration).toHaveBeenCalledTimes(1);
  });
  it("updates a current event and reads it back without rounding unchanged server seconds", async () => {
    let current = { ...event, start_time: "2027-03-15T10:00:31Z" };
    const getEvent = vi.fn(async () => current);
    const updateEvent = vi.fn(async (_, patch) => {
      current = { ...current, ...patch };
      return current;
    });
    const { user } = await setup({
      view: "edit",
      role: "organizer",
      params: `&event=${event.public_id}`,
      methods: { getEvent, updateEvent },
    });
    await screen.findByDisplayValue(event.title);
    await user.clear(screen.getByLabelText("Event title"));
    await user.type(
      screen.getByLabelText("Event title"),
      "Synthetic revised event",
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByRole("heading", { name: "Your event is updated." }),
    ).toBeVisible();
    expect(updateEvent).toHaveBeenCalledWith(
      event.public_id,
      { title: "Synthetic revised event" },
      "synthetic-token",
    );
    expect(getEvent).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Make another edit" }));
    expect(
      await screen.findByDisplayValue("Synthetic revised event"),
    ).toBeVisible();
    expect(getEvent).toHaveBeenCalledTimes(3);
  });
  it("does not offer Guest after restore401 until explicit Logout", async () => {
    window.history.replaceState(
      {},
      "",
      `/?view=apply&event=${event.public_id}`,
    );
    const api = {
      getEvent: vi.fn().mockResolvedValue(event),
      getMe: vi
        .fn()
        .mockRejectedValue(new ApiError("unauthorized", "Expired login", 401)),
      registerGuestForEvent: vi.fn(),
    };
    const runtime = createRuntime({
      api,
      storage: {
        getItem: () => "synthetic-expired-token",
        removeItem: vi.fn(),
      },
    });
    render(<App runtime={runtime} />);
    expect(
      await screen.findByText("We couldn’t verify your saved login. Sign in again, or sign out before choosing Guest."),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Continue as guest/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Log out before choosing Guest" }),
    );
    expect(
      await screen.findByRole("button", { name: /Continue as guest/ }),
    ).toBeVisible();
    expect(api.registerGuestForEvent).not.toHaveBeenCalled();
  });
  it("keeps a closed mobile drawer inert and gives every icon navigation item an accessible name", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const { user } = await setup();
    const sidebar = document.querySelector(".sidebar");
    expect(sidebar).toHaveAttribute("inert");
    expect(sidebar).toHaveAttribute("aria-hidden", "true");
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(sidebar).not.toHaveAttribute("inert");
    expect(
      within(sidebar).getByRole("link", { name: "Events" }),
    ).toHaveAttribute("aria-label", "Events");
    await user.click(screen.getByRole("button", { name: "Close navigation" }));
    expect(sidebar).toHaveAttribute("inert");
    vi.unstubAllGlobals();
  });
  it("local Logout removes private registration content from the UI", async () => {
    const { user, storage } = await setup({
      view: "registrations",
      role: "user",
      methods: { getMyRegistrations: vi.fn().mockResolvedValue([record]) },
    });
    await screen.findByText(ID);
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(screen.queryByText(ID)).not.toBeInTheDocument();
    expect(storage.removeItem).toHaveBeenCalledWith("rose.live.access-token");
  });
});
it('shows safe managed workflow state and registration window instead of legacy Active',async()=>{await setup({view:'events',methods:{getEvents:vi.fn(async()=>({data:[{...event,workflow:{state:'postponed',timezone:'Asia/Kuala_Lumpur',registration_opens_at:'2026-11-01T00:00:00Z',registration_closes_at:'2027-03-14T00:00:00Z'}}],page:1,page_size:6,total_count:1,total_pages:1}))}});expect(await screen.findByText('Postponed')).toBeInTheDocument();expect(screen.queryByText('Active')).not.toBeInTheDocument();expect(screen.getByText(/Registration closes/)).toBeInTheDocument();});
it('home selects upcoming published events and excludes cancelled, completed and postponed records',async()=>{const upcoming={...event,title:'Upcoming published',workflow:{state:'published'}};await setup({methods:{getEvents:vi.fn(async()=>({data:[{...event,public_id:'BCDEFGHIJKLMNOPQRSTUV',title:'Cancelled should not feature',status:'cancelled'}, {...event,public_id:'CDEFGHIJKLMNOPQRSTUVW',title:'Postponed should not feature',workflow:{state:'postponed'}}, {...event,public_id:'DEFGHIJKLMNOPQRSTUVWX',title:'Completed should not feature',status:'completed'},upcoming],page:1,page_size:24,total_count:4,total_pages:1}))}});expect(await screen.findByText('Upcoming published')).toBeInTheDocument();expect(screen.queryByText('Cancelled should not feature')).not.toBeInTheDocument();expect(screen.queryByText('Postponed should not feature')).not.toBeInTheDocument();expect(screen.queryByText('Completed should not feature')).not.toBeInTheDocument();});
it('primary Apply opens the managed Guest form and hands the confirmed reference to Guest booking access', async () => {
  const managed = {...event, workflow: {state: 'published', timezone: 'Asia/Kuala_Lumpur',
    registration_opens_at: '2026-11-01T00:00:00Z', registration_closes_at: '2027-03-14T00:00:00Z'}};
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_path, options) => {
    const body = JSON.parse(options.body);
    return {ok: true, status: 200, json: async () => ({
      contract_version: body.contract_version, operation_id: body.operation_id, outcome: 'applied',
      kind: 'application_create', resource_id: ID, effects: {registration_id: ID, status: 'pending'},
    })};
  });
  const {user} = await setup({view: 'event', params: '&event=' + event.public_id, methods: {getEvent: vi.fn(async () => managed)}});
  await user.click(await screen.findByRole('link', {name: 'Apply for this event'}));
  const form = await screen.findByRole('form', {name: 'Submit application'});
  expect(screen.getByText("Guest", {selector:".identity-row span"})).toBeVisible();
  expect(screen.getByText(event.overview)).toBeInTheDocument();
  for (const [label, value] of [['First name', 'Siti'], ['Last name', 'Demo'], ['Phone', '00000001'], ['National ID', 'SIM-0001']])
    await user.type(within(form).getByLabelText(label), value);
  fireEvent.change(within(form).getByLabelText('Age group'), {target: {value: '18_29'}});
  expect(within(form).getByRole('radio', {name: 'Female'})).not.toBeChecked();
  await user.click(within(form).getByRole('radio', {name: 'Female'}));
  const reviewSummary = within(form).getByText('Review your application');
  if (!reviewSummary.closest('details').open) await user.click(reviewSummary);
  expect(await within(form).findByText('SIM-0001')).toBeVisible();
  await user.click(within(form).getByRole('button', {name: 'Edit application details'}));
  expect(within(form).getByLabelText('First name')).toHaveFocus();
  await user.click(within(form).getByRole('button', {name: 'Submit application'}));
  const dialog = await screen.findByRole('dialog', {name: 'Application submitted successfully'});
  expect(dialog).toHaveTextContent(ID);
  await user.click(within(dialog).getByRole('button', {name: 'View application'}));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(fetch.mock.calls[0][0]).toBe('/api/v2/operations/events/' + event.public_id + '/applications');
  expect(fetch.mock.calls[0][1].headers['X-Application-Key']).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(screen.getByLabelText('Registration reference')).toHaveValue(ID);
  expect(screen.getByText('Guest lookup')).toHaveFocus();
  expect(fetch).toHaveBeenCalledTimes(1);
});


it('shows a retry instead of a spinner when event details fail without a message', async () => {
  const getEvent = vi.fn().mockRejectedValueOnce(new Error('')).mockResolvedValue(event);
  const {user} = await setup({view:'event', params:'&event='+event.public_id, methods:{getEvent}});
  expect(await screen.findByText('Event details are unavailable.')).toBeVisible();
  expect(screen.queryByText('Loading event details?')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Refresh'}));
  expect(await screen.findByRole('heading',{name:event.title})).toBeVisible();
  expect(getEvent).toHaveBeenCalledTimes(2);
});

it('keeps all six source events and an unknown listing, with correct public page counts', async () => {
  const ids = ['nu26_9e2df27817a19d6a','nu26_f8eddfff6a6f9f0c','nu26_a3be1706dde219c3','nu26_5f4182417579f5e0','nu26_d45df20b703e6a31','nu26_2e5bc6a07cdb4f66'];
  const source = ids.map((public_id,index) => ({...event,public_id,title:`Source activity ${index}`}));
  const exercise = ['-AmZswKlKz_Z5Qrzir9US','G-jh8E9o09Kb6IeT_rBK8'].map((public_id,index) => ({...event,public_id,title:`Exercise activity ${index}`}));
  const rows = [...exercise,...source,{...event,title:'New neighbourhood workshop'}];
  const getEvents = vi.fn(async ({page,pageSize}) => ({data:rows.slice((page-1)*pageSize,page*pageSize),page,
    page_size:pageSize,total_count:rows.length,total_pages:Math.ceil(rows.length/pageSize)}));
  const {user} = await setup({view:'events', methods:{getEvents}});
  await screen.findByRole('heading',{name:'Source activity 5'});
  expect(getEvents).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading',{name:'Exercise activity 0'})).not.toBeInTheDocument();
  expect(screen.queryByRole('link',{name:/practice activities|demo exercises/i})).not.toBeInTheDocument();
  expect(screen.getByText('7 events')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Next page'}));
  await screen.findByRole('heading',{name:'New neighbourhood workshop'});
  expect(getEvents).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('link',{name:'New neighbourhood workshop'}));
  await screen.findByRole('heading',{name:event.title});
  await user.click(screen.getByRole('link',{name:'All events'}));
  await screen.findByRole('heading',{name:'New neighbourhood workshop'});
  expect(getEvents).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('heading',{name:'Exercise activity 1'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Next page'})).toBeDisabled();
  await user.click(screen.getByRole('link',{name:'Community events'}));
  await screen.findByRole('heading',{name:'Source activity 5'});
  expect(getEvents).toHaveBeenCalledTimes(1);
  expect(screen.getByText('6 events')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Next page'})).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox',{name:'Events per page'}),'3');
  await user.click(screen.getByRole('button',{name:'Next page'}));
  await screen.findByRole('heading',{name:'Source activity 5'});
  await user.selectOptions(screen.getByRole('combobox',{name:'Events per page'}),'6');
  expect(screen.getByRole('combobox',{name:'Events per page'})).toBeVisible();
  await user.selectOptions(screen.getByRole('combobox',{name:'Events per page'}),'3');
  expect(screen.getByRole('button',{name:'Next page'})).toBeEnabled();
  await user.selectOptions(screen.getByRole('combobox',{name:'Events per page'}),'6');
  await user.click(screen.getByRole('button',{name:'Refresh'}));
  await waitFor(() => expect(getEvents).toHaveBeenCalledTimes(2));
  fireEvent.focus(window);
  await waitFor(() => expect(getEvents).toHaveBeenCalledTimes(3));
});


it.each([
  [undefined,'apply'], ['user','apply'], ['leader','leader'], ['organizer','operations'],
])('R2 routes a %s event selection to %s with the same event', async (role,destination) => {
  const managedEvent={...event,workflow:{state:'published',version:1,timezone:'Asia/Kuala_Lumpur',registration_opens_at:event.created_at,registration_closes_at:event.start_time}};
  const catalogue={page:1,page_size:24,total_pages:1,total_count:1,data:[managedEvent]};
  const pool={available:1,approved:0,capacity:1,offer_holds:0};
  vi.spyOn(globalThis,'fetch').mockImplementation(async path => ({
    ok:true, status:200, json:async()=>path.endsWith('/me/leader-events') ? {events:[managedEvent]} : path.endsWith('/stats') ? {
      counts:{pending:0,approved:0,waiting:0,offer_holds:0,applications:0},
      quota:{online:pool,offline:pool},attribution:{direct:0,leader_referral:0,unknown:0},
      alert:{state:'normal'},instruction:{text:''},
    } : {
      event, workflow:{state:'published',version:1,registration_opens_at:event.created_at,registration_closes_at:event.start_time},
      leaders:[], reports:[],
    },
  }));
  const {user}=await setup({view:'operations',role,methods:{
    getEvents:vi.fn(async()=>catalogue), getEvent:vi.fn(async()=>managedEvent),
    getOrganizerEvents:vi.fn(async()=>catalogue),
    getOrganizerRegistrations:vi.fn(async()=>[]),
  }});
  if(role!=='leader') await user.click(screen.getByRole('button',{name:'Choose an event'}));
  await screen.findByRole('option',{name:event.title});
  await user.selectOptions(screen.getByRole('combobox',{name:'Event'}),event.public_id);
  const query=new URLSearchParams(window.location.search);
  expect(query.get('view')).toBe(destination);
  expect(query.get('event')).toBe(event.public_id);
  if(destination==='apply') {
    expect(await screen.findByRole('heading',{name:'Apply for this event'})).toBeVisible();
    expect(screen.queryByRole('heading',{name:'Log in to continue'})).not.toBeInTheDocument();
  }
});

it('R2 opens the existing accountless lookup from the desktop guest sidebar', async()=>{
  const {user}=await setup();
  const sidebar=screen.getByRole('navigation',{name:'Main navigation'});
  await user.click(within(sidebar).getByRole('link',{name:'My registrations'}));
  expect(new URLSearchParams(window.location.search).get('booking')).toBe('1');
  expect(screen.getByRole('heading',{name:'Check my application'})).toBeVisible();
  expect(screen.getByRole('form',{name:'Get lookup code'})).toBeVisible();
});

it("keeps an event across an explicit account switch without carrying referral or registration data", async () => {
  const {user} = await setup({view:"event", params:"&event="+event.public_id+"&ref=old-ref&registration="+ID,role:"organizer"});
  await screen.findByRole("heading", {name:event.title});
  expect(screen.getByRole("link", {name:"Review applications"})).toHaveAttribute("href",expect.stringContaining("view=manage"));
  expect(screen.queryByRole("link", {name:"Apply for this event"})).toBeNull();
  await user.click(screen.getByRole("button",{name:"Log out"}));
  expect(window.location.search).toBe("?view=login&event="+event.public_id);
  await user.type(screen.getByLabelText("Username"),"synthetic-user");
  await user.type(screen.getByLabelText("Password"),"synthetic-password");
  await user.click(screen.getByRole("button",{name:/^Log in/}));
  await screen.findByRole("heading",{name:event.title});
  expect(window.location.search).toBe("?view=event&event="+event.public_id);
  expect(screen.getByText(/Signed in as synthetic-user/)).toBeVisible();
});

it("updates the registration cutoff while the same event remains open", async () => {
  vi.useFakeTimers({toFake:["Date"]});
  try {
    vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
    const managed = {...event,workflow:{state:"published",timezone:"Asia/Kuala_Lumpur",registration_closes_at:"2027-02-01T00:00:01Z"}};
    await setup({view:"event",params:"&event="+event.public_id,methods:{getEvent:async()=>managed}});
    await screen.findByRole("link",{name:"Apply for this event"});
    vi.setSystemTime(new Date("2027-02-01T00:00:02Z"));
    await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(()=>expect(screen.queryByRole("link",{name:"Apply for this event"})).toBeNull());
    expect(await screen.findByRole("heading",{name:event.title})).toBeVisible();
    expect(screen.getAllByText("Applications closed").length).toBeGreaterThan(0);
  } finally {vi.useRealTimers();}
});

it("revalidates a BFCache return and restores an unsent form only for the same verified member", async () => {
  const {user, api, runtime} = await setup({role:"user", view:"apply", params:"&event="+event.public_id});
  await user.type(await screen.findByLabelText("First name"), "Unsent synthetic");
  const before = runtime.getSnapshot().revision;
  let verify;
  api.getMe.mockImplementationOnce(() => new Promise(resolve => { verify = resolve; }));
  act(() => window.dispatchEvent(Object.assign(new Event("pageshow"), {persisted: true})));
  expect(screen.queryByDisplayValue("Unsent synthetic")).toBeNull();
  expect(runtime.getSnapshot().checking).toBe(true);
  await act(async () => verify({id:ID,role:"user",username:"synthetic-user"}));
  expect(await screen.findByDisplayValue("Unsent synthetic")).toBeVisible();
  expect(runtime.getSnapshot().revision).toBeGreaterThan(before);
  expect(screen.getByText(/unsent application was restored/i)).toBeVisible();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await user.click(screen.getByRole("button",{name:"Log out"}));
    expect(screen.getByDisplayValue("Unsent synthetic")).toBeVisible();
    expect(runtime.getSnapshot().user.id).toBe(ID);
    await user.click(screen.getByRole("button",{name:"Log out"}));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(runtime.getSnapshot().user).toBeFalsy();
    expect(runtime.readFormDraft("legacy:"+event.public_id)).toBeNull();
  } finally { confirm.mockRestore(); }
});

it("closes language choices on Escape or an outside pointer and restores keyboard focus", async () => {
  const {user} = await setup({view:"events"});
  const trigger = screen.getByRole("button",{name:"EN"});
  await user.click(trigger);
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded","false");
  await user.click(trigger);
  fireEvent.pointerDown(document.querySelector("main"));
  expect(trigger).toHaveAttribute("aria-expanded","false");
});

it("hands an owned managed Edit route to the authenticated versioned workspace", async () => {
  const managed = {...event, workflow:{state:"published", timezone:"Asia/Kuala_Lumpur", version:3}};
  const paths = [];
  vi.spyOn(globalThis,"fetch").mockImplementation(async (path, options) => {
    paths.push([path, options.method]);
    return {ok:false,status:503,json:async()=>({detail:{message:"Synthetic read interrupted."}})};
  });
  const {api} = await setup({view:"edit",params:"&event="+event.public_id,role:"organizer",
    methods:{getEvent:async()=>managed,updateEvent:vi.fn()}});
  await waitFor(()=>expect(paths).toContainEqual(["/api/v2/operations/events/"+event.public_id,"GET"]));
  expect(screen.queryByRole("button",{name:"Save changes"})).toBeNull();
  expect(api.updateEvent).not.toHaveBeenCalled();
});

it("reserves allocation terminology for staff and distinguishes configured capacity", async () => {
  const fixture = {...event,quota:{online:{approved:3, capacity:10, allocatable:2},offline:{approved:1,capacity:5},
    total:{approved:4,capacity:15}, waitingCount:0},online_quota:10,offline_quota:5};
  await setup({view:"events",methods:{getEvents:async()=>({data:[fixture],page:1,page_size:6,total_count:1,total_pages:1})}});
  await screen.findByRole("heading",{name:event.title});
  expect(screen.getByText("15 total places")).toBeInTheDocument();
  expect(screen.queryByText(/Available to allocate/)).toBeNull();
  expect(screen.getByRole("meter",{name:"Online registration"})).toHaveAttribute("aria-valuenow","3");
  expect(screen.queryByText(/Available to allocate: (4|7)/)).toBeNull();
});


it("keeps an assigned leader's exact application route and returns to the same event", async () => {
  const managed = {...event, workflow: {version: 1, state: 'published', timezone: 'Asia/Kuala_Lumpur'}};
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const path = new URL(url, window.location.origin).pathname;
    const body = path.endsWith('/registrations/' + ID)
      ? {registration: {...record, first_name: 'Synthetic', last_name: 'LeaderEntry',
          event_public_id: event.public_id}, event_public_id: event.public_id,
          version: 1, booking_state: 'pending', review: {state: 'awaiting_review'}, allowed_actions: []}
      : path.endsWith('/events/' + event.public_id)
        ? {event: managed, workflow: managed.workflow}
        : path.endsWith('/leaders')
          ? {leaders: [{leader_id: ID, active: true, reserved_quota: 1, version: 1}]}
          : path.endsWith('/outreach')
            ? {reports: []}
            : path.endsWith('/promotion')
              ? {state: 'draft', version: 1, paused: false, text: ''}
              : [];
    return {ok: true, status: 200, json: async () => body};
  });
  const {user} = await setup({view: 'leader', role: 'leader',
    params: '&event=' + event.public_id + '&registration=' + ID,
    methods: {getEvent: async () => managed}});
  expect(await screen.findByRole('heading', {name: 'View application', exact: true})).toBeVisible();
  {
    const ref = await screen.findByText(ID,{selector:'.review-reference p'});
    const details = ref.closest('details');
    if (!details.open) details.querySelector('summary').click();
    expect(ref).toBeVisible();
  }
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/registrations/' + ID))).toBe(true);
  expect(screen.queryByRole('form', {name: 'Review application'})).toBeNull();
  await user.click(screen.getByRole('button', {name: 'Leader workspace', exact: true}));
  expect(new URLSearchParams(window.location.search).get('view')).toBe('leader');
  expect(new URLSearchParams(window.location.search).get('event')).toBe(event.public_id);
  expect(new URLSearchParams(window.location.search).has('registration')).toBe(false);
  expect(await screen.findByText('No outreach reports yet.')).toBeVisible();
  expect(fetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
});

it.each(["correction_requested", "offered"])("continues the member's exact %s booking after intake closes", async state => {
  const otherId = "01K00000000000000000000002";
  const offerId = "synthetic-held-offer";
  const correction = state === "correction_requested";
  const managed = {...event, workflow: {state: "published", version: 1, timezone: "Asia/Kuala_Lumpur",
    registration_opens_at: "2020-01-01T00:00:00Z", registration_closes_at: "2020-01-02T00:00:00Z"}};
  const owned = {...record, first_name: "Synthetic", last_name: "SameRecord",
    event_public_id: event.public_id, event_title: event.title, event_timezone: "Asia/Kuala_Lumpur",
    event_start_time: event.start_time, phone: "SYNTHETIC-PHONE", supporting_documents: [],
    status: correction ? "pending" : "waiting", review_state: correction ? state : "approved"};
  const getOwnedRegistrationDetail = vi.fn(async () => owned);
  const getRegistration = vi.fn();
  const getOrganizerRegistrations = vi.fn();
  const requests = [];
  let saved = false;
  const readPath = "/api/v2/operations/registrations/" + ID;
  const actionPath = correction ? readPath + "/correction" : "/api/v2/operations/offers/" + offerId + "/accept";
  const current = () => ({
    registration: {...owned, status: saved && !correction ? "approved" : owned.status},
    event_public_id: event.public_id, event_title: event.title, version: saved ? 5 : 4,
    booking_state: saved ? correction ? "pending" : "approved" : correction ? "pending" : "offered",
    review: {state: !correction ? "eligible" : saved ? "awaiting_review" : "correction_requested",
      reason: "Synthetic clarification", correction_fields: correction ? ["note"] : []},
    allowed_actions: saved ? [] : correction ? ["correct"] : ["accept_offer", "decline_offer"],
    ...(correction ? {} : {offer: {id: offerId, registration_id: ID, version: 3, state: saved ? "accepted" : "offered",
      expires_at: "2030-04-12T13:00:00Z"}}),
  });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    const path = new URL(url, window.location.origin).pathname;
    if (path === "/api/v2/operations/me/profile" && options.method === "GET") return httpReply({
      contract_version: "rose.demo-journey.v1", account: {id: ID, username: "synthetic-user", role: "user"},
      profile: {display_name: "", preferred_language: "en", version: 0, updated_at: null}, as_of_utc: event.created_at,
    });
    requests.push([path, options.method]);
    if (path === readPath && options.method === "GET") return httpReply(current());
    if (path === actionPath && options.method === "POST") {
      const body = JSON.parse(options.body);
      expect(body.expected_version).toBe(correction ? 4 : 3);
      expect(body.data).toEqual(correction ? {note: "Synthetic correction for this application"} : {});
      saved = true;
      return httpReply({contract_version: body.contract_version, operation_id: body.operation_id,
        outcome: "applied", kind: correction ? "correction" : "offer_accept",
        resource_id: correction ? ID : offerId, effects: {registration_id: ID, status: correction ? "pending" : "approved"}});
    }
    throw new Error("Unexpected member booking request " + path);
  });
  const {user} = await setup({view: "registrations", role: "user",
    params: "&event=" + event.public_id + "&registration=" + ID, methods: {
      getEvent: vi.fn(async () => managed),
      getMyRegistrations: vi.fn(async () => [owned, {...owned, id: otherId, first_name: "Other synthetic"}]),
      getOwnedRegistrationDetail, getRegistration, getOrganizerRegistrations,
    }});
  const link = await screen.findByRole("link", {name: "Continue saved application"});
  expect(link).toHaveAttribute("href", "?view=operations&event=" + event.public_id + "&registration=" + ID);
  expect(fetch.mock.calls.map(([path, options]) => [path, options.method]))
    .toEqual([["/api/v2/operations/me/profile", "GET"]]);
  await user.click(link);
  expect(await screen.findByRole("heading", {name: "View application", exact: true})).toBeVisible();
  {
    const ref = await screen.findByText(ID,{selector:'.review-reference p'});
    const details = ref.closest('details');
    if (!details.open) details.querySelector('summary').click();
    expect(ref).toBeVisible();
  }
  expect(screen.getByRole("heading", {name: "Synthetic SameRecord"})).toBeVisible();
  expect(new URLSearchParams(window.location.search).get("event")).toBe(event.public_id);
  expect(new URLSearchParams(window.location.search).get("registration")).toBe(ID);
  expect(requests).toEqual([[readPath, "GET"]]);
  expect(getOwnedRegistrationDetail.mock.calls).toEqual([[ID, "synthetic-token"]]);
  expect(getRegistration).not.toHaveBeenCalled();
  expect(getOrganizerRegistrations).not.toHaveBeenCalled();
  expect(screen.queryByText(otherId)).toBeNull();
  expect(screen.queryByRole("form", {name: "Review application"})).toBeNull();
  expect(screen.queryByRole("form", {name: "Submit application"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Choose a registration"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Publish"})).toBeNull();
  if (correction) {
    const form = screen.getByRole("form", {name: "Submit correction"});
    await user.type(within(form).getByLabelText("Correction note"), "Synthetic correction for this application");
    await user.click(within(form).getByRole("button", {name: "Submit correction"}));
  } else {
    await user.click(screen.getByRole("button", {name: "Accept place"}));
  }
  await waitFor(() => expect(requests).toEqual([[readPath, "GET"], [actionPath, "POST"], [readPath, "GET"]]));
  await waitFor(() => expect(screen.queryByRole(correction ? "form" : "button",
    {name: correction ? "Submit correction" : "Accept place"})).toBeNull());
  {
    const ref = await screen.findByText(ID,{selector:'.review-reference p'});
    const details = ref.closest('details');
    if (!details.open) details.querySelector('summary').click();
    expect(ref).toBeVisible();
  }
  expect(fetch.mock.calls.every(([, options]) => options.headers.Authorization === "Bearer synthetic-token")).toBe(true);
});

it("opens a verified member's direct same-record operations route with one registration GET", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(httpReply({
    registration: {...record, first_name: "Synthetic", last_name: "Member", event_public_id: event.public_id},
    event_public_id: event.public_id, version: 1, booking_state: "pending",
    review: {state: "awaiting_review"}, allowed_actions: [],
  }));
  await setup({view: "operations", role: "user",
    params: "&event=" + event.public_id + "&registration=" + ID});
  {
    const ref = await screen.findByText(ID,{selector:'.review-reference p'});
    const details = ref.closest('details');
    if (!details.open) details.querySelector('summary').click();
    expect(ref).toBeVisible();
  }
  expect(fetch.mock.calls.map(([path, options]) => [path, options.method]).sort())
    .toEqual([["/api/v2/operations/me/profile", "GET"], ["/api/v2/operations/registrations/" + ID, "GET"]].sort());
  expect(screen.queryByRole("form", {name: "Review application"})).toBeNull();
});

it.each([undefined, "leader"])("keeps the direct operations registration route closed for %s", async role => {
  const fetch = vi.spyOn(globalThis, "fetch");
  await setup({view: "operations", role, params: "&event=" + event.public_id + "&registration=" + ID});
  expect(await screen.findByRole("heading", {name: role ? "Organizer account required" : "Log in to continue"})).toBeVisible();
  expect(screen.queryByRole("heading", {name: "View application", exact: true})).toBeNull();
  expect(fetch.mock.calls.map(([path, options]) => [path, options.method]))
    .toEqual(role ? [["/api/v2/operations/me/profile", "GET"]] : []);
});

it("blocks a saved but unverified member login before any registration read", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  window.history.replaceState({}, "", "?view=operations&event=" + event.public_id + "&registration=" + ID);
  const runtime = createRuntime({api: {
    getMe: vi.fn().mockRejectedValue(new ApiError("unauthorized", "Expired login", 401)),
  }, storage: {getItem: () => "synthetic-expired-token", removeItem: vi.fn()}});
  render(<App runtime={runtime}/>);
  expect(await screen.findByRole("heading", {name: "Log in to continue"})).toBeVisible();
  expect(runtime.getSnapshot().identityBlocked).toBe(true);
  expect(screen.queryByRole("form", {name: "Get lookup code"})).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([undefined, "user"])("opens the legacy review summary before submission for %s", async role => {
  const { user } = await setup({role, view: "apply", params: "&event=" + event.public_id});
  if (!role) await user.click(await screen.findByRole("button", {name: /Continue as guest/}));
  const firstName = await screen.findByLabelText("First name");
  const summary = screen.getByText("Review your application").closest("details");
  expect(summary).not.toBeVisible();
  await user.type(firstName, "Synthetic");
  expect(summary).not.toBeVisible();
  for (const [label, value] of [['Last name','Person'],['Phone','000012345678'],['National ID','SIM-REVIEW']])
    await user.type(screen.getByLabelText(label),value);
  fireEvent.change(screen.getByLabelText('Age group'),{target:{value:'18_29'}});
  await user.click(screen.getByRole('radio',{name:'Female'}));
  expect(summary).not.toHaveAttribute("hidden");
  await user.click(within(summary).getByText("Review your application"));
  expect(summary).toHaveAttribute("open");
  expect(within(summary).getByText("Synthetic")).toBeVisible();
  await user.click(within(summary).getByRole("button", {name: "Edit application details"}));
  expect(firstName).toHaveFocus();
});


it('does not claim a guest profile is verified', async () => {
  await setup({view:'profile'});
  expect(screen.getByText('Log in to see your account and registrations.')).toBeVisible();
  expect(screen.queryByText("Account verified.")).toBeNull();
});

it('retains Past events on search and shows singular event and place counts', async () => {
  const past = {...event, end_time:'2020-01-01T00:00:00Z', start_time:'2019-12-31T23:00:00Z'};
  const {user} = await setup({view:'events',params:'&group=past',methods:{getEvents:async()=>({data:[past],page:1,total_count:1,total_pages:1})}});
  expect(await screen.findByText('1 event')).toBeVisible();
  expect(screen.getByText('1 total place')).toBeVisible();
  await user.type(screen.getByRole('searchbox',{name:'Search events'}),'Synthetic community hall');
  await user.click(screen.getByRole('button',{name:'Search events'}));
  expect(new URLSearchParams(window.location.search).get('group')).toBe('past');
  expect(await screen.findByRole('heading',{name:event.title})).toBeVisible();
});

it('refreshes a cached catalogue when returning after its 30 second lifetime', async () => {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(new Date('2026-12-05T00:00:00Z'));
  try {
    const {user, api} = await setup({view:'events'});
    await screen.findByRole('heading',{name:event.title});
    await user.click(screen.getByRole('link',{name:event.title}));
    await screen.findByRole('heading',{name:event.title});
    vi.setSystemTime(new Date('2026-12-05T00:00:31Z'));
    await user.click(screen.getByRole('link',{name:'All events'}));
    await waitFor(() => expect(api.getEvents).toHaveBeenCalledTimes(2));
  } finally { vi.useRealTimers(); }
});

it('offers an event-scoped guest return from login', async () => {
  const {user} = await setup({view:'login',params:'&event='+event.public_id});
  await user.click(screen.getByRole('link',{name:'Continue as guest'}));
  expect(new URLSearchParams(location.search).get('view')).toBe('apply');
  expect(new URLSearchParams(location.search).get('event')).toBe(event.public_id);
});

it('offers distinct recovery paths from an empty filtered search', async () => {
  const {user} = await setup({view:'events',params:'&group=past&keyword=notfound'});
  await screen.findByRole('heading',{name:'No results'});
  const empty = screen.getByRole('heading',{name:'No results'}).closest('.empty-state');
  expect(within(empty).getByRole('link',{name:'Clear search'})).toHaveAttribute('href',expect.stringContaining('group=past'));
  await user.click(within(empty).getByRole('link',{name:'Clear search'}));
  await user.click(await screen.findByRole('link',{name:'View all events'}));
  expect(new URLSearchParams(location.search).has('keyword')).toBe(false);
  expect(new URLSearchParams(location.search).has('group')).toBe(false);
  expect(await screen.findByRole('heading',{name:event.title})).toBeVisible();
});


it('returns the same event and referral after participant login', async () => {
  const ref = 'abcdefghijklmnopqrstuvwx';
  const {user} = await setup({view:'login',params:'&event='+event.public_id+'&ref='+ref});
  await user.type(screen.getByLabelText('Username'),'synthetic-user');
  await user.type(screen.getByLabelText('Password'),'synthetic-password');
  await user.click(screen.getByRole('button',{name:/^Log in/}));
  await waitFor(() => expect(new URLSearchParams(location.search).get('view')).toBe('apply'));
  expect(new URLSearchParams(location.search).get('event')).toBe(event.public_id);
  expect(new URLSearchParams(location.search).get('ref')).toBe(ref);
});

const heldQuota = {
  online:{approved:9,capacity:10,offer_holds:1,available:0},
  offline:{approved:8,capacity:10,offer_holds:2,available:0},
  total:{approved:17,capacity:20,offer_holds:3,available:0},waitingCount:4,
};
it.each(['en','ms'])('shows held places separately on the public event in %s', async language => {
  await changeLanguage(language);
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-09T04:00:00Z'));
  const fixture = {...event, online_quota:10, offline_quota:10, quota:heldQuota,
    workflow:{state:'published', timezone:'Asia/Kuala_Lumpur',
      registration_opens_at:'2026-12-01T00:00:00Z', registration_closes_at:'2027-03-14T00:00:00Z'}};
  await setup({view:'event', params:'&event=' + event.public_id, methods:{getEvent:async () => fixture}});
  const section = (await screen.findByRole('heading', {name:tr('Registration availability')})).closest("aside");
  for (const [name, approved, holds] of [["Online registration", 9, 1], ["Assisted registration", 8, 2]]) {
    const pool = within(section).getByRole("group", {name:tr(name)});
    expect(pool).toHaveTextContent(tr("{{count}} of {{total}} confirmed", {count:approved, total:10}));
    expect(pool).toHaveTextContent(tr("{{count}} awaiting reply", {count:holds}));
    expect(pool).toHaveTextContent(tr("{{count}} available", {count:0}));
    expect(pool.querySelector(".capacity-held").style.width).toBe(holds*10 + "%");
  }
  expect(within(section).getByText(tr('Approved applications join the waiting list automatically.'))).toBeInTheDocument();
  expect(within(section).getByRole("link", {name:tr("Apply for waiting list")})).toHaveAttribute("href", "?view=apply&event="+event.public_id);
  expect(screen.getByText(tr("Waiting list open"))).toBeVisible();
  expect(screen.queryByText(tr("Applications open"))).toBeNull();
});

it('shows public card holds and never counts a held place as allocatable', async () => {
  const fixture = {...event, online_quota:10, offline_quota:10,
    quota:{...heldQuota, online:{...heldQuota.online,allocatable:1}}};
  await setup({view:'events', methods:{getEvents:async () => ({
    data:[fixture],page:1,page_size:6,total_count:1,total_pages:1})}});
  await screen.findByRole('heading', {name:event.title});
  expect(screen.getByRole("group",{name:"Online registration"})).toHaveTextContent(/9 of 10 confirmed.*1 awaiting reply/);
  expect(screen.getByRole("group",{name:"Assisted registration"})).toHaveTextContent(/8 of 10 confirmed.*2 awaiting reply/);
  expect(screen.queryByText(/Available to allocate/)).toBeNull();
});

it('keeps legacy confirmed counts without claiming unknown holds or free places', async () => {
  const fixture = {...event, quota:{online:{approved:9,capacity:10},offline:{approved:8,capacity:10},
    total:{approved:17,capacity:20},waitingCount:4}};
  await setup({view:'event',params:'&event=' + event.public_id,methods:{getEvent:async () => fixture}});
  await screen.findByText('9 of 10 confirmed');
  expect(screen.queryByText(/awaiting reply/)).toBeNull();
  expect(screen.queryByText(/Available to allocate/)).toBeNull();
});

describe("event decisions and refresh continuity", () => {
  const full = {...event, workflow:{state:"published", timezone:"Asia/Kuala_Lumpur"},
    quota:heldQuota, online_quota:10, offline_quota:10};
  const detail = methods => setup({view:"event", params:"&event="+event.public_id,
    methods:{getEvent:async()=>full, ...methods}});
  it.each(["waiting", "pending", "approved", "cancelled", "rejected"])("opens an existing %s application without inviting a duplicate", async status => {
    const getMyRegistrations = vi.fn(async()=>[{...record, status, event_public_id:event.public_id}]);
    await setup({view:"event", role:"user", params:"&event="+event.public_id, methods:{
      getMyRegistrations, getEvent:async()=>full}});
    const link = await screen.findByRole("link",{name:"View my application"});
    expect(link).toHaveAttribute("href","?view=registrations&event="+event.public_id+"&registration="+ID);
    expect(screen.queryByRole("link",{name:/^Apply/})).toBeNull();
    expect(getMyRegistrations).toHaveBeenCalledTimes(1);
  });
  it("keeps the same action slot disabled until the private refresh succeeds", async () => {
    let reject;
    const getMyRegistrations = vi.fn().mockResolvedValueOnce([record])
      .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
      .mockResolvedValue([]);
    const {user} = await setup({view:"event", role:"user", params:"&event="+event.public_id,
      methods:{getMyRegistrations, getEvent:async()=>full}});
    const slot = (await screen.findByRole("link",{name:"View my application"})).closest("[data-action-slot]");
    act(()=>window.dispatchEvent(new Event("focus")));
    await waitFor(()=>expect(getMyRegistrations).toHaveBeenCalledTimes(2));
    expect(within(slot).getByRole("button",{name:"View my application"})).toBeDisabled();
    await act(async()=>reject(new Error("Interrupted")));
    expect(within(slot).getByRole("button",{name:"View my application"})).toBeDisabled();
    expect(screen.queryByRole("link",{name:/^Apply/})).toBeNull();
    await user.click(screen.getByRole("button",{name:"Retry"}));
    expect(await within(slot).findByRole("link",{name:"Apply for waiting list"})).toBeVisible();
  });
  it("checks an existing application on direct entry and after event login", async () => {
    const getMyRegistrations = vi.fn(async () => [record]);
    await setup({view:"apply", role:"user", params:"&event="+event.public_id, methods:{
      getMyRegistrations, getEvent:async()=>full}});
    expect(await screen.findByRole("link",{name:"View my application"})).toHaveAttribute("href",
      "?view=registrations&event="+event.public_id+"&registration="+ID);
    expect(screen.queryByLabelText("First name")).toBeNull();
    expect(getMyRegistrations).toHaveBeenCalledTimes(1);
  });
  it("does not reuse a mismatched event reference", async () => {
    const getMyRegistrations = vi.fn(async()=>[{...record, event_public_id:"ABCDEFGHIJKLMNOPQRSTX"}]);
    await setup({view:"event", role:"user", params:"&event="+event.public_id,
      methods:{getEvent:async()=>full, getMyRegistrations}});
    await screen.findByRole("link",{name:"Apply for waiting list"});
    expect(screen.queryByRole("link",{name:"View my application"})).toBeNull();
  });
  it("avoids a second application if the private read fails", async () => {
    await setup({view:"event", role:"user", params:"&event="+event.public_id,
      methods:{getEvent:async()=>full, getMyRegistrations:vi.fn().mockRejectedValue(new Error("Interrupted"))}});
    expect(await screen.findByRole("link", {name:"Check applications"})).toHaveAttribute("href","?view=registrations");
    expect(screen.queryByRole("link",{name:/^Apply/})).toBeNull();
  });
  it("does not offer a waiting list outside the server registration window", async () => {
    await detail({getEvent:async()=>({...full, registration_state:"closed"})});
    await screen.findByText("Applications closed");
    expect(screen.queryByRole("link",{name:/^Apply/})).toBeNull();
    expect(screen.queryByText("Waiting list open")).toBeNull();
  });
  it("uses the online pool alone, including zero configured places", async () => {
    const quota = {online:{approved:0, capacity:0, available:0},offline:{approved:0, capacity:8, available:8},
      total:{approved:0, capacity:8, available:8},waitingCount:0};
    const getMyRegistrations = vi.fn();
    await detail({getEvent:async()=>({...full,online_quota:0,offline_quota:8,quota}),getMyRegistrations});
    await screen.findByRole("link",{name:"Apply for waiting list"});
    expect(getMyRegistrations).not.toHaveBeenCalled();
    const pool = screen.getByRole("group",{name:"Online registration"});
    expect(pool.querySelector(".capacity-track")).toBeNull();
    expect(pool).toHaveTextContent("No places");
    expect(pool).not.toHaveTextContent("0 / 0");
    expect(screen.getByText("8 available")).toBeVisible();
  });
  it("does not infer a full online pool from offline holds or a nonempty queue", async () => {
    const quota = {...heldQuota, online:{approved:9,capacity:10,offer_holds:0,available:1},
      total:{...heldQuota.total, offer_holds:2, available:1}};
    await detail({getEvent:async()=>({...full,quota})});
    await screen.findByRole("link",{name:"Apply for this event"});
    expect(screen.getByText("1 available")).toBeVisible();
    expect(screen.queryByText("Waiting list open")).toBeNull();
  });
  it("keeps catalogue cards mounted during refresh and after a failed refresh", async () => {
    let reject;
    const getEvents = vi.fn().mockResolvedValueOnce({data:[full],page:1,total_pages:1,total_count:1})
      .mockImplementationOnce(()=>new Promise((_, fail)=>{reject=fail;}));
    const {user} = await setup({view:"events", methods:{getEvents}});
    const title = await screen.findByRole("heading",{name:event.title});
    expect(screen.queryByText("Registration details")).toBeNull();
    await user.click(screen.getByRole("button",{name:"Refresh"}));
    expect(title).toBeVisible();
    expect(screen.getByRole("button",{name:"Refresh"})).toBeDisabled();
    await act(async()=>reject(new Error("Offline")));
    expect(title).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Showing the last event list.");
    expect(screen.getByRole("button",{name:"Refresh"})).toBeEnabled();
  });
  it("retains the detail and disables a stale application until a successful refresh", async () => {
    const getEvent = vi.fn().mockResolvedValueOnce(full).mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValue(full);
    const {user} = await detail({getEvent});
    const title = await screen.findByRole("heading",{name:event.title});
    await user.click(screen.getByRole("button",{name:"Refresh"}));
    expect(await screen.findByText("Connection lost")).toBeVisible();
    expect(title).toBeVisible();
    expect(screen.queryByRole("link",{name:/^Apply/})).toBeNull();
    await user.click(screen.getByRole("button",{name:"Refresh"}));
    expect(await screen.findByRole("link",{name:"Apply for waiting list"})).toBeVisible();
  });
  it("uses the correct date segment and retains search through both directions", async () => {
    const {user} = await setup({view:"events",params:"&keyword=community"});
    await screen.findByRole("heading",{name:event.title});
    await user.click(screen.getByRole("link",{name:"Past"}));
    expect(screen.getByRole("link",{name:"Past"})).toHaveAttribute("aria-current","page");
    expect(screen.getByText("No results")).toBeVisible();
    await user.click(screen.getByRole("link",{name:"Upcoming"}));
    expect(screen.getByRole("searchbox")).toHaveValue("community");
    expect(screen.getByRole("heading",{name:event.title})).toBeVisible();
  });
});
