import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OrganizerEvents } from "./OrganizerWorkspace.jsx";

const event = {
  id: 1,
  public_id: "abcdefghijklmnopqrstu",
  organizer_id: "synthetic-organizer",
  title: "Community cooking",
  status: "active",
  start_time: "2026-12-04T01:00:00Z",
  location: "Community hall",
};
const managed = {
  ...event, id: 2, public_id: "ABCDEFGHIJKLMNOPQRSTU", title: "Community screening",
  workflow: { state: "published", timezone: "Asia/Kuala_Lumpur" },
};

it("shows pending counts, pins the owned event across pages, and uses its supported review route", async () => {
  const auth = { user: { id: event.organizer_id, role: "organizer" } };
  const runtime = {
    withVerifiedAccount: (read) => read("synthetic", auth.user),
    api: {
      getOrganizerEvents: vi.fn().mockResolvedValue({ data: [event], total_pages: 2 }),
      getOrganizerRegistrations: vi.fn().mockResolvedValue([{ event_id: event.id }, { event_id: managed.id }]),
      getEvent: vi.fn().mockResolvedValue(managed),
    },
  };
  const navigate = vi.fn();
  render(<OrganizerEvents runtime={runtime} auth={auth} navigate={navigate} home selectedEvent={managed.public_id} />);
  expect(screen.getByRole("heading", { name: "Organizer home" })).toBeVisible();
  await screen.findByText("Selected event");
  expect(screen.getAllByRole("article").map(row => within(row).getByRole("heading").textContent))
    .toEqual([managed.title, event.title]);
  expect(screen.getByText("Applications awaiting review: 2")).toBeVisible();
  expect(runtime.api.getOrganizerRegistrations).toHaveBeenCalledWith("synthetic", { status: "pending" });
  fireEvent.click(within(screen.getAllByRole("article")[0]).getByRole("button", { name: "Review event applications" }));
  expect(navigate).toHaveBeenLastCalledWith("operations", { event: managed.public_id });
  fireEvent.click(within(screen.getAllByRole("article")[0]).getByRole("button", { name: "Edit event" }));
  expect(navigate).toHaveBeenLastCalledWith("edit", { event: managed.public_id });
  fireEvent.click(within(screen.getAllByRole("article")[1]).getByRole("button", { name: "Review event applications" }));
  expect(navigate).toHaveBeenLastCalledWith("manage", { event: event.public_id });
});

it("omits a pinned selection owned by another organizer", async () => {
  const auth = { user: { id: event.organizer_id, role: "organizer" } };
  const runtime = {
    withVerifiedAccount: read => read("synthetic", auth.user),
    api: {
      getOrganizerEvents: vi.fn().mockResolvedValue({ data: [event], total_pages: 2 }),
      getOrganizerRegistrations: vi.fn().mockResolvedValue([]),
      getEvent: vi.fn().mockResolvedValue({ ...managed, organizer_id: "other-synthetic-organizer" }),
    },
  };
  render(<OrganizerEvents runtime={runtime} auth={auth} navigate={vi.fn()} home selectedEvent={managed.public_id} />);
  await screen.findByRole("heading", { name: event.title });
  expect(runtime.api.getEvent).toHaveBeenCalledWith(managed.public_id);
  expect(screen.queryByRole("heading", { name: managed.title })).not.toBeInTheDocument();
  expect(screen.queryByText("Selected event")).not.toBeInTheDocument();
});

it('offers a waitlist policy entry for an owned legacy event', async () => {
  const auth = {user:{id:event.organizer_id,role:'organizer'}};
  const runtime = {withVerifiedAccount: read => read('synthetic',auth.user), api:{
    getOrganizerEvents: vi.fn().mockResolvedValue({data:[event],total_pages:1}),
  }};
  render(<OrganizerEvents runtime={runtime} auth={auth} navigate={vi.fn()}/>);
  await screen.findByRole('heading',{name:event.title});
  expect(screen.getByText('Waitlist allocation policy')).toBeInTheDocument();
});
