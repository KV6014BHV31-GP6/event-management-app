import React, { useSyncExternalStore } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BookingSummary, ShellRegistrationList } from "./ShellRegistrationList.jsx";
import { createRegistrationsController } from "../../live/registrations-page.mjs";
import { observableController } from "./service.js";
import { demoTransport } from "./demo-transport.js";

const id = "01K00000000000000000000001";
const second = "01K00000000000000000000002";
const record = {id, created_by_user_id: "member", participant_id: "participant",
  event_id: 1, event_public_id: "ABCDEFGHIJKLMNOPQRSTU", event_title: "Synthetic workshop",
  first_name: "Demo", last_name: "Participant", created_at: "2026-11-30T10:00:00Z",
  phone: "synthetic phone", status: "pending", channel: "online"};

function setup(rows, { organizer = false, selected = "", detailRead, event, getEvent, getEvents, getOrganizerEvents } = {}) {
  const session = {
    user: {id: "member", role: organizer ? "organizer" : "user"}, revision: 1,
    getMyRegistrations: vi.fn(async options => options?.status ? rows.filter(row => row.status === options.status) : [...rows]),
    getOrganizerRegistrations: vi.fn(async () => [...rows]),
    getRegistration: vi.fn(async id => rows.find(row => row.id === id)),
  };
  const store = observableController(onChange => createRegistrationsController({
    session, mode: organizer ? "organizer" : "my", onChange,
  }));
  const runtime = {logout:vi.fn(), store: () => store, api: {getOwnedRegistrationDetail: detailRead, getEvent, getEvents, getOrganizerEvents},
    withVerifiedAccount: callback => callback("synthetic-token", session.user)};
  const navigate = vi.fn();
  render(<ShellRegistrationList organizer={organizer} route={{registration: selected, event}}
    auth={session} runtime={runtime} navigate={navigate}
    useController={s => [useSyncExternalStore(s.subscribe, s.getSnapshot), s.controller]}
    Notice={({children}) => <p>{children}</p>} Status={({value}) => <span>{value}</span>}
    Link={({children, view, params, ...props}) => <a href={"?" + new URLSearchParams({view, ...params})} {...props}>{children}</a>}
    Icon={() => null} titleCase={s => s} date={s => s}/>);
  return {session, navigate, runtime};
}

