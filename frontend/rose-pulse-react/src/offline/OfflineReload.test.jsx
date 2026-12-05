import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import App from "../App.jsx";
import { ApiError, createRuntime } from "../service.js";
import { createSyntheticAccess, OFFLINE_ACCESS_KEY } from "./access.js";

const event = { id: 1, public_id: "ABCDEFGHIJKLMNOPQRSTU", title: "Synthetic offline event", status: "active" };
const staff = { id: "01K00000000000000000000001", username: "sample-staff", role: "organizer" };
const participant = { id: "01K00000000000000000000002", username: "sample-public", role: "user" };
const unavailable = () => new ApiError("network", "Synthetic transport unavailable");
const consent = { syntheticConfirmed: true };

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, "", "?view=offline&event=" + event.public_id);
});

async function signedInTab(profile = staff) {
  const api = {
    login: vi.fn(async () => crypto.randomUUID()),
    getMe: vi.fn(async () => profile),
    getEvent: vi.fn(async () => event),
    submitOfflineBatch: vi.fn(async (_, request) => ({
      items: request.items.map(item => ({ client_submission_id: item.client_submission_id, outcome: "accepted" })),
    })),
  };
  const reload = () => createRuntime({ api, storage: sessionStorage, offlineAccessStorage: localStorage });
  const original = reload();
  await original.signIn({});
  return { original, api, reload };
}

it("keeps the online identity blocked on warm offline reload and shows the saved draft only after consent", async () => {
  const { original, api, reload } = await signedInTab();
  await original.offline.saveEvent(staff, event, { verifiedOnline: true });
  const draft = await original.offline.saveDraft(staff, {
    event_public_id: event.public_id,
    application: { first_name: "Synthetic", last_name: "Example", gender: "female", age_group_code: "18_29", phone: "TEST" },
    ...consent,
  });
  await original.offline.queue(staff, draft.client_submission_id);
  await original.offline.close();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  const user = userEvent.setup();
  const view = render(<App runtime={warm} />);
  try {
    await screen.findByRole("heading", { name: "Unlock synthetic local workspace" });
    expect(warm.getSnapshot()).toMatchObject({
      identityBlocked: true, hasToken: true, user: null, offlineActor: null, localDraftRecovery: { id: staff.id },
    });
    await expect(warm.manualSync.sync(staff, event.public_id)).rejects.toMatchObject({ status: 401 });
    expect(screen.queryByText(/Reference ending/i)).toBeNull();
    expect(() => warm.unlockSyntheticWorkspace()).toThrow();
    const unlock = screen.getByRole("button", { name: "Unlock local synthetic drafts" });
    expect(unlock).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /unlocks unencrypted synthetic local data only/i }));
    await user.click(unlock);
    await screen.findByText(new RegExp(draft.client_submission_id.slice(-8)));
    expect(screen.getByText("Cached local identity only")).toBeVisible();
    expect(warm.getSnapshot()).toMatchObject({ identityBlocked: true, user: null, offlineActor: { id: staff.id } });
    await expect(warm.withVerifiedAccount(vi.fn())).rejects.toMatchObject({ status: 401 });

    online.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("online")));
    expect(api.getMe).toHaveBeenCalledTimes(2);
    expect(api.submitOfflineBatch).not.toHaveBeenCalled();
    api.getMe.mockRejectedValueOnce(unavailable());
    await user.click(screen.getByRole("button", { name: "Download selected event" }));
    expect(api.getEvent).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Download selected event" }));
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(1));
    expect(api.getMe).toHaveBeenCalledTimes(4);
    api.getMe.mockRejectedValueOnce(unavailable());
    await user.click(screen.getByRole("button", { name: "Manually sync selected event" }));
    expect(api.submitOfflineBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Manually sync selected event" }));
    await screen.findByText("Application received — pending at submission");
    expect(api.getMe).toHaveBeenCalledTimes(6);
    expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
    expect(warm.getSnapshot()).toMatchObject({ user: null, identityBlocked: true });
  } finally {
    view.unmount();
    await warm.offline.close();
  }
});

