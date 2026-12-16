import { locale } from "../i18n/index.js";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import OfflineWorkspace from "./OfflineWorkspace.jsx";
import { createOfflineStore, LocalStoreError, recordingSources } from "./queue.js";
import { createManualSync } from "./sync.js";
import { ApiError } from "../../../live/api.mjs";
import { demoTransport } from "../demo-transport.js";

const actor = { id: "01K00000000000000000000001", role: "leader" };
const event = {
  id: 1,
  public_id: "ABCDEFGHIJKLMNOPQRSTU",
  title: "Synthetic recovery test",
  location: "Synthetic hall",
  status: "active",
};
const unknown =
  "The connection result is unknown. Reconcile saved references before another send.";
const unknownDisplay = "Connection result unknown. Check your saved references before sending again.";
async function setup({ failReadback = false, managed = false, restored = false } = {}) {
  const store = createOfflineStore({
    name: `workspace-recovery-${crypto.randomUUID()}`,
  });
  await store.saveEvent(actor, event, { verifiedOnline: true });
  for (let index = 0; index < 3; index++) {
    const draft = await store.saveDraft(actor, {
      event_public_id: event.public_id,
      application: {
        first_name: "Synthetic",
        last_name: "Example",
        gender: "female",
        age_group_code: "18_29",
        phone: "TEST",
        national_id: `SYNTHETIC-${index}`,
      },
      syntheticConfirmed: true,
    });
    await store.queue(actor, draft.client_submission_id);
  }
  let lost = false;
  let committed;
  const api = {
    getEvent: vi.fn(async () => managed ? { ...event, workflow: { contract_version: "rose.demo-journey.v1" } } : event),
    submitOfflineBatch: vi.fn(async (_, request) => {
      committed = structuredClone(request);
      lost = true;
      throw new ApiError("network", unknown);
    }),
    getOfflineBatch: vi.fn(async () => ({
      items: committed.items.map((item) => ({
        client_submission_id: item.client_submission_id,
        outcome: "accepted",
        code: "RECORDED",
        registration_status_at_recording: "pending",
      })),
    })),
  };
  const readDrafts = vi.fn(async () => {
    if (lost && failReadback)
      throw new LocalStoreError("offline_storage_unavailable");
    return store.drafts(actor);
  });
  const verifyIdentity = vi.fn(async () => ({
    actor,
    token: "synthetic-token",
  }));
  const runtime = {
    api,
    freshOfflineIdentity: verifyIdentity,
    withVerifiedAccount: vi.fn(() => { throw new Error("The online session has not restored yet."); }),
    offline: { ...store, drafts: readDrafts },
    manualSync: createManualSync({ store, api, verifyIdentity }),
    getSnapshot: () => ({ offlineActor: actor }),
  };
  const navigate = vi.fn();
  render(
    <OfflineWorkspace
      runtime={runtime}
      auth={{ offlineActor: actor, user: restored ? null : actor, hasToken: true }}
      initialEvent={event.public_id}
      navigate={navigate}
    />,
  );
  await waitFor(() =>
    expect(screen.getAllByText("Queued to send")).toHaveLength(3),
  );
  return { store, api, runtime, readDrafts, navigate, user: userEvent.setup(), verifyIdentity };
}
it("shows the sample-data warning and keeps drafts locked after an unlock error", async () => {
  const error = "Your account changed. Verify your login again.";
  const unlockSyntheticWorkspace = vi.fn(() => { throw new Error(error); });
  render(<OfflineWorkspace runtime={{ unlockSyntheticWorkspace }}
    auth={{ localDraftRecovery: true }} navigate={vi.fn()} />);
  const warning = screen.getByText(/Use fictional participant details and documents only|Use sample details and files only/i);
  expect(warning).toHaveTextContent(/unencrypted/i);
  const user = userEvent.setup();
  const unlock = screen.getByRole("button", { name: "Unlock saved drafts" });
  expect(unlock).toBeDisabled();
  await user.click(screen.getByRole("checkbox"));
  await user.click(unlock);
  expect(unlockSyntheticWorkspace).toHaveBeenCalledWith({ syntheticConfirmed: true });
  expect(screen.getByRole("alert")).toHaveTextContent(error);
  expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
});
it("shows the next sync step for queued drafts without sending them", async () => {
  const {store, api} = await setup();
  const next = screen.getByRole("navigation", {name:"Next step"});
  expect(within(next).getByText("Your queued drafts are ready for manual sync when connected.")).toBeVisible();
  expect(within(next).getByRole("link", {name:"Go to sync"})).toHaveAttribute("href", "#offline-queue");
  expect(api.submitOfflineBatch).not.toHaveBeenCalled();
  await store.close();
});
it("reports zero received and specific next steps when the entire batch is refused", async () => {
  const {store, api, user} = await setup();
  api.submitOfflineBatch.mockImplementation(async (_,request) => ({
    items:request.items.map(({client_submission_id},i)=>({
      client_submission_id,outcome:"rejected",code:["EVENT_CLOSED","EVENT_FULL","INVALID_APPLICATION"][i],
    })),
  }));
  await user.click(screen.getByRole("button",{name:"Manually sync selected event"}));
  await screen.findByText("0 of 3 applications received.");
  await screen.findByText(/^Registration has closed/);
  expect(screen.getByText(/^This event is full/)).toBeVisible();
  expect(screen.getByText(/^Check participant details/)).toBeVisible();
  expect(screen.queryByText(/pending at submission/i)).toBeNull();
  await store.close();
});