describe("authorized registration records", () => {
  it("opens one owned application and rereads its status when the window regains focus", async () => {
    const rows = [{...record}, {...record, id: second, event_title: "Other workshop"}];
    const {session} = setup(rows, {selected: id});
    await screen.findByText("synthetic phone");
    fireEvent.click(screen.getByText("More application details"));
    expect(screen.getByText("synthetic phone")).toBeVisible();
    expect(screen.queryByText("Other workshop")).toBeNull();
    expect(session.getRegistration).not.toHaveBeenCalled();
    rows[0] = {...record, status: "rejected", review_reason: "Synthetic document missing"};
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText(/Synthetic document missing/)).toBeVisible();
    fireEvent.click(screen.getByText("More application details"));
    expect(screen.getByText(id)).toBeVisible();
    expect(session.getMyRegistrations).toHaveBeenCalledTimes(2);
  });
  it("uses the verified member detail adapter only for an owned list entry", async () => {
    const detailRead = vi.fn(async () => ({...record, phone: "Synthetic detail only"}));
    setup([{...record, phone: undefined}], {selected: id, detailRead});
    await screen.findByText("Synthetic detail only");
    fireEvent.click(screen.getByText("More application details"));
    expect(screen.getByText("Synthetic detail only")).toBeVisible();
    expect(detailRead).toHaveBeenCalledWith(id, "synthetic-token");
  });
  it("hides both stale list details and a mismatched detail response", async () => {
    setup([record], {selected: id, detailRead: async () => ({...record, id: second})});
    expect(await screen.findByText("The registration details could not be verified.")).toBeVisible();
    expect(screen.queryByText("synthetic phone")).toBeNull();
  });
  it("rejects a list containing another member's record before showing private fields", async () => {
    const {session} = setup([{...record, created_by_user_id: "someone-else"}], {selected: id});
    expect(await screen.findByText(/registration response could not be verified/)).toBeVisible();
    expect(screen.queryByText("synthetic phone")).toBeNull();
    expect(session.getRegistration).not.toHaveBeenCalled();
  });
  it("maps a public event deep link to numeric legacy records using the actual event response", async () => {
    const publicId = record.event_public_id;
    const rows = [{...record, event_title: undefined, event_public_id: undefined},
      {...record, id: second, event_id: 2, event_title: undefined, event_public_id: undefined}];
    const getEvent = vi.fn(async () => ({id: 1, public_id: publicId, title: "Verified legacy workshop"}));
    setup(rows, {organizer: true, event: publicId, getEvent});
    expect(await screen.findByText("Verified legacy workshop", {selector: "p"})).toBeVisible();
    expect(screen.queryByText(second)).toBeNull();
    expect(getEvent).toHaveBeenCalledWith(publicId, {signal: expect.any(AbortSignal)});
  });
  it("keeps numeric legacy records private when the supplied public event belongs to a different event", async () => {
    const detailRead = vi.fn();
    const getEvent = vi.fn(async () => ({id: 2, public_id: record.event_public_id, title: "Other event"}));
    setup([{...record, event_public_id: undefined}], {selected: id, event: record.event_public_id, getEvent, detailRead});
    expect(await screen.findByText("This application is unavailable.")).toBeVisible();
    expect(detailRead).not.toHaveBeenCalled();
    expect(screen.queryByText("synthetic phone")).toBeNull();
  });
  it("resolves a numeric member event once across list refreshes using verified catalogue data", async () => {
    const getEvents = vi.fn(async () => ({page: 1, total_pages: 1, data: [
      {id: 2, public_id: "UVWXYZABCDEFGHIJKLMNO", title: "Unrelated"},
      {id: 1, public_id: record.event_public_id, title: "Verified public event",
        start_time: "2030-04-12T14:00:00Z", workflow: {timezone: "America/New_York"}},
    ]}));
    setup([{...record, event_title: undefined, event_public_id: undefined}], {getEvents});
    expect(await screen.findByRole("heading", {name: "Verified public event"})).toBeVisible();
    expect(screen.getByText(/Event date/)).toHaveTextContent("10:00");
    fireEvent.click(screen.getByRole("button", {name: "Refresh"}));
    expect(await screen.findByRole("heading", {name: "Verified public event"})).toBeVisible();
    expect(getEvents).toHaveBeenCalledTimes(1);
  });
  it("uses the organizer-owned catalogue and keeps legacy review inside registration details", async () => {
    const getOrganizerEvents = vi.fn(async () => ({page: 1, total_pages: 1, data: [
      {id: 1, public_id: record.event_public_id, title: "Owner legacy event", organizer_id: "member"},
    ]}));
    setup([{...record, event_public_id: undefined, event_title: undefined}],
      {selected: id, organizer: true, getOrganizerEvents});
    expect(await screen.findByRole("heading", {name: "Owner legacy event"})).toBeVisible();
    expect(getOrganizerEvents).toHaveBeenCalledWith("synthetic-token", expect.objectContaining({page:1}), expect.objectContaining({id:"member"}));
    expect(screen.queryByText("Review application")).toBeNull();
    expect(screen.getByRole("button",{name:"Approve"})).toBeVisible();
  });
  it("copies a fresh, scoped summary with event-zone times and no private form fields", async () => {
    const writeText = vi.fn(async () => {});
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {value: {writeText}, configurable: true});
    try {
      setup([{...record, status: "waiting", event_timezone: "America/New_York",
        event_start_time: "2026-12-08T14:00:00Z", national_id: "private synthetic ID",
        channel: "whatsapp_manual", offer: {state: "offered", registration_id:id, version:1,
          id:"10101010-5555-4567-9999-209989101010", expires_at: "2030-12-02T13:00:00Z"}}], {selected: id});
      fireEvent.click(await screen.findByRole("button", {name: "Copy application summary"}));
      const summary = writeText.mock.calls[0][0];
      expect(summary).toContain(record.event_title);
      expect(summary).toContain(id);
      expect(summary).toContain("Demo Participant");
      expect(summary).toContain("Status: Place on hold");
      expect(summary).toContain("Manual WhatsApp sharing");
      expect(summary).toContain("05:00");
      expect(summary).toContain("09:00");
      expect(summary).not.toMatch(/private synthetic ID|synthetic phone/);
      expect(screen.getByText(/Offer expires/)).toHaveTextContent("08:00");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete navigator.clipboard;
    }
  });
  it("filters authorized organizer applications by event even for identical participant names", async () => {
    const rows = [record, {...record, id: second, event_id: 2, event_title: "Second workshop",
      event_public_id: "UVWXYZABCDEFGHIJKLMNO"}];
    const {navigate} = setup(rows, {organizer: true});
    await screen.findByText(second);
    fireEvent.change(screen.getByRole("combobox", {name:"Filter by event"}), {target: {value: rows[1].event_public_id}});
    expect(screen.queryByText(id)).toBeNull();
    fireEvent.click(within(screen.getByText(second).closest("article")).getByRole("button", {name: "View"}));
    expect(navigate).toHaveBeenCalledWith("manage", {event: rows[1].event_public_id, registration: second}, {fromApplicationList: true});
  });
});


