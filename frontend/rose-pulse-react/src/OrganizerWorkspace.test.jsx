import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OrganizerAnalytics, OrganizerEvents } from "./OrganizerWorkspace.jsx";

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

it("opens the oldest pending application for a visible managed event", async () => {
  const auth = { user: { id: event.organizer_id, role: "organizer" } };
  const oldest = {
    id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", event_id: managed.id, status: "pending",
    first_name: "Amina", last_name: "Tan", created_at: "2026-12-01T02:00:00Z",
  };
  const runtime = {
    withVerifiedAccount: read => read("synthetic", auth.user),
    api: {
      getOrganizerEvents: vi.fn().mockResolvedValue({ data: [managed, event], total_pages: 1 }),
      getOrganizerRegistrations: vi.fn().mockResolvedValue([
        { ...oldest, id: "01ARZ3NDEKTSV4RRFFQ69G5FAW", first_name: "Hana", created_at: "2026-12-02T02:00:00Z" },
        oldest,
      ]),
    },
  };
  const navigate = vi.fn();
  render(<OrganizerEvents runtime={runtime} auth={auth} navigate={navigate} home />);

  const shortcut = await screen.findByRole("button", { name: "Open pending application" });
  expect(screen.getByText("Amina Tan")).toBeVisible();
  expect(screen.queryByText("Hana Tan")).not.toBeInTheDocument();
  expect(screen.getAllByText("Applications awaiting review: 2")).toHaveLength(1);
  expect(screen.queryByText("Applications awaiting review: 0")).not.toBeInTheDocument();
  fireEvent.click(shortcut);
  expect(navigate).toHaveBeenCalledWith("operations", { event: managed.public_id, registration: oldest.id });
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

it('keeps held seats distinct and preserves the current list only for the same organizer during refresh', async () => {
  const auth = { user: {id: event.organizer_id, role: 'organizer'}, revision: 1 };
  const quota = {
    online: {approved: 9, capacity: 10, offer_holds: 1, available: 0},
    offline: {approved: 2, capacity: 4, offer_holds: 0, available: 2},
    total: {approved: 11, capacity: 14, offer_holds: 1, available: 2}, waitingCount: 3,
  };
  let finish;
  const runtime = {
    withVerifiedAccount: read => read('synthetic', auth.user),
    api: {
      getOrganizerEvents: vi.fn()
        .mockResolvedValueOnce({data: [{...managed, quota}], total_pages: 1})
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
        .mockResolvedValue({data: [], total_pages: 0}),
    },
  };
  const view = render(<OrganizerEvents runtime={runtime} auth={auth} navigate={vi.fn()} />);
  const online = await screen.findByRole('group', {name: 'Online registration'});
  expect(online).toHaveTextContent('9 of 10 confirmed');
  expect(online).toHaveTextContent('1 awaiting reply');
  expect(online).toHaveTextContent('0 available');
  expect(screen.getByRole('group', {name: 'Assisted registration'})).toHaveTextContent('2 available');
  fireEvent.click(screen.getByRole('button', {name: 'Refresh event list'}));
  expect(screen.getByRole('button', {name: 'Refresh event list'})).toBeDisabled();
  expect(online).toBeVisible();
  expect(screen.queryByText('Loading your events…')).toBeNull();
  view.rerender(<OrganizerEvents runtime={runtime} auth={{user: {...auth.user, id: 'other'}, revision: 2}} navigate={vi.fn()} />);
  expect(screen.queryByText(managed.title)).toBeNull();
  await act(async () => finish({data: [managed], total_pages: 1}));
  expect(screen.queryByText(managed.title)).toBeNull();
  expect(screen.getByRole('heading', {name: 'No events found'})).toBeVisible();
});

it('keeps the last statistics visible while refreshing and replaces them on success', async () => {
  const auth = {user: {id: event.organizer_id, role: 'organizer'}};
  const data = {
    as_of_utc: '2026-12-01T00:00:00Z', totals: {events: 1, registrations: 3},
    by_status: {approved: 2, pending: 1}, by_channel: {online: 1, offline: 0, walkin: 1, ocr: 1},
    events: [{...event, registrations: 3}], source: 'test', definition: 'Recorded counts',
  };
  let finish;
  const runtime = {
    withVerifiedAccount: read => read('synthetic', auth.user),
    api: {getAnalytics: vi.fn().mockResolvedValueOnce(data)
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))},
  };
  render(<OrganizerAnalytics runtime={runtime} auth={auth} navigate={vi.fn()}/>);
  const title = await screen.findByText(event.title);
  expect(screen.getByText('Confirmed')).toBeVisible();
  expect(screen.getByText('Pending review')).toBeVisible();
  for (const label of ['Online registration', 'Assisted registration', 'Walk-in registration', 'OCR registration'])
    expect(screen.getByText(label)).toBeVisible();
  const refresh = screen.getByRole('button', {name: 'Refresh'});
  fireEvent.click(refresh);
  expect(title).toBeVisible();
  expect(refresh).toBeDisabled();
  await act(async () => finish({...data, events: [{...managed, registrations: 3}]}));
  expect(refresh).toBeEnabled();
  expect(screen.getByText(managed.title)).toBeVisible();
  expect(screen.queryByText(event.title)).toBeNull();
});
