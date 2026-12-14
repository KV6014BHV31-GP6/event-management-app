import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventShare, { publicShare } from "./EventShare.jsx";

vi.mock("./demo-transport.js", () => ({ PRESENTER_TOOLS: true }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const origin = "https://demo.example.com";
const event = {
  public_id: "ABCDEFGHIJKLMNOPQRSTU",
  title: "Aktiviti café & #1?",
  start_time: "2026-11-15T01:00:00Z",
  end_time: "2026-11-15T02:00:00Z",
  workflow: { timezone: "Asia/Kuala_Lumpur", state: "active" },
  location: "Dewan & Ruang",
  national_id: "must-not-share",
  token: "must-not-share",
  registration_id: "must-not-share",
};
const url = origin + "/?view=event&event=" + event.public_id;
const locationAt = (value) => vi.stubGlobal("location", new URL(value));

describe("user-triggered public sharing", () => {
  it("retains only a single valid referral in the shared URL", () => {
    const code = "abcdefghijklmnopqrstuvwx";
    expect(publicShare(event, origin, code).url).toBe(url + "&ref=" + code);
    expect(publicShare(event, origin, code + "&other=1").url).toBe(url);
  });

  it("builds a canonical URL and includes actual event time and location", () => {
    const share = publicShare(event, origin);
    expect(share.url).toBe(url);
    expect(share.text).toContain("Educational activity. No medical appointment is booked.");
    expect(share.text).toContain(event.title);
    expect(share.text).toContain("09:00");
    expect(share.text).toContain("10:00");
    expect(share.text).toContain("Asia/Kuala_Lumpur");
    expect(share.text).toContain(event.location);
    expect(share.text).not.toContain("must-not-share");
  });

  it("omits a reversed schedule and keeps the public link unavailable", () => {
    const share = publicShare({ ...event, end_time: "2026-11-15T00:00:00Z" }, origin);
    expect(share.url).toBe("");
    expect(share.text).not.toContain("Asia/Kuala_Lumpur");
    expect(share.text).toContain(event.title);
    expect(share.text).toContain("Educational activity. No medical appointment is booked.");
  });

  it.each(["http://127.0.0.1:5205", "https://localhost", "https://127.0.0.2",
    "https://[::1]", "https://0.0.0.0", "https://demo.example.com:5173",
    "https://sub.localhost", "https://host.local"])(
    "keeps external sharing unavailable for %s",
    (unsafe) => {
      locationAt(unsafe);
      vi.stubGlobal("isSecureContext", true);
      const share = vi.fn();
      vi.stubGlobal("navigator", { share });
      render(<EventShare event={event} />);
      fireEvent.click(screen.getByRole("button", { name: "Share", exact: true }));
      expect(screen.getByRole("button", { name: "Copy share message" })).toBeVisible();
      expect(screen.queryByRole("link", { name: "Share on WhatsApp" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy event link" })).not.toBeInTheDocument();
      expect(share).not.toHaveBeenCalled();
    },
  );

  it("generates a same-event loopback link and copies only after the explicit local action", async () => {
    locationAt("http://127.0.0.1:5291/?view=apply&token=must-not-share#private");
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<EventShare event={event} />);
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    const local = "http://127.0.0.1:5291/?view=event&event=" + event.public_id;
    expect(screen.getByLabelText("Local link")).toHaveValue(local);
    expect(screen.getByText(/Another phone cannot open it/)).toBeVisible();
    expect(screen.getByRole("button", { name: "WhatsApp draft" })).toBeEnabled();
    expect(screen.queryByRole("link", { name: "Share on WhatsApp" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share via device" })).not.toBeInTheDocument();
    expect(write).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Copy local link" }));
    expect(write).toHaveBeenCalledExactlyOnceWith(local);
    expect(screen.getByRole("status")).toHaveTextContent("Local link copied.");
  });

  it("keeps the local link selectable when copying fails", async () => {
    locationAt("http://localhost:5291");
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<EventShare event={event} />);
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    await user.click(screen.getByRole("button", { name: "Copy local link" }));
    expect(screen.getByRole("status")).toHaveTextContent(/Select the local link and copy it manually/);
    expect(screen.getByLabelText("Local link")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Local link")).toHaveFocus();
    expect(screen.queryByLabelText("Event share message")).not.toBeInTheDocument();
  });

  it("opens a local WhatsApp simulation, copies only on demand and restores focus on Escape", async () => {
    locationAt("http://127.0.0.1:5291/?token=must-not-share");
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const fetch = vi.spyOn(globalThis, "fetch");
    render(<EventShare event={event} />);
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    const trigger = screen.getByRole("button", { name: "WhatsApp draft" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "WhatsApp draft" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(close).toHaveFocus();
    expect(dialog).toHaveAccessibleDescription(/No message was sent/);
    const local = "http://127.0.0.1:5291/?view=event&event=" + event.public_id;
    const preview = within(dialog).getByLabelText("Message to copy");
    expect(preview.value).toBe(publicShare(event).text + "\n" + local);
    expect(preview.value).not.toContain("must-not-share");
    expect(within(dialog).getByRole("link", { name: "Open event" })).toHaveAttribute("href", local);
    expect(write).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Copy message" }));
    expect(write).toHaveBeenCalledExactlyOnceWith(preview.value);
    expect(within(dialog).getByRole("status")).toHaveTextContent("Event share message copied.");
    expect(fetch).not.toHaveBeenCalled();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("keeps the simulated WhatsApp message selectable when copying fails", async () => {
    locationAt("http://localhost:5291");
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<EventShare event={event} />);
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    const trigger = screen.getByRole("button", { name: "WhatsApp draft" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "WhatsApp draft" });
    await user.click(within(dialog).getByRole("button", { name: "Copy message" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(/Select and copy the message below/);
    expect(within(dialog).getByLabelText("Message to copy")).toHaveAttribute("readonly");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(trigger).toHaveFocus();
  });

  it("opens only user-triggered actions, encodes WhatsApp once and preserves a selectable fallback", async () => {
    locationAt(origin);
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<EventShare event={event} />);
    expect(screen.getByRole("button", { name: "Add to Calendar" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Share on WhatsApp" })).toBeVisible();
    expect(screen.queryByLabelText("Event share message")).toBeNull();
    const show = screen.getByRole("button", { name: "Show", exact: true });
    const preview = document.getElementById(show.getAttribute("aria-controls"));
    expect(preview).not.toBeVisible();
    expect(show).toHaveAccessibleDescription("Event share message");
    show.focus();
    await user.keyboard("{Enter}");
    expect(preview).toBeVisible();
    expect(show).toHaveFocus();
    expect(show).toHaveAttribute("aria-expanded", "true");
    const shareButton = screen.getByRole("button", { name: "Share", exact: true });
    const menu = document.getElementById(shareButton.getAttribute("aria-controls"));
    expect(menu).not.toBeVisible();
    await user.click(shareButton);
    const link = within(menu).getByRole("link", { name: "Share on WhatsApp" });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(new URL(link.href).searchParams.get("text")).toBe(screen.getByLabelText("Event share message").value);
    expect(link.href).not.toContain("must-not-share");
    expect(write).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Copy event link" }));
    expect(write).toHaveBeenCalledExactlyOnceWith(url);
    expect(screen.getByRole("status")).toHaveTextContent("Public event link copied.");
  });

  it("uses Web Share from a click and treats AbortError as cancellation", async () => {
    locationAt(origin);
    vi.stubGlobal("isSecureContext", true);
    const share = vi.fn().mockRejectedValue(new DOMException("cancel", "AbortError"));
    vi.stubGlobal("navigator", { share, canShare: () => true });
    render(<EventShare event={event} />);
    const button = screen.getByRole("button", { name: "Share", exact: true });
    expect(share).not.toHaveBeenCalled();
    button.click();
    expect(share).toHaveBeenCalledExactlyOnceWith({
      title: event.title,
      text: publicShare(event, origin).text,
      url,
    });
    await Promise.resolve();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    const menu = document.getElementById(button.getAttribute("aria-controls"));
    expect(menu).not.toBeVisible();
    expect(within(menu).queryByRole("link", { name: "Share on WhatsApp" })).toBeNull();
    expect(screen.getByRole("link", { name: "Share on WhatsApp" })).toBeVisible();
  });

  it("opens the icon-only WhatsApp link independently of native sharing with the complete message", () => {
    locationAt(origin + "/?token=must-not-share#private");
    vi.stubGlobal("isSecureContext", true);
    const share = vi.fn();
    vi.stubGlobal("navigator", { share, canShare: () => true });
    const referralCode = "abcdefghijklmnopqrstuvwx";
    render(<EventShare event={event} referralCode={referralCode} />);
    const link = screen.getByRole("link", { name: "Share on WhatsApp" });
    expect(link).toBeVisible();
    expect(link.textContent).toBe("");
    expect(link).toHaveAttribute("title", "Share on WhatsApp");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(new URL(link.href).searchParams.get("text")).toBe(publicShare(event, origin, referralCode).message);
    expect(link.href).not.toContain("must-not-share");
    // Observe the click without navigating jsdom to an external application.
    link.addEventListener("click", click => click.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(share).not.toHaveBeenCalled();
  });

  it("shows a manual link after Clipboard failure and lets Share collapse a native fallback", async () => {
    locationAt(origin);
    vi.stubGlobal("isSecureContext", true);
    const share = vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { share, clipboard: { writeText } });
    render(<EventShare event={event} />);

    const button = screen.getByRole("button", { name: "Share", exact: true });
    const menu = document.getElementById(button.getAttribute("aria-controls"));
    fireEvent.click(button);
    expect(await within(menu).findByRole("link", { name: "Share on WhatsApp" })).toBeVisible();
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Copy event link" }));
    const field = await screen.findByLabelText("Public event link");
    expect(field).toHaveValue(url);
    expect(field).toHaveAttribute("readonly");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
    expect(screen.getByRole("status")).toHaveTextContent("Select and copy the event link.");
    expect(screen.queryByLabelText("Event share message")).not.toBeInTheDocument();

    fireEvent.click(button);
    expect(menu).not.toBeVisible();
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("explains fallback when native sharing and Clipboard are unavailable", async () => {
    locationAt(origin);
    vi.stubGlobal("isSecureContext", false);
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<EventShare event={event} />);
    expect(screen.queryByRole("button", { name: "Share via device" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    await user.click(screen.getByRole("button", { name: "Copy share message" }));
    expect(screen.getByRole("status")).toHaveTextContent(/Copy is unavailable/);
    expect(screen.getByLabelText("Event share message").value).toContain(url);
  });

  it("copies the full displayed message when the desktop system share sheet is unavailable", async () => {
    locationAt(origin);
    vi.stubGlobal("isSecureContext", false);
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<EventShare event={event} />);
    await user.click(screen.getByRole("button", { name: "Share", exact: true }));
    await user.click(screen.getByRole("button", { name: "Copy share message" }));
    await user.click(screen.getByRole("button", { name: "Show", exact: true }));
    expect(write).toHaveBeenCalledExactlyOnceWith(screen.getByLabelText("Event share message").value);
    await user.click(screen.getByRole("button", { name: "Hide", exact: true }));
    expect(screen.queryByLabelText("Event share message")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Event share message copied.");
  });
});