it("loads authoritative age and income names on a fresh owned application detail", async () => {
  const fetch = vi.spyOn(demoTransport, "fetch").mockResolvedValue({ok: true, json: async () => ({
    age_groups: [{code: "adult_demo", name: "Synthetic adult group"}],
    income_bands: [{code: "income_demo", name: "Synthetic income group"}],
  })});
  try {
    setup([record], {selected: id, detailRead: async () => ({...record, age_group_code: "adult_demo", income_band_code: "income_demo"})});
    await screen.findByText("Synthetic adult group");
    fireEvent.click(screen.getByText("More application details"));
    expect(screen.getByText("Synthetic adult group")).toBeVisible();
    expect(screen.getByText("Synthetic income group")).toBeVisible();
    expect(screen.queryByText("adult_demo")).toBeNull();
    expect(screen.queryByText("income_demo")).toBeNull();
    expect(fetch).toHaveBeenCalledWith("/api/v1/registration-options", expect.objectContaining({cache: "no-store", signal: expect.any(AbortSignal)}));
  } finally { fetch.mockRestore(); }
});

it("keeps raw group codes out of a detail when the current lookup fails", async () => {
  const fetch = vi.spyOn(demoTransport, "fetch").mockRejectedValue(new TypeError("Synthetic lookup failure"));
  try {
    setup([record], {selected: id, detailRead: async () => ({...record, age_group_code: "adult_demo", income_band_code: "income_demo"})});
    await screen.findByText("synthetic phone");
    await act(async () => {});
    expect(screen.queryByText("adult_demo")).toBeNull();
    expect(screen.queryByText("income_demo")).toBeNull();
    expect(screen.queryByText("Synthetic adult group")).toBeNull();
    expect(screen.queryByText("Synthetic income group")).toBeNull();
    expect(screen.getByText("Age group").nextElementSibling).toHaveTextContent("Unavailable");
    expect(screen.getByText("Income group (optional)").nextElementSibling).toHaveTextContent("Unavailable");
  } finally { fetch.mockRestore(); }
});

it.each(["correction_requested", "offered"])("offers the owned %s record's exact booking route after intake closes", async state => {
  const complete = {...record, event_start_time: "2030-04-12T14:00:00Z", event_timezone: "Asia/Kuala_Lumpur",
    status: state === "offered" ? "waiting" : "pending", review_state: state,
    ...(state === "offered" ? {offer: {state: "offered", expires_at: "2030-04-12T13:00:00Z"}} : {})};
  const detailRead = vi.fn(async () => complete);
  const getEvent = vi.fn(async () => ({id: record.event_id, public_id: record.event_public_id,
    title: record.event_title, workflow: {state: "published", registration_closes_at: "2020-01-01T00:00:00Z"}}));
  const {session} = setup([complete, {...complete, id: second}], {
    selected: id, event: record.event_public_id, detailRead, getEvent,
  });
  const link = await screen.findByRole("link", {name: "Manage application"});
  expect(link.classList.contains("button-quiet")).toBe(state === "offered");
  expect(link).toHaveAttribute("href", "?view=operations&event=" + record.event_public_id + "&registration=" + id);
  expect(getEvent).toHaveBeenCalledWith(record.event_public_id, {signal: expect.any(AbortSignal)});
  expect(detailRead.mock.calls).toEqual([[id, "synthetic-token"]]);
  expect(session.getRegistration).not.toHaveBeenCalled();
  expect(screen.queryByRole("link", {name: "Review application"})).toBeNull();
  expect(screen.queryByRole("button", {name: "Approve"})).toBeNull();
  expect(screen.queryByText(second)).toBeNull();
});

it.each([
  ["a different numeric event", {id: 2, public_id: record.event_public_id, workflow: {state: "published"}}],
  ["a different public event", {id: 1, public_id: "UVWXYZABCDEFGHIJKLMNO", workflow: {state: "published"}}],
  ["a legacy event", {id: 1, public_id: record.event_public_id}],
])("does not offer booking continuation for %s", async (_, eventReply) => {
  const detailRead = vi.fn(async () => record);
  const getEvent = vi.fn(async () => eventReply);
  setup([record], {selected: id, event: record.event_public_id, detailRead, getEvent});
  await screen.findByText("synthetic phone");
  await act(async () => {});
  expect(screen.queryByRole("link", {name: "Manage application"})).toBeNull();
  expect(detailRead.mock.calls).toEqual([[id, "synthetic-token"]]);
});

