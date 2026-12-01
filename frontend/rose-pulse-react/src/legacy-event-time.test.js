import { expect, it } from "vitest";
import { editEventPayload } from "../../live/edit-event.mjs";
import { legacyEventFormValues, legacyEventControllerValues } from "./legacy-event-time.js";

const event = {
  timezone: "Asia/Kathmandu", title:"First", start_time:"2027-04-02T23:55:46.123Z",
  end_time:"2027-04-03T02:10:07.946Z", online_quota:1, offline_quota:2, status:"active",
};

it("shows event-zone minutes crossing midnight and leaves the exact unchanged timestamp on the server", () => {
  const shown = legacyEventFormValues(event);
  expect(shown).toMatchObject({start_time:"2027-04-03T05:40", end_time:"2027-04-03T07:55"});
  const values = legacyEventControllerValues({...shown, title:"Changed", end_time:"2027-04-03T08:10"}, event);
  expect(editEventPayload(values, event)).toEqual({title:"Changed", end_time:"2027-04-03T02:25:00.000Z"});
});

it.each(["2027-03-14T02:30", "2027-11-07T01:30", "2027-02-30T12:15"])(
  "refuses an ambiguous or nonexistent event-zone time %s", value => {
    expect(() => legacyEventControllerValues({start_time:value}, {...event, timezone:"America/New_York"}))
      .toThrow("exists in the event timezone");
  }
);

it("keeps an unchanged time in the later occurrence of a repeated local hour", () => {
  const repeated = {...event, timezone:"America/New_York", start_time:"2027-11-07T06:30:15Z"};
  const shown = legacyEventFormValues(repeated);
  expect(shown.start_time).toBe("2027-11-07T01:30");
  expect(legacyEventControllerValues({start_time:shown.start_time}, repeated)).toEqual({});
});

it("refuses an invalid IANA timezone", () => {
  expect(() => legacyEventFormValues({...event, timezone:"Unknown/Zone"})).toThrow("timezone is unavailable");
});