it("offers local consent only after a gateway shell restart, with online identity blocked", async () => {
  const {api, reload} = await signedInTab();
  document.documentElement.dataset.shellUnavailable = "true";
  try {
    api.getMe.mockRejectedValueOnce(new ApiError("server", "Gateway", 502));
    const warm = reload();
    await warm.restore();
    expect(warm.getSnapshot()).toMatchObject({identityBlocked:true, user:null, offlineActor:null, localDraftRecovery:{id:staff.id}});
    expect(() => warm.unlockSyntheticWorkspace()).toThrow();
    warm.unlockSyntheticWorkspace(consent);
    await expect(warm.withVerifiedAccount(vi.fn())).rejects.toMatchObject({status:401});
    expect(api.submitOfflineBatch).not.toHaveBeenCalled();
  } finally {
    delete document.documentElement.dataset.shellUnavailable;
  }
});

it.each([[401, "unauthorized"], [403, "forbidden"]])("persists a restore denial (%s) across a later offline restart", async (status, kind) => {
  const { api, reload } = await signedInTab();
  api.getMe.mockRejectedValueOnce(new ApiError(kind, "Synthetic denial", status));
  const denied = reload();
  await denied.restore();
  expect(denied.getSnapshot()).toMatchObject({
    identityBlocked: true, offlineActor: null, offlineCandidate: null, localDraftRecovery: null,
  });
  expect(() => denied.unlockSyntheticWorkspace(consent)).toThrow();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  api.getMe.mockRejectedValueOnce(unavailable());
  const next = reload();
  await next.restore();
  expect(() => next.unlockSyntheticWorkspace(consent)).toThrow();
});

it.each(["expired", "locked", "non-staff", "server failure"])("refuses %s fallback with a retained tab token", async scenario => {
  const { api, reload } = await signedInTab();
  const record = JSON.parse(localStorage.getItem(OFFLINE_ACCESS_KEY));
  if (scenario === "expired") record.expires_at = Date.now() - 1;
  if (scenario === "locked") record.locked = true;
  if (scenario === "non-staff") record.actor.role = "user";
  localStorage.setItem(OFFLINE_ACCESS_KEY, JSON.stringify(record));
  api.getMe.mockRejectedValueOnce(scenario === "server failure" ? new ApiError("server", "Synthetic failure", 503) : unavailable());
  const warm = reload();
  await warm.restore();
  expect(warm.getSnapshot()).toMatchObject({ identityBlocked: true, user: null, offlineActor: null });
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
});

it.each(["online Guest", "online Participant", "offline Participant", "different staff"])("keeps a shared stale staff candidate out of the %s route and menu", async scenario => {
  const { api, reload } = await signedInTab(scenario === "different staff" ? { ...staff, id: participant.id } : participant);
  if (scenario === "online Guest") sessionStorage.clear();
  createSyntheticAccess({ storage: localStorage }).remember(staff); // Another tab verified staff here.
  if (scenario === "offline Participant" || scenario === "different staff") {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    api.getMe.mockRejectedValueOnce(unavailable());
  }
  const warm = reload();
  render(<App runtime={warm} />);
  await waitFor(() => expect(warm.getSnapshot().checking).toBe(false));
  expect(screen.getByText("Staff access required for this workspace.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Offline drafts" })).toBeNull();
  expect(warm.getSnapshot().offlineActor).toBeNull();
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
});

it("a logged-out tab stays locked when another tab later verifies staff", async () => {
  const { original, reload } = await signedInTab();
  original.logout();
  createSyntheticAccess({ storage: localStorage }).remember(staff);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const sameTab = reload();
  await sameTab.restore();
  expect(sameTab.getSnapshot().localDraftRecovery).toBeNull();
  expect(() => sameTab.unlockSyntheticWorkspace(consent)).toThrow();
});

it("requires one successful online restore to bind a legacy warm tab to its saved staff candidate", async () => {
  const { api, reload } = await signedInTab();
  sessionStorage.removeItem("rose.offline.synthetic-tab-staff.v1");
  api.getMe.mockRejectedValueOnce(unavailable());
  const unbound = reload();
  await unbound.restore();
  expect(() => unbound.unlockSyntheticWorkspace(consent)).toThrow();
  await reload().restore();
  api.getMe.mockRejectedValueOnce(unavailable());
  const bound = reload();
  await bound.restore();
  expect(bound.unlockSyntheticWorkspace(consent)).toMatchObject({ id: staff.id, role: staff.role });
});

