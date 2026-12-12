import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import ShellUpdate from "./ShellUpdate.jsx";
import { registerPublicShell, watchPublicShell } from "./register.js";
import "../i18n/index.js";
import { demoTransport } from "../demo-transport.js";

vi.mock("./register.js", async () => ({
  ...await vi.importActual("./register.js"),
  registerPublicShell: vi.fn(),
  watchPublicShell: vi.fn(),
}));

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("MessageChannel", class {
    constructor() {
      const incoming = { onmessage: null, close: vi.fn() };
      this.port1 = incoming;
      this.port2 = { close: vi.fn(), postMessage: data => incoming.onmessage?.({ data }) };
    }
  });
});

async function setup({edited = true, revision = "0011223344556677"} = {}) {
  registerPublicShell.mockResolvedValue({ available: true, registration: {update: vi.fn().mockResolvedValue()} });
  let notify;
  watchPublicShell.mockImplementation((_, __, callback) => { notify = callback; return vi.fn(); });
  const reloadShell = vi.fn();
  const {unmount} = render(<><ShellUpdate reloadShell={reloadShell}/><label>Contact<input/></label></>);
  if (edited) fireEvent.input(screen.getByLabelText("Contact"), {target: {value: "Synthetic entry"}});
  await act(async () => {});
  const worker = {postMessage: vi.fn()};
  act(() => notify({state: "waiting", worker, revision}));
  return {notify, worker, reloadShell, unmount};
}

async function reply(worker, status, reason, { index = 0, requestId } = {}) {
  const [request, ports] = worker.postMessage.mock.calls[index];
  await act(async () => ports[0].postMessage({
    type: "PUBLIC_SHELL_ACTIVATION_RESULT", request_id: requestId || request.request_id, status, reason,
  }));
}

it("keeps the worker waiting and preserves the current page when reload is declined", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker, reloadShell} = await setup();
  fireEvent.click(screen.getByRole("button", {name: "Later"}));
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(screen.getByRole("button", {name:"App update available"})).toHaveFocus();
  fireEvent.click(screen.getByRole("button", {name: "App update available"}));
  expect(screen.getByRole("button", {name:"Apply update"})).toHaveFocus();
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
});

it("activates only after reload consent and reloads once when the controller changes", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const {notify, worker, reloadShell} = await setup();
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith(
    {type: "ACTIVATE_PUBLIC_SHELL", request_id: expect.any(String)}, [expect.any(Object)]);
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByRole("button", {name: "Later"})).toBeDisabled();
  await reply(worker, "activating");
  expect(reloadShell).not.toHaveBeenCalled();
  act(() => notify({state: "active"}));
  expect(reloadShell).toHaveBeenCalledTimes(1);
  act(() => notify({state: "active"}));
  expect(reloadShell).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledTimes(1);
});

it("does not reload without consent when another tab changes the controller", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  const {notify, reloadShell} = await setup();
  act(() => notify({state: "active"}));
  expect(reloadShell).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name: "Reload app"}));
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
});

it("preserves unsaved work after an explicit other-tab refusal and requires a new user attempt", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const {notify, worker, reloadShell} = await setup();
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  await reply(worker, "blocked", "other_windows");
  expect(screen.getByText("Save your work and close the other app tabs, then try the update again.")).toBeVisible();
  expect(screen.getByRole("button", {name: "Apply update"})).toBeEnabled();
  expect(screen.getByRole("button", {name: "Later"})).toBeEnabled();
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
  expect(reloadShell).not.toHaveBeenCalled();
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.postMessage.mock.calls[1][0].request_id).not.toBe(worker.postMessage.mock.calls[0][0].request_id);
  await reply(worker, "blocked", "other_windows", {index: 0});
  expect(screen.getByRole("button", {name: "Later"})).toBeDisabled();
  await reply(worker, "activating", undefined, {index: 1});
  act(() => notify({state: "active"}));
  expect(reloadShell).toHaveBeenCalledTimes(1);
});

it("ignores an unrelated reply and a refused attempt never authorizes an external reload", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const {notify, worker, reloadShell} = await setup();
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  await reply(worker, "blocked", "other_windows", {requestId: "unrelated-request"});
  expect(screen.getByRole("button", {name: "Later"})).toBeDisabled();
  expect(screen.queryByText("Save your work and close the other app tabs, then try the update again.")).toBeNull();
  await reply(worker, "blocked", "other_windows");
  act(() => notify({state: "active"}));
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
});

it("keeps the page usable when the worker cannot check its windows", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const {worker, reloadShell} = await setup();
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  await reply(worker, "blocked", "check_failed");
  expect(screen.getByText("The other app tabs could not be checked. The update is still waiting. Try again.")).toBeVisible();
  expect(screen.getByRole("button", {name: "Apply update"})).toBeEnabled();
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
});

it("does not send an update request if a correlated reply channel is unavailable", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const {worker, reloadShell} = await setup();
  vi.stubGlobal("MessageChannel", undefined);
  fireEvent.click(screen.getByRole("button", {name: "Apply update"}));
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByText("Couldn’t send the update request. Save your work, then reload this tab when ready.")).toBeVisible();
  expect(screen.getByRole("button", {name: "Apply update"})).toBeEnabled();
});

const apply = () => fireEvent.click(screen.getByRole("button", {name: "Apply update"}));

