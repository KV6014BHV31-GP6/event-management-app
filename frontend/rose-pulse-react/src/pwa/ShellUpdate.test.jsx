import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import ShellUpdate from "./ShellUpdate.jsx";
import { registerPublicShell, watchPublicShell } from "./register.js";
import "../i18n/index.js";

vi.mock("./register.js", async () => ({
  ...await vi.importActual("./register.js"),
  registerPublicShell: vi.fn(),
  watchPublicShell: vi.fn(),
}));

beforeEach(() => {
  vi.stubGlobal("MessageChannel", class {
    constructor() {
      const incoming = { onmessage: null, close: vi.fn() };
      this.port1 = incoming;
      this.port2 = { close: vi.fn(), postMessage: data => incoming.onmessage?.({ data }) };
    }
  });
});

async function setup() {
  registerPublicShell.mockResolvedValue({ available: true, registration: {update: vi.fn().mockResolvedValue()} });
  let notify;
  watchPublicShell.mockImplementation((_, __, callback) => { notify = callback; return vi.fn(); });
  const reloadShell = vi.fn();
  render(<><ShellUpdate reloadShell={reloadShell}/><label>Contact<input/></label></>);
  fireEvent.input(screen.getByLabelText("Contact"), {target: {value: "Synthetic entry"}});
  await act(async () => {});
  const worker = {postMessage: vi.fn()};
  act(() => notify({state: "waiting", worker, revision: "0011223344556677"}));
  return {notify, worker, reloadShell};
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
  fireEvent.click(screen.getByRole("button", {name: "App update available"}));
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
  expect(screen.getByText("The update request could not be sent. Save your work and reload this tab when you are ready.")).toBeVisible();
  expect(screen.getByRole("button", {name: "Apply update"})).toBeEnabled();
});