it.each(["denied", "downgraded"])("an online account check that is %s revokes the local fallback for the next reload", async reason => {
  const { api, original, reload } = await signedInTab();
  if (reason === "denied") api.getMe.mockRejectedValueOnce(new ApiError("forbidden", "Synthetic denial", 403));
  else api.getMe.mockResolvedValueOnce({ ...staff, role: "user" });
  const operation = vi.fn();
  await expect(original.withVerifiedAccount(operation, { roles: ["organizer"] })).rejects.toMatchObject({ status: 403 });
  expect(operation).not.toHaveBeenCalled();
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  await warm.restore();
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
});

it("rechecks expiry at consent and drops the expired offer", async () => {
  const { api, reload } = await signedInTab();
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  await warm.restore();
  const candidate = warm.getSnapshot().localDraftRecovery;
  vi.spyOn(Date, "now").mockReturnValue(candidate.expires_at);
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
  expect(warm.getSnapshot()).toMatchObject({ localDraftRecovery: null, offlineActor: null, identityBlocked: true });
});

it.each(["different account", "role downgrade", "change to leader"])("fresh verification locks recovery on %s before a batch can be sent", async change => {
  const { api, reload } = await signedInTab();
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  await warm.restore();
  warm.unlockSyntheticWorkspace(consent);
  api.getMe.mockResolvedValueOnce(change === "different account"
    ? { ...staff, id: participant.id }
    : { ...staff, role: change === "role downgrade" ? "user" : "leader" });
  await expect(warm.manualSync.sync(staff, event.public_id)).rejects.toMatchObject({ status: 403 });
  expect(api.submitOfflineBatch).not.toHaveBeenCalled();
  expect(warm.getSnapshot()).toMatchObject({ localDraftRecovery: null, offlineActor: null, identityBlocked: true });
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
});

it("keeps local consent out of online staff views and revokes it when another tab locks the candidate", async () => {
  const { api, reload } = await signedInTab();
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  await warm.restore();
  warm.unlockSyntheticWorkspace(consent);
  window.history.replaceState({}, "", "?view=operations");
  render(<App runtime={warm} />);
  expect(screen.queryByRole("heading", { name: "Manage registrations" })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Applications & check-in" })).toBeNull();
  createSyntheticAccess({ storage: localStorage }).lock();
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: OFFLINE_ACCESS_KEY })));
  expect(warm.getSnapshot()).toMatchObject({ localDraftRecovery: null, offlineActor: null, identityBlocked: true });
  expect(screen.queryByRole("link", { name: "Offline drafts" })).toBeNull();
});

it("discards a verified download if the account changes while event details are in flight", async () => {
  const { api, reload } = await signedInTab();
  api.getMe.mockRejectedValueOnce(unavailable());
  const warm = reload();
  await warm.restore();
  warm.unlockSyntheticWorkspace(consent);
  const response = Promise.withResolvers();
  api.getEvent.mockImplementationOnce(() => response.promise);
  const saved = vi.spyOn(warm.offline, "saveEvent");
  const view = render(<App runtime={warm} />);
  try {
    await userEvent.click(await screen.findByRole("button", { name: "Download selected event" }));
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(1));
    act(() => warm.logout());
    await act(async () => response.resolve(event));
    expect(saved).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    await warm.offline.close();
  }
});

it.each(["logout", "participant switch"])("a late network restore cannot unlock drafts during or after %s", async transition => {
  const { api, reload } = await signedInTab();
  const failure = Promise.withResolvers();
  api.getMe.mockImplementationOnce(() => failure.promise);
  const warm = reload();
  const restoring = warm.restore();
  expect(warm.getSnapshot().offlineActor).toBeNull();
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
  if (transition === "logout") warm.logout();
  else {
    api.getMe.mockResolvedValueOnce(participant);
    await warm.signIn({});
  }
  failure.reject(unavailable());
  await restoring;
  expect(warm.getSnapshot()).toMatchObject({ identityBlocked: false, offlineActor: null, offlineCandidate: null });
  expect(() => warm.unlockSyntheticWorkspace(consent)).toThrow();
});