it("lets staff choose a public event beyond the first page", async () => {
  const {store, api, user} = await setup();
  const next = {...event, public_id:"ZYXWVUTSRQPONMLKJIHGF", id:25, title:"Event 25"};
  const first = Array.from({length:24}, (_, i) => ({
    ...event, id:i + 1, title:"Event " + (i + 1), public_id:"A".repeat(19) + String(i).padStart(2, "0"),
  }));
  api.getEvents = vi.fn(async ({page})=>({data:page===1?first:[next],total_pages:2}));
  await user.click(screen.getByRole("button",{name:"Load available events"}));
  const nextButton = await screen.findByRole("button",{name:"Next page"});
  await waitFor(()=>expect(nextButton).toBeEnabled());
  expect(screen.getByRole("option", {name:"Event 24"})).toBeInTheDocument();
  await user.click(nextButton);
  await screen.findByRole("option",{name:next.title});
  await waitFor(()=>expect(screen.getByLabelText("Online event catalogue")).toBeEnabled());
  await user.selectOptions(screen.getByLabelText("Online event catalogue"),next.public_id);
  expect(api.getEvents).toHaveBeenLastCalledWith({page:2,pageSize:24});
  expect(nextButton).toBeDisabled();
  expect(api.getEvent).not.toHaveBeenCalled();
  api.getEvent.mockResolvedValueOnce(next);
  await user.click(screen.getByRole("button", {name:"Download selected event"}));
  await waitFor(() => expect(screen.getByLabelText("Downloaded event")).toHaveValue(next.public_id));
  expect(api.getEvent).toHaveBeenCalledWith(next.public_id);
  await store.close();
});