it("does not use an unverified list-only record as a booking continuation", async () => {
  const getEvent = vi.fn(async () => ({id: 1, public_id: record.event_public_id, workflow: {state: "published"}}));
  setup([record], {selected: id, event: record.event_public_id, getEvent});
  await screen.findByText("synthetic phone");
  await act(async () => {});
  expect(screen.queryByRole("link", {name: "Manage application"})).toBeNull();
});

it("resolves the managed event for a complete owned detail opened without an event parameter", async () => {
  const complete = {...record, event_start_time: "2030-04-12T14:00:00Z", event_timezone: "Asia/Kuala_Lumpur"};
  const detailRead = vi.fn(async () => complete);
  const getEvents = vi.fn(async () => ({page: 1, total_pages: 1, data: [
    {id: record.event_id, public_id: record.event_public_id, title: record.event_title,
      workflow: {state: "published", registration_closes_at: "2020-01-01T00:00:00Z"}},
  ]}));
  setup([complete], {selected: id, detailRead, getEvents});
  expect(await screen.findByRole("link", {name: "Manage application"}))
    .toHaveAttribute("href", "?view=operations&event=" + record.event_public_id + "&registration=" + id);
  expect(getEvents).toHaveBeenCalledTimes(1);
  expect(detailRead.mock.calls).toEqual([[id, "synthetic-token"]]);
});

it.each([false, true])('uses the server cancellation eligibility for an organizer record: %s', async canCancel => {
  setup([{...record, status:'approved', can_cancel:canCancel}], {organizer:true});
  const cancel=await screen.findByRole('button',{name:'Cancel'});
  if (canCancel) expect(cancel).toBeEnabled(); else expect(cancel).toBeDisabled();
});
it('does not enable cancellation when eligibility cannot be verified', async () => {
  setup([{...record,status:'approved'}], {organizer:true});
  expect(await screen.findByRole('button',{name:'Cancel'})).toBeDisabled();
  expect(await screen.findByText('Cancellation is unavailable. Check the booking details.')).toBeVisible();
});

it("filters by status using the labelled select and retains the application reference", async () => {
  setup([{...record, status:"pending"}, {...record, id:second, status:"approved"}]);
  await screen.findByText(second);
  fireEvent.change(screen.getByRole("combobox", {name:"Status"}), {target:{value:"approved"}});
  const reference = await screen.findByText(second);
  expect(reference).not.toBeVisible();
  fireEvent.click(screen.getByText("Application details"));
  expect(reference).toBeVisible();
  expect(screen.queryByText(id)).toBeNull();
});
it("moves focus to the safe cancellation choice and returns it on Escape", async () => {
  setup([{...record, can_cancel:true}]);
  const cancel = await screen.findByRole("button", {name:"Cancel"});
  fireEvent.click(cancel);
  const keep = screen.getByRole("button", {name:"Keep registration"});
  expect(keep).toHaveFocus();
  fireEvent.keyDown(keep, {key:"Escape"});
  expect(screen.queryByRole("button", {name:"Keep registration"})).toBeNull();
  expect(cancel).toHaveFocus();
});

it.each([false, true])("B06: blocks participant cancellation when the server denies eligibility (settled: %s)", async settled => {
  setup([{...record, status:"approved", can_cancel:false, checked_in:!settled, settled}]);
  expect(await screen.findByRole("button", {name:"Cancel"})).toBeDisabled();
  expect(screen.queryByRole("button", {name:"Confirm cancellation"})).toBeNull();
});

