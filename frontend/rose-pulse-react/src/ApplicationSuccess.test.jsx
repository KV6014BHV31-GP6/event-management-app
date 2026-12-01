import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ApplicationSuccess from "./ApplicationSuccess.jsx";

const props = () => ({
  eventTitle: "Synthetic event",
  reference: "DEMO-RECEIPT",
  onDismiss: vi.fn(),
  onView: vi.fn(),
  onDone: vi.fn(),
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("keeps the pending reference available until the user chooses what to do", () => {
  const callbacks = props();
  render(<ApplicationSuccess {...callbacks} />);
  const dialog = screen.getByRole("dialog", { name: "Application submitted successfully" });
  act(() => vi.advanceTimersByTime(60000));
  expect(dialog).toHaveAttribute("open");
  expect(dialog).toHaveTextContent(callbacks.reference);
  expect(dialog).toHaveTextContent("Pending");
  expect(dialog).toHaveAccessibleDescription(/Awaiting organiser review/);
  expect(within(dialog).getByRole("button", { name: "Copy receipt" })).toBeEnabled();
  expect(callbacks.onDone).not.toHaveBeenCalled();
});

it("copies the receipt with the verified name and the recorded status", async () => {
  const clipboard = { writeText: vi.fn().mockResolvedValue() };
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  try {
    render(<ApplicationSuccess {...props()} participantName="Synthetic Participant" status="waiting" />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription("You are on the waiting list.");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Copy receipt" })));
    expect(clipboard.writeText).toHaveBeenCalledWith(
      "Event: Synthetic event\nApplication reference: DEMO-RECEIPT\nParticipant: Synthetic Participant\nStatus: Waiting",
    );
  } finally {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else delete navigator.clipboard;
  }
});

it("shows selectable read-only receipt text when clipboard access is denied", async () => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
  });
  try {
    render(<ApplicationSuccess {...props()} status="approved" />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy receipt" })));
    const field = screen.getByRole("textbox", { name: "Application receipt text" });
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveFocus();
    expect(field.value).toContain("Status: Approved");
  } finally {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else delete navigator.clipboard;
  }
});

it("reopens a record receipt without assuming an unreported status", () => {
  render(<ApplicationSuccess {...props()} recordReadback participantName="Synthetic Participant" submittedName="Synthetic Submitted" />);
  const dialog = screen.getByRole("dialog", { name: "Application receipt" });
  expect(dialog).toHaveTextContent("Synthetic Participant");
  expect(dialog).toHaveTextContent("Unavailable");
  expect(dialog).not.toHaveTextContent("Synthetic Submitted");
  expect(dialog).toHaveAccessibleDescription("Check your application for the latest status.");
});

it("labels an initial receipt name supplied from the submitted fields", () => {
  render(<ApplicationSuccess {...props()} submittedName="Synthetic Submitted" />);
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Submitted name");
  expect(dialog).toHaveTextContent("Synthetic Submitted");
});

it("opens the authorized application record from the document entry", () => {
  const callbacks = props();
  render(<ApplicationSuccess {...callbacks} runtime={{}} files={[{ id: "file-1" }]} canViewDocuments />);
  fireEvent.click(screen.getByRole("button", { name: "View submitted documents" }));
  expect(callbacks.onView).toHaveBeenCalledOnce();
  expect(callbacks.onDismiss).not.toHaveBeenCalled();
});

it.each([
  ["Close", "onDismiss"],
  ["View application", "onView"],
  ["Back to event", "onDone"],
  ["Escape", "onDismiss"],
  ["unmount", null],
])("runs only the chosen receipt action on %s", (action, expected) => {
  const callbacks = props();
  const view = render(<ApplicationSuccess {...callbacks} />);
  const dialog = screen.getByRole("dialog");
  act(() => vi.advanceTimersByTime(4999));
  if (action === "unmount") view.unmount();
  else if (action === "Escape") fireEvent(dialog, new Event("cancel", { cancelable: true }));
  else fireEvent.click(within(dialog).getByRole("button", { name: action }));
  act(() => vi.advanceTimersByTime(6000));
  for (const name of ["onDismiss", "onView", "onDone"])
    expect(callbacks[name]).toHaveBeenCalledTimes(name === expected ? 1 : 0);
});
