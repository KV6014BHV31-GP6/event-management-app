import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ShellUpdate from "./ShellUpdate.jsx";
import { registerPublicShell, watchPublicShell } from "./register.js";
import "../i18n/index.js";

vi.mock("./register.js", () => ({
  registerPublicShell: vi.fn(),
  watchPublicShell: vi.fn(),
}));

it("defers a waiting update and preserves entered text if the reload is declined", async () => {
  const registration = { update: vi.fn().mockResolvedValue() };
  registerPublicShell.mockResolvedValue({ available: true, registration });
  const worker = { postMessage: vi.fn() };
  let notify;
  watchPublicShell.mockImplementation((_, __, callback) => {
    notify = callback;
    return vi.fn();
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<><ShellUpdate /><label>Contact<input /></label></>);
  fireEvent.input(screen.getByLabelText("Contact"), { target: { value: "Synthetic entry" } });
  await act(async () => {});
  act(() => notify({ state: "waiting", worker, revision: "0011223344556677" }));
  expect(screen.getByText("0011223344556677")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  expect(worker.postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "App update available" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply update" }));
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "ACTIVATE_PUBLIC_SHELL" });
  act(() => notify({ state: "active" }));
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reload app" }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
  const nextWorker = {postMessage: vi.fn()};
  act(() => notify({state:"waiting", worker:nextWorker, revision:"1122334455667788"}));
  fireEvent.click(screen.getByRole("button", {name:"Apply update"}));
  expect(nextWorker.postMessage).toHaveBeenCalledExactlyOnceWith({type:"ACTIVATE_PUBLIC_SHELL"});
  expect(screen.getByLabelText("Contact")).toHaveValue("Synthetic entry");
});