describe("shared application status", () => {
  it("keeps an eligible booking on the waiting list until the server actually confirms it", () => {
    const waiting = {...record, status:"waiting", waitlist_position:3, reviewed_at:"2026-12-01T01:00:00Z"};
    const {rerender} = render(<BookingSummary record={waiting} booking="waitlisted" review={{state:"eligible"}}/>);
    const card = screen.getByRole("region", {name:"Booking updates"});
    expect(within(card).getAllByRole("listitem")).toHaveLength(3);
    expect(within(card).getByText("Review passed")).toBeVisible();
    expect(card.querySelectorAll("time")).toHaveLength(2);
    expect(card.querySelector('[aria-current="step"] .status')).toHaveTextContent("Waiting list");
    expect(within(card).getByText(/Waiting list position/)).toHaveTextContent("3");
    expect(within(card).queryByText(/Confirmed/)).toBeNull();
    rerender(<BookingSummary record={{...waiting, status:"approved", confirmation_method:"automatic"}}
      booking="confirmed" review={{state:"eligible"}}/>);
    expect(card.querySelectorAll(".status")).toHaveLength(1);
    expect(card.querySelector('[aria-current="step"] .status')).toHaveTextContent("Confirmed");
    expect(within(card).getByText("Automatically confirmed")).toBeVisible();
    expect(within(card).queryByText(/Waiting list position/)).toBeNull();
  });

  it("prioritises requested changes over pending and omits unverified times", () => {
    render(<BookingSummary record={{...record, created_at:"malformed"}} booking="pending"
      review={{state:"correction_requested", reason:"Please update your application."}}/>);
    const card = screen.getByRole("region", {name:"Booking updates"});
    expect(within(card).getByText("Correction requested")).toBeVisible();
    expect(within(card).getByText(/Please update your application/)).toBeVisible();
    expect(within(card).queryByText("Pending review")).toBeNull();
    expect(within(card).queryByText("Review passed")).toBeNull();
    expect(card.querySelector("time")).toBeNull();
  });

  it("expires the current hold without inventing a confirmation or changing queue order", async () => {
    vi.useFakeTimers();
    try {
      const offer = {state:"offered", expires_at:new Date(Date.now()+2500).toISOString()};
      render(<BookingSummary record={{...record,status:"waiting"}} booking="offered" offer={offer}/>);
      expect(screen.getByText("Place on hold")).toBeVisible();
      await act(async () => {vi.advanceTimersByTime(3000);});
      expect(screen.getByText("Offer expired")).toBeVisible();
      expect(screen.queryByText("Confirmed")).toBeNull();
    } finally {vi.useRealTimers();}
  });

  it("searches only the current organiser list by name or reference without sending search terms", async () => {
    const {session} = setup([record, {...record, id:second, first_name:"Second"}], {organizer:true});
    await screen.findByText(second);
    const input = screen.getByRole("searchbox", {name:"Name or reference"});
    fireEvent.change(input, {target:{value:"second participant"}});
    expect(screen.queryByText(id)).toBeNull();
    expect(screen.getByText(second)).toBeInTheDocument();
    fireEvent.change(input, {target:{value:id}});
    expect(screen.getByText(id)).toBeInTheDocument();
    expect(screen.queryByText(second)).toBeNull();
    fireEvent.change(input, {target:{value:"synthetic phone"}});
    expect(screen.getByText("No matching applications")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Clear search"}));
    expect(input).toHaveFocus();
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(session.getOrganizerRegistrations.mock.calls).toEqual([[{}]]);
  });

  it("retains inert rows only during same-scope reads and removes them on a failed verification", async () => {
    const {session} = setup([record]);
    await screen.findByText(id);
    let finish;
    session.getMyRegistrations.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    fireEvent.click(screen.getByRole("button",{name:"Refresh"}));
    expect(screen.getByText(record.event_title)).toBeVisible();
    expect(screen.getByText(record.event_title).closest(".registration-list")).toHaveAttribute("inert");
    expect(screen.getByRole("button",{name:"View"})).toBeDisabled();
    await act(async () => finish([{...record, created_by_user_id:"other"}]));
    expect(screen.queryByText(id)).toBeNull();
    expect(screen.queryByText(record.event_title)).toBeNull();
    expect(screen.getByText(/registration response could not be verified/)).toBeVisible();
  });
});

it("opens the guest lookup only after an explicit sign out", async () => {
  const {navigate, runtime} = setup([]);
  expect(await screen.findByText("No applications yet")).toBeVisible();
  fireEvent.click(screen.getByText("Find a guest application"));
  expect(runtime.logout).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Log out and continue"}));
  expect(runtime.logout).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledWith("operations",{booking:"1"});
  expect(runtime.logout.mock.invocationCallOrder[0]).toBeLessThan(navigate.mock.invocationCallOrder[0]);
});

it("uses the same confirmed label for staff, the status filter and the booking details", async () => {
  setup([{...record, status:"approved", can_cancel:false}], {organizer:true});
  const card = await screen.findByRole("article");
  expect(within(card).getByText("Confirmed")).toBeVisible();
  expect(screen.getByRole("option", {name:"Confirmed"})).toHaveValue("approved");
  expect(screen.queryByText("Find a guest application")).toBeNull();
  expect(screen.queryByText(/Only applications returned/)).toBeNull();
});

it("never shows a previous queue rank for a current hold on the detail response", () => {
  render(<BookingSummary record={{...record,status:"waiting",waitlist_position:2}} booking="offered"
    offer={{state:"offered", registration_id:id, expires_at:"2099-12-02T13:00:00Z"}}/>);
  expect(screen.getByText("Place on hold")).toBeVisible();
  expect(screen.queryByText(/Waiting list position/)).toBeNull();
});