describe("offline workspace after a durable unknown write", () => {
  it("rereads needs_review after the coordinator throws, exposes reconciliation and disables another sync", async () => {
    const { store, api, user, verifyIdentity } = await setup();
    try {
      await user.click(
        screen.getByRole("button", { name: "Manually sync selected event" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(unknownDisplay);
      expect(
        (await store.drafts(actor)).every(
          (row) => row.state === "needs_review",
        ),
      ).toBe(true);
      expect(
        await screen.findByRole("button", { name: "Check saved batch" }),
      ).toBeEnabled();
      expect(within(screen.getByRole("navigation", {name:"Next step"})).getByRole("link", {name:"Review recovery"})).toHaveAttribute("href", "#offline-queue");
      expect(
        screen.getByRole("button", { name: "Manually sync selected event" }),
      ).toBeDisabled();
      expect(screen.getAllByText("Needs review")).toHaveLength(3);
      expect(api.getEvent).toHaveBeenCalledWith(event.public_id);
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      expect(api.getOfflineBatch).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole("button", { name: "Check saved batch" }),
      );
      await waitFor(() =>
        expect(screen.getAllByText("Synced")).toHaveLength(3),
      );
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      expect(api.getOfflineBatch).toHaveBeenCalledTimes(1);
      // Leader event lookup, batch dispatch, then explicit receipt reconciliation.
      expect(verifyIdentity).toHaveBeenCalledTimes(3);
    } finally {
      await store.close();
    }
  });
  it("keeps the original unknown error when the local refresh also fails, without replaying the POST", async () => {
    const { store, api, readDrafts, user } = await setup({
      failReadback: true,
    });
    try {
      await user.click(
        screen.getByRole("button", { name: "Manually sync selected event" }),
      );
      await waitFor(() => expect(readDrafts).toHaveBeenCalledTimes(2));
      expect(screen.getByRole("alert")).toHaveTextContent(unknownDisplay);
      expect(screen.getByRole("alert")).not.toHaveTextContent(
        "Local storage is unavailable.",
      );
      expect(api.getEvent).toHaveBeenCalledWith(event.public_id);
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      expect(api.getOfflineBatch).not.toHaveBeenCalled();
      expect(
        (await store.drafts(actor)).every(
          (row) => row.state === "needs_review",
        ),
      ).toBe(true);
    } finally {
      await store.close();
    }
  });
});

describe("managed Leader manual sync after restoring a saved token", () => {
  it("uses the fresh offline identity for assignment read and the original manual batch", async () => {
    const read = vi.spyOn(demoTransport, "fetch").mockResolvedValue({
      ok: true, status: 200, json: async () => ({ data: { assigned: true } }),
    });
    const { store, api, runtime, user, verifyIdentity } = await setup({ managed: true, restored: true });
    try {
      await user.click(screen.getByRole("button", { name: "Manually sync selected event" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(unknownDisplay);
      const assignmentCalls = read.mock.calls.filter(([path]) => path !== "/api/v1/registration-options");
      expect(assignmentCalls).toHaveLength(1);
      expect(assignmentCalls[0][0]).toBe("/api/v2/operations/events/" + event.public_id);
      expect(assignmentCalls[0][1].headers.Authorization).toBe("Bearer synthetic-token");
      expect(runtime.withVerifiedAccount).not.toHaveBeenCalled();
      expect(verifyIdentity).toHaveBeenCalledTimes(2);
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      expect(api.getOfflineBatch).not.toHaveBeenCalled();
      expect((await store.drafts(actor)).every((row) => row.state === "needs_review")).toBe(true);
    } finally {
      read.mockRestore();
      await store.close();
    }
  });

  it("checks a managed download before saving and links the leader to assigned events", async () => {
    const { store, runtime, user, navigate, api } = await setup({ managed: true });
    const save = vi.spyOn(runtime.offline, "saveEvent");
    const read = vi.spyOn(demoTransport, "fetch").mockResolvedValue({
      ok: false, status: 403, json: async () => ({ detail: { message: "Not assigned" } }),
    });
    try {
      const download = screen.getByRole("button", { name: "Download selected event" });
      await user.click(download);
      const alert = await screen.findByRole("alert");
      expect(download.closest("section")).toContainElement(alert);
      expect(alert).toHaveTextContent("Your leader account isn’t assigned");
      expect(read).toHaveBeenCalledWith("/api/v2/operations/events/" + event.public_id,
        expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer synthetic-token" }) }));
      expect(save).not.toHaveBeenCalled();
      expect(api.submitOfflineBatch).not.toHaveBeenCalled();
      expect(await store.drafts(actor)).toHaveLength(3);
      await user.click(within(alert).getByRole("button", { name: "Assigned events" }));
      expect(navigate).toHaveBeenCalledWith("leader");
    } finally {
      read.mockRestore();
      await store.close();
    }
  });

  it("rechecks assignment on retry and sends the same three drafts once", async () => {
    const { store, api, user } = await setup({ managed: true });
    const before = (await store.drafts(actor)).map(row => row.client_submission_id).sort();
    const read = vi.spyOn(demoTransport, "fetch")
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ detail: { message: "Not assigned" } }) })
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { assigned: true } }) });
    api.submitOfflineBatch.mockImplementation(async (_, request) => ({
      items: request.items.map(({ client_submission_id }) => ({
        client_submission_id, outcome: "accepted", code: "RECORDED",
        registration_status_at_recording: "pending",
      })),
    }));
    try {
      const sync = screen.getByRole("button", { name: "Manually sync selected event" });
      const queue = within(sync.closest("section"));
      await user.click(sync);
      expect(await queue.findByRole("alert")).toHaveTextContent("Your leader account isn’t assigned");
      expect(api.submitOfflineBatch).not.toHaveBeenCalled();
      await waitFor(() => expect(sync).toBeEnabled());
      await user.click(sync);
      expect(await queue.findByText("3 of 3 applications received.")).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      expect(api.submitOfflineBatch.mock.calls[0][1].items.map(row => row.client_submission_id).sort()).toEqual(before);
    } finally {
      read.mockRestore();
      await store.close();
    }
  });

  it("refuses an unassigned managed event before any batch POST", async () => {
    const read = vi.spyOn(demoTransport, "fetch").mockResolvedValue({
      ok: false, status: 403, json: async () => ({ detail: { message: "Not assigned" } }),
    });
    const { store, api, user, verifyIdentity } = await setup({ managed: true, restored: true });
    try {
      await user.click(screen.getByRole("button", { name: "Manually sync selected event" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Your leader account isn’t assigned");
      const assignmentCalls = read.mock.calls.filter(([path]) => path !== "/api/v1/registration-options");
      expect(assignmentCalls).toHaveLength(1);
      expect(verifyIdentity).toHaveBeenCalledTimes(1);
      expect(api.submitOfflineBatch).not.toHaveBeenCalled();
      expect(api.getOfflineBatch).not.toHaveBeenCalled();
      expect((await store.drafts(actor)).every((row) => row.state === "pending_sync")).toBe(true);
    } finally {
      read.mockRestore();
      await store.close();
    }
  });

  it("rejects a changed Leader role without reading the assignment or sending a batch", async () => {
    const read = vi.spyOn(demoTransport, "fetch");
    const { store, api, user, verifyIdentity } = await setup({ managed: true, restored: true });
    verifyIdentity.mockResolvedValue({ actor: { ...actor, role: "organizer" }, token: "synthetic-token" });
    try {
      await user.click(screen.getByRole("button", { name: "Manually sync selected event" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("The selected account or permissions changed");
      expect(read.mock.calls.filter(([path]) => path !== "/api/v1/registration-options")).toHaveLength(0);
      expect(api.getEvent).not.toHaveBeenCalled();
      expect(api.submitOfflineBatch).not.toHaveBeenCalled();
      expect((await store.drafts(actor)).every((row) => row.state === "pending_sync")).toBe(true);
    } finally {
      read.mockRestore();
      await store.close();
    }
  });
});

it('loads named online event choices only on request and downloads the selected event explicitly',async()=>{const store=createOfflineStore({name:'named-choice-'+crypto.randomUUID()});const api={getEvents:vi.fn(async()=>({data:[event]})),getEvent:vi.fn(async()=>event)};const runtime={offline:store,api,freshOfflineIdentity:vi.fn(async()=>({actor,token:'synthetic'})),getSnapshot:()=>({offlineActor:actor})};render(<OfflineWorkspace runtime={runtime} auth={{offlineActor:actor,user:actor,hasToken:true}} navigate={()=>{}}/>);expect(api.getEvents).not.toHaveBeenCalled();const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Load available events'}));await screen.findByRole('option',{name:event.title});await waitFor(()=>expect(screen.getByLabelText('Online event catalogue')).toBeEnabled());await user.selectOptions(screen.getByLabelText('Online event catalogue'),event.public_id);expect(api.getEvent).not.toHaveBeenCalled();await user.click(screen.getByRole('button',{name:'Download selected event'}));await waitFor(async()=>expect(await store.events(actor)).toHaveLength(1));expect(api.getEvent).toHaveBeenCalledWith(event.public_id);await store.close();});

it("uses downloaded options after offline restart and edits only the original unsent draft", async () => {
  const name = crypto.randomUUID();
  let store = createOfflineStore({ name });
  const api = { getEvent: vi.fn(async () => event) };
  const auth = { offlineActor: actor, user: actor };
  const page = () => render(<OfflineWorkspace runtime={{
    offline: store, api, getSnapshot: () => auth,
    freshOfflineIdentity: vi.fn(async () => ({ actor, token: "synthetic" })),
  }} auth={auth} initialEvent={event.public_id} navigate={vi.fn()} />);

  const online = page();
  await userEvent.click(screen.getByRole("button", { name: "Download selected event" }));
  await screen.findByText("Event details and registration options are ready on this device.");
  const [download] = await store.events(actor);
  expect(download.registration_options).toMatchObject({
    version: 1, fetched_at: expect.any(Number), age_groups: [{ code: "18_29", name: "Synthetic 18–29" }],
  });
  online.unmount();
  await store.close();
  store = createOfflineStore({ name });
  const lookup = vi.spyOn(demoTransport, "fetch").mockRejectedValue(new Error("Offline"));
  lookup.mockClear();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const view = page();
  try {
    await screen.findByRole("option", { name: "18–29 years" });
    for (const [label, value] of [
      ["First name", "Synthetic"], ["Last name", "Example"], ["Phone", "0000000000"],
      ["National ID", "SYNTHETIC-EXAMPLE"], ["Gender", "female"], ["Age group", "18_29"],
    ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    await userEvent.selectOptions(screen.getByLabelText(/^Keep draft for/), "1");
    const attachment = new File(["abc"], "draft-only.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText(/Attach sample files to this draft/), attachment);
    const row = screen.getByRole("group", {name: attachment.name});
    expect(row).toHaveTextContent("Selected on this device");
    expect(row).toHaveTextContent("PDF · 3 B");
    expect(row.closest("fieldset")).toHaveAttribute("data-update-dirty", "true");
    const consent = () => screen.getByRole("checkbox", { name: /I used sample details only/i });
    await userEvent.click(consent());
    await userEvent.click(screen.getByRole("button", { name: "Save draft on this device" }));
    const edit = await screen.findByRole("button", { name: "Edit local draft" });
    const [saved] = await store.drafts(actor);
    expect(saved.application.age_group_code).toBe("18_29");
    const card = within(edit.closest("article"));
    expect(saved.expires_at - saved.created_at).toBe(86400000);
    expect(saved.synthetic_only).toBe(true);
    const localFile = card.getByRole("group", {name: attachment.name});
    expect(localFile).toHaveTextContent("Saved on this device");
    expect(localFile).not.toHaveTextContent("Ready");
    expect(saved.documents).toMatchObject([{name:attachment.name, size:3, state:"local"}]);
    expect(card.getByText("Synthetic Example", { exact: true })).toBeVisible();
    const savedNotice = () => within(screen.getByRole("button", { name: "Add another draft" }).closest("[role=status]"));
    expect(savedNotice().getByText("Synthetic Example", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add another draft" }).closest("[role=status]"))
      .toHaveTextContent("Saved on this device");
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Unsaved other person" } });
    expect(savedNotice().getByText("Synthetic Example", { exact: true })).toBeVisible();
    expect(savedNotice().queryByText("Unsaved other person", { exact: true })).toBeNull();
    const discard = vi.spyOn(window, "confirm").mockReturnValue(false);
    await userEvent.selectOptions(screen.getByLabelText("Downloaded event"), "");
    expect(screen.getByLabelText("Downloaded event")).toHaveValue(event.public_id);
    expect(screen.getByLabelText("First name")).toHaveValue("Unsaved other person");
    discard.mockReturnValue(true);
    await userEvent.click(edit);
    discard.mockRestore();
    expect(screen.getByRole("button", { name: "Queue for manual sync" })).toBeDisabled();
    expect(screen.queryByLabelText(/^Keep draft for/)).toBeNull();
    expect(screen.getByText("Retention date " + new Date(saved.expires_at).toLocaleString(locale()))).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Queue for manual sync" }));
    expect((await store.drafts(actor))[0].state).toBe("draft");
    expect(screen.getByLabelText("First name")).toHaveValue("Synthetic");
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Synthetic edited" } });
    await userEvent.click(consent());
    await userEvent.click(screen.getByRole("button", { name: "Save local changes" }));
    await waitFor(async () => expect((await store.drafts(actor))[0]).toMatchObject({
      client_submission_id: saved.client_submission_id, expires_at: saved.expires_at,
      application: { first_name: "Synthetic edited", age_group_code: "18_29" },
    }));
    await waitFor(() => expect(savedNotice().getByText("Synthetic edited Example", { exact: true })).toBeVisible());
    expect(card.getByRole("heading")).toHaveTextContent("Synthetic edited Example");
    expect(card.getByText("Synthetic edited Example", { exact: true })).toBeVisible();
    expect(card.queryByText("Synthetic Example", { exact: true })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Delete local draft" }));
    expect(await store.drafts(actor)).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Confirm delete this draft" }));
    await waitFor(async () => expect(await store.drafts(actor)).toHaveLength(0));
    expect(lookup).not.toHaveBeenCalled();
    expect(api.getEvent).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    await store.close();
  }
});

it("shows same-name synthetic participants on distinct draft cards without exposing another account", async () => {
  const store = createOfflineStore({ name: "named-drafts-" + crypto.randomUUID() });
  const auth = { offlineActor: actor, user: actor };
  const otherActor = { ...actor, id: "01K00000000000000000000002" };
  const application = {
    first_name: "Synthetic", last_name: "Example", gender: "female",
    age_group_code: "18_29", phone: "TEST", national_id: "SYNTHETIC-NAME",
  };
  await store.saveEvent(actor, event, { verifiedOnline: true });
  const saved = [];
  for (let index = 0; index < 2; index++) saved.push(await store.saveDraft(actor, {
    event_public_id: event.public_id,
    application: { ...application, national_id: application.national_id + index },
    syntheticConfirmed: true,
  }));
  await store.saveEvent(otherActor, event, { verifiedOnline: true });
  const other = await store.saveDraft(otherActor, {
    event_public_id: event.public_id,
    application: { ...application, first_name: "Other account", national_id: "SYNTHETIC-OTHER" },
    syntheticConfirmed: true,
  });
  const view = render(<OfflineWorkspace runtime={{
    offline: store, api: {}, getSnapshot: () => auth,
  }} auth={auth} initialEvent={event.public_id} navigate={vi.fn()} />);
  try {
    expect(saved[0].client_submission_id).not.toBe(saved[1].client_submission_id);
    for (const draft of saved) {
      const ref = await screen.findByText("Draft " + draft.client_submission_id.slice(-8));
      const card = within(ref.closest("article"));
      expect(card.getByRole("heading", {name:"Synthetic Example"})).toBeVisible();
      expect(ref).not.toBeVisible();
      await userEvent.click(card.getByText("View details"));
      expect(ref).toBeVisible();
    }
    expect(screen.getAllByText("Synthetic Example", { exact: true })).toHaveLength(2);
    expect(screen.queryByText("Other account Example", { exact: true })).toBeNull();
    expect(screen.queryByText("Draft " + other.client_submission_id.slice(-8))).toBeNull();
    expect((await store.drafts(actor)).map(draft => draft.client_submission_id).sort())
      .toEqual(saved.map(draft => draft.client_submission_id).sort());
  } finally {
    view.unmount();
    await store.close();
  }
});

it.each([
  ["without the synthetic marker", { synthetic_only: false }],
  ["from another account", { actor_id: "01K00000000000000000000002" }],
  ["from a different role", { actor_role: "organizer" }],
])("withholds a draft participant name %s", async (_, untrustedFields) => {
  const store = createOfflineStore({ name: "untrusted-name-" + crypto.randomUUID() });
  const auth = { offlineActor: actor, user: actor };
  await store.saveEvent(actor, event, { verifiedOnline: true });
  const saved = await store.saveDraft(actor, {
    event_public_id: event.public_id,
    application: {
      first_name: "Synthetic", last_name: "Withheld", gender: "female",
      age_group_code: "18_29", phone: "TEST", national_id: "SYNTHETIC-WITHHELD",
    },
    syntheticConfirmed: true,
  });
  const view = render(<OfflineWorkspace runtime={{
    offline: { ...store, drafts: async owner => (await store.drafts(owner))
      .map(draft => ({ ...draft, ...untrustedFields })) },
    api: {}, getSnapshot: () => auth,
  }} auth={auth} initialEvent={event.public_id} navigate={vi.fn()} />);
  try {
    await screen.findByText("Draft " + saved.client_submission_id.slice(-8));
    expect(screen.queryByText("Synthetic Withheld", { exact: true })).toBeNull();
  } finally {
    view.unmount();
    await store.close();
  }
});

it("retains the recorded review state and timestamp after a newer booking read", async () => {
  const {store, api, user} = await setup();
  const recordedAt = "2026-10-12T10:00:00Z";
  api.submitOfflineBatch.mockImplementation(async (_, request) => ({
    items: request.items.map(({client_submission_id}, index) => ({
      client_submission_id, outcome:"accepted", code:"RECORDED", recorded_at:recordedAt,
      registration_id:"01K0000000000000000000000" + index, registration_status_at_recording:"pending",
    })),
  }));
  api.getRegistration = vi.fn(async id => ({id, event_id:event.id, status:"approved"}));
  try {
    await user.click(screen.getByRole("button",{name:"Manually sync selected event"}));
    const [check] = await screen.findAllByRole("button", {name:"Check current application"});
    const card = within(check.closest("article"));
    await user.click(card.getByText("View details"));
    expect(card.getByText("Synced")).toBeVisible();
    expect(card.getByText("At submission · Pending review")).toBeVisible();
    expect(card.getByText(new Date(recordedAt).toLocaleString(locale()))).toHaveAttribute("datetime",recordedAt);
    await user.click(check);
    expect(await card.findByText(/Checked at .* · Confirmed/)).toBeVisible();
    expect(card.getByText("At submission · Pending review")).toBeVisible();
    expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
  } finally {
    await store.close();
  }
});

it("keeps a fresh group local and separate, then sends the same three IDs and one document once", async () => {
  const store = createOfflineStore({ name: "sample-" + crypto.randomUUID() });
  const standard = createOfflineStore({ name: "normal-" + crypto.randomUUID() });
  const verifyIdentity = async () => ({ actor, token: "synthetic-token" });
  const api = {
    getEvent: vi.fn(async () => event),
    offlineDocument: vi.fn(async () => ({ id: "01K00000000000000000000004" })),
    submitOfflineBatch: vi.fn(async (_, request) => ({
      items: request.items.map(({ client_submission_id }) => ({
        client_submission_id, outcome: "accepted", code: "RECORDED", registration_status_at_recording: "pending",
      })),
    })),
  };
  const runtime = {
    api, offline: standard, freshOfflineIdentity: verifyIdentity, getSnapshot: () => ({ offlineActor: actor }),
    sampleWorkspace: { offline: store, manualSync: createManualSync({ store, api, verifyIdentity }) },
  };
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, fillText() {} });
  const blob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(done =>
    done(new Blob(["synthetic PNG"], { type: "image/png" })));
  const show = () => render(<OfflineWorkspace runtime={runtime} auth={{ offlineActor: actor, user: actor }}
    initialEvent={event.public_id} fresh navigate={vi.fn()} />);
  let view;
  try {
    await standard.saveEvent(actor, event, { verifiedOnline: true });
    const original = await standard.saveDraft(actor, {
      event_public_id: event.public_id, application: { national_id: "OLD" }, syntheticConfirmed: true,
    });
    await standard.queue(actor, original.client_submission_id);
    view = show();
    const prepare = screen.getByRole("button", { name: "Prepare 3 drafts" });
    await waitFor(() => expect(prepare).toBeEnabled());
    fireEvent.click(prepare);
    fireEvent.click(prepare);
    expect(await screen.findAllByText("Queued to send")).toHaveLength(3);
    const drafts = await store.drafts(actor);
    const ids = drafts.map(row => row.application.national_id);
    expect(new Set(ids).size).toBe(3);
    expect(drafts.flatMap(row => row.documents)).toHaveLength(1);
    expect(api.offlineDocument).not.toHaveBeenCalled();
    expect(api.submitOfflineBatch).not.toHaveBeenCalled();
    view.unmount();
    view = show();
    expect(await screen.findAllByText("Queued to send")).toHaveLength(3);
    expect(screen.queryByText("Prepare 3 drafts")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manually sync selected event" }));
    expect(await screen.findAllByText("Synced")).toHaveLength(3);
    expect(api.offlineDocument).toHaveBeenCalledTimes(1);
    expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
    const items = api.submitOfflineBatch.mock.calls[0][1].items;
    expect(items.map(row => row.application.national_id).sort()).toEqual(ids.sort());
    expect(items.flatMap(row => row.application.file_ids || [])).toEqual(["01K00000000000000000000004"]);
    expect((await standard.drafts(actor)).map(row => row.state)).toEqual(["pending_sync"]);
    fireEvent.click(screen.getByRole("button", { name: "Prepare 3 drafts" }));
    expect(await screen.findAllByText("Queued to send")).toHaveLength(3);
    expect(new Set((await store.drafts(actor)).map(row => row.application.national_id)).size).toBe(6);
    expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
  } finally {
    view?.unmount();
    context.mockRestore();
    blob.mockRestore();
    await store.close();
    await standard.close();
  }
});

describe("reopening the refused recording in the ordinary offline queue", () => {
  const user = { ...actor, username: "leader1" };
  const target = { ...event, public_id: "nu26_5f4182417579f5e0", title: "Assigned event" };
  async function refusedGroup() {
    const store = createOfflineStore({ name: "recover-" + crypto.randomUUID() });
    await store.saveEvent(actor, event, { verifiedOnline: true });
    await store.saveEvent(actor, target, { verifiedOnline: true });
    const saved = [];
    for (const i of [1, 2, 3]) {
      const row = await store.saveDraft(actor, {
        event_public_id: target.public_id, syntheticConfirmed: true,
        application: { first_name: "Person" + i, last_name: "Test", gender: "female",
          phone: "TEST-" + i, national_id: "REUSED-" + i, age_group_code: "30_44" },
        documents: i === 3 ? [{ operation_id: crypto.randomUUID(),
          file: new File(["local bytes"], "example.png", { type: "image/png" }) }] : [],
      });
      saved.push(await store.queue(actor, row.client_submission_id));
    }
    const upload = saved[2];
    await store.updateDocument(actor, upload.client_submission_id, upload.documents[0].operation_id,
      "uploaded", { id: "01K00000000000000000000007" });
    const batch = await store.prepareBatch(actor, target.public_id);
    const receipt = { batch_id: batch.batch_id, event_public_id: target.public_id, actor_id: actor.id,
      items: batch.request.items.map(({ client_submission_id }) => ({
        client_submission_id, outcome: "rejected", code: "IDENTITY_CONFLICT",
        recorded_at: "2026-12-16T14:26:59.286762Z", conflict_fields: ["phone", "first_name"],
      })) };
    await store.applyReceipts(actor, batch.batch_id, receipt.items);
    return { store, batch, receipt, saved };
  }
  it("retains the local drafts on cleanup, retries only those three with their file and shows one result each", async () => {
    const { store, batch, receipt, saved } = await refusedGroup();
    await store.deleteActor(actor, { confirmed: true });
    await store.saveEvent(actor, event, { verifiedOnline: true });
    const other = await store.saveDraft(actor, { event_public_id: target.public_id,
      syntheticConfirmed: true, application: { first_name: "Unrelated" } });
    await store.queue(actor, other.client_submission_id);
    const api = {
      getEvent: vi.fn(async () => target),
      getOfflineBatch: vi.fn(async () => receipt),
      offlineDocument: vi.fn(async () => ({ id: "01K00000000000000000000008" })),
      submitOfflineBatch: vi.fn(async (_, request) => ({
        items: request.items.map(({ client_submission_id }) =>
          ({ client_submission_id, outcome: "accepted", code: "RECORDED", registration_status_at_recording: "pending" })),
      })),
    };
    const verifyIdentity = async () => ({ actor, token: "synthetic-token" });
    const runtime = { offline: store, sampleWorkspace: {}, getSnapshot: () => ({ offlineActor: actor }),
      api, freshOfflineIdentity: verifyIdentity, manualSync: createManualSync({ store, api, verifyIdentity }) };
    const show = () => render(<OfflineWorkspace auth={{ offlineActor: actor, user }} runtime={runtime} navigate={vi.fn()} />);
    let view = show();
    try {
      await screen.findByText(/Retry 3 saved applications/);
      expect(api.getOfflineBatch).not.toHaveBeenCalled();
      expect(api.submitOfflineBatch).not.toHaveBeenCalled();
      const send = screen.getByRole("button", { name: "Manually sync selected event" });
      expect(send).toBeEnabled();
      fireEvent.click(send);
      fireEvent.click(send);
      expect(await screen.findAllByText("Synced")).toHaveLength(3);
      expect(api.getOfflineBatch).toHaveBeenCalledWith(target.public_id, batch.request, "synthetic-token", actor);
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
      const request = api.submitOfflineBatch.mock.calls[0][1];
      expect(request.batch_id).not.toBe(batch.batch_id);
      expect(request.items).toHaveLength(3);
      for (const row of saved) {
        const item = request.items.find(item => item.application.first_name === row.application.first_name);
        expect(item.application).toMatchObject({ ...row.application, national_id: "DEMO-" + row.client_submission_id });
        expect(item.client_submission_id).not.toBe(row.client_submission_id);
      }
      expect(request.items.flatMap(row => row.application.file_ids ?? [])).toEqual(["01K00000000000000000000008"]);
      expect(api.offlineDocument).toHaveBeenCalledTimes(1);
      const uploaded = api.offlineDocument.mock.calls[0][1];
      expect(uploaded.document.operation_id).not.toBe(saved[2].documents[0].operation_id);
      expect(new TextDecoder().decode(uploaded.bytes)).toBe("local bytes");
      expect((await store.batch(actor, batch.batch_id)).request).toEqual(batch.request);
      expect((await store.drafts(actor)).find(row => row.key === other.key).state).toBe("pending_sync");
      view.unmount();
      view = show();
      await waitFor(() => expect(screen.getByLabelText("Downloaded event")).toBeEnabled());
      expect(screen.queryByText(/Retry 3 saved applications/)).toBeNull();
      expect(api.submitOfflineBatch).toHaveBeenCalledTimes(1);
    } finally { view.unmount(); await store.close(); }
  });
  it("refuses mismatched receipts, other accounts, other events, and already received applications", async () => {
    const { store, batch, receipt } = await refusedGroup();
    try {
      const rows = await store.drafts(actor);
      expect(recordingSources(rows, actor, { ...user, username: "other" })).toHaveLength(0);
      expect(recordingSources(rows.map(row => ({ ...row, event_public_id: event.public_id })), actor, user)).toHaveLength(0);
      expect(recordingSources(rows.map(row => ({ ...row, receipt: { ...row.receipt,
        recorded_at: "2026-12-16T14:30:00Z" } })), actor, user)).toHaveLength(0);
      for (const outcome of ["accepted", "duplicate"]) {
        const changed = structuredClone(receipt);
        changed.items[2].outcome = outcome;
        await expect(store.prepareRecordingRetry(actor, user, batch.batch_id, changed)).rejects.toBeTruthy();
        expect(await store.drafts(actor)).toEqual(rows);
      }
      const results = await Promise.allSettled([1, 2].map(() =>
        store.prepareRecordingRetry(actor, user, batch.batch_id, receipt)));
      expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
      expect((await store.drafts(actor)).filter(row => row.retry_of)).toHaveLength(3);
    } finally { await store.close(); }
  });
});