it("keeps revisions collapsed and applies on a clean page without a discard prompt", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker, notify, reloadShell} = await setup({edited:false});
  expect(screen.getByText("Update available")).toBeVisible();
  expect(screen.getByText("0011223344556677")).not.toBeVisible();
  fireEvent.click(screen.getByLabelText("Update details"));
  expect(screen.getByText("0011223344556677")).toBeVisible();
  expect(screen.getByText("Current build")).toBeVisible();
  expect(screen.getByText("Asset revision")).toBeVisible();
  apply();
  act(() => notify({state:"active", worker}));
  expect(reloadShell).not.toHaveBeenCalled();
  await reply(worker, "activating");
  expect(reloadShell).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
});

it("remembers Later only for this revision in this session, never form contents", async () => {
  const first = await setup();
  fireEvent.click(screen.getByRole("button", {name:"Later"}));
  expect(sessionStorage.length).toBe(1);
  expect(sessionStorage.getItem(sessionStorage.key(0))).toBe("0011223344556677");
  first.unmount();
  const next = await setup({edited:false});
  expect(screen.getByRole("button", {name:"App update available"})).toBeVisible();
  expect(screen.queryByRole("button", {name:"Apply update"})).toBeNull();
  act(() => next.notify({state:"waiting", revision:"1122334455667788", worker:{}}));
  expect(screen.getByRole("button", {name:"Apply update"})).toBeEnabled();
});

it("can defer and reopen a notice when session storage is unavailable", async () => {
  await setup({edited:false});
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage disabled"); });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage disabled"); });
  fireEvent.click(screen.getByRole("button", {name:"Later"}));
  fireEvent.click(screen.getByRole("button", {name:"App update available"}));
  expect(screen.getByRole("button", {name:"Apply update"})).toBeEnabled();
});

it("treats a reverted entry, public search, filters and background refresh as clean", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker} = await setup();
  fireEvent.input(screen.getByLabelText("Contact"), {target:{value:""}});
  render(<section aria-busy="true">
    <input type="search" aria-label="Find"/>
    <select aria-label="Size"><option>6</option><option>12</option></select>
    <form data-update-dirty="false"><input aria-label="Saved"/></form>
  </section>);
  fireEvent.input(screen.getByLabelText("Find"), {target:{value:"Workshop"}});
  fireEvent.change(screen.getByLabelText("Size"), {target:{value:"12"}});
  fireEvent.input(screen.getByLabelText("Saved"), {target:{value:"Updated"}});
  apply();
  expect(confirm).not.toHaveBeenCalled();
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
});

it("guards controlled fields even when React synchronizes the default, and ignores a removed form", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker} = await setup({edited:false});
  function Editor() {
    const [value, setValue] = React.useState("Initial");
    return <form><input aria-label="Name" value={value} onChange={event => setValue(event.target.value)}/></form>;
  }
  const editor = render(<Editor/>);
  const field = screen.getByLabelText("Name");
  fireEvent.focus(field);
  fireEvent.input(field, {target:{value:"Changed"}});
  apply();
  expect(confirm).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
  editor.unmount();
  apply();
  expect(confirm).toHaveBeenCalledOnce();
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it("preserves pending uploads, unresolved actions, selected files and in-flight writes", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker} = await setup({edited:false});
  const pending = vi.spyOn(demoTransport, "hasPendingWrite").mockReturnValue(true);
  apply();
  expect(screen.getByRole("alert")).toHaveTextContent(/Finish the current action/);
  pending.mockReturnValue(false);
  const form = render(<form aria-busy="true"/>);
  apply();
  form.rerender(<section data-update-pending="true"/>);
  apply();
  expect(confirm).not.toHaveBeenCalled();
  expect(worker.postMessage).not.toHaveBeenCalled();
  form.rerender(<section data-pending="true"/>);
  apply();
  expect(confirm).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
  form.rerender(<section data-pending="false"/>);
  apply();
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it("does not discard new work or reload an unrelated worker while waiting for control", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const {worker, notify, reloadShell} = await setup({edited:false});
  apply();
  await reply(worker, "activating");
  fireEvent.input(screen.getByLabelText("Contact"), {target:{value:"New work"}});
  act(() => notify({state:"active", worker}));
  expect(reloadShell).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Reload app"}));
  expect(confirm).toHaveBeenCalledOnce();
  expect(reloadShell).not.toHaveBeenCalled();
});

it("does not let the next worker inherit an earlier approval", async () => {
  const {worker, notify, reloadShell} = await setup({edited:false});
  apply();
  await reply(worker, "activating");
  act(() => notify({state:"active", worker:{}}));
  expect(reloadShell).not.toHaveBeenCalled();
  expect(screen.getByRole("button", {name:"Reload app"})).toBeEnabled();
});

it("recovers from a missing acknowledgement without a background retry or a late reload", async () => {
  const {worker, notify, reloadShell} = await setup({edited:false});
  vi.useFakeTimers();
  try {
    apply();
    act(() => vi.advanceTimersByTime(15001));
    expect(screen.getByRole("alert")).toHaveTextContent("Update not confirmed. Try again.");
    expect(screen.getByRole("button", {name:"Apply update"})).toBeEnabled();
    expect(worker.postMessage).toHaveBeenCalledOnce();
    await reply(worker, "activating");
    act(() => notify({state:"active", worker}));
    expect(reloadShell).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
