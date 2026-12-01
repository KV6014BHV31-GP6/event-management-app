import { describe, expect, it, vi } from "vitest";
import { createPhase2Api, validateBatchReceipt } from "./phase2-api.js";
const id = "01K00000000000000000000001";
const actor = { id, role: "leader" };
const eventId = "ABCDEFGHIJKLMNOPQRSTU";
const submission = "12345678-1234-4234-8234-123456789abc";
const batchId = "12345678-1234-4234-8234-123456789abd";
const at = "2026-11-02T00:00:00Z";
const purpose = "supporting_document";
const reference = {
  id,
  name: "synthetic.pdf",
  size: 3,
  mime_type: "application/pdf",
  purpose,
  url: `/api/v2/files/${id}/content`,
};
const request = {
  contract_version: "rose.offline-sync.v2",
  batch_id: batchId,
  items: [
    {
      client_submission_id: submission,
      application: { first_name: "Synthetic", address: null },
    },
  ],
};
const response = () => ({
  contract_version: request.contract_version,
  batch_id: batchId,
  event_public_id: eventId,
  actor_id: id,
  recorded_at: at,
  items: [
    {
      client_submission_id: submission,
      outcome: "accepted",
      code: "RECORDED",
      registration_id: id,
      registration_status_at_recording: "pending",
      recorded_at: at,
    },
  ],
});
describe("admitted Phase2 API boundary", () => {
  it("reconciles a lost upload response with a single authenticated receipt read", async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new Error("lost response"))
      .mockResolvedValueOnce(Response.json({ ...reference, private_metadata: "excluded" }));
    const api = createPhase2Api({ fetchImpl });
    const file = new File(["pdf"], reference.name, { type: reference.mime_type });
    await expect(api.uploadFile(file, purpose, "synthetic-token", { operationId: submission }))
      .rejects.toMatchObject({ kind: "network" });
    await expect(api.getUploadReceipt(submission, purpose, "synthetic-token")).resolves.toEqual(reference);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenNthCalledWith(1, "/api/v2/files", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "X-Upload-Operation-Id": submission }),
    }));
    expect(fetchImpl).toHaveBeenNthCalledWith(2, `/api/v2/files/receipts/${submission}`, expect.objectContaining({
      method: "GET",
      headers: expect.objectContaining({ Authorization: "Bearer synthetic-token" }),
      cache: "no-store",
    }));
  });
  it("preserves an upload operation on conflict and emits vetted rate-limit wait time", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "42" } }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "secret" } }))
      .mockResolvedValueOnce(Response.json({ ...reference, url: "/unexpected" }));
    const api = createPhase2Api({ fetchImpl });
    const file = new File(["pdf"], reference.name, { type: reference.mime_type });
    await expect(api.uploadFile(file, purpose, "synthetic-token", { operationId: submission }))
      .rejects.toMatchObject({ kind: "conflict", status: 409 });
    await expect(api.getUploadReceipt(submission, purpose, "synthetic-token"))
      .rejects.toMatchObject({ kind: "rate_limit", retryAfterSeconds: 42 });
    await expect(api.getUploadReceipt(submission, purpose, "synthetic-token"))
      .rejects.not.toHaveProperty("retryAfterSeconds");
    await expect(api.getUploadReceipt(submission, purpose, "synthetic-token"))
      .rejects.toMatchObject({ kind: "contract" });
    await expect(api.getUploadReceipt("bad-id", purpose, "synthetic-token"))
      .rejects.toMatchObject({ kind: "validation" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
  it("bounds the document body and honors caller cancellation even after headers arrive", async () => {
    vi.useFakeTimers();
    try {
      const blob = vi.fn(() => new Promise(() => {}));
      const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, blob }));
      const api = createPhase2Api({ fetchImpl, timeoutMs: 100 });
      const timed = expect(api.downloadSupportingDocument(reference, "synthetic-token"))
        .rejects.toMatchObject({ kind: "timeout" });
      await vi.advanceTimersByTimeAsync(100);
      await timed;
      expect(blob).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true);

      const controller = new AbortController();
      const cancelled = expect(api.downloadSupportingDocument(reference, "synthetic-token", {
        signal: controller.signal,
      })).rejects.toMatchObject({ kind: "aborted" });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await cancelled;
      expect(blob).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[1][1].signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("uses the member-specific endpoint and carries only authorized registration fields", async () => {
    const registration = {
      id, participant_id: id, event_id: 1, created_by_user_id: id,
      channel: "online", status: "pending", created_at: at, updated_at: at,
      event_public_id: eventId, event_title: "Synthetic event",
      event_start_time: at, event_timezone: "UTC", review_reason: "Synthetic reason",
      supporting_documents: [reference], age_group_code: "18_29", phone: "",
      national_id: "private", medical_record: "private",
    };
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(Response.json([registration]))
      .mockResolvedValueOnce(Response.json(registration));
    const api = createPhase2Api({ fetchImpl });
    const [summary] = await api.getMyRegistrations("synthetic-token");
    expect(summary).toMatchObject({ event_public_id: eventId, event_start_time: at, review_reason: "Synthetic reason" });
    expect(summary).not.toHaveProperty("phone");
    const detail = await api.getOwnedRegistrationDetail(id, "synthetic-token");
    expect(detail).toMatchObject({ phone: "", age_group_code: "18_29", supporting_documents: [reference] });
    expect(detail).not.toHaveProperty("national_id");
    expect(detail).not.toHaveProperty("medical_record");
    expect(fetchImpl.mock.calls[1][0]).toBe(`/api/v1/me/registrations/${id}`);
  });
  it("keeps optional identity guidance for rejected receipts and rejects unknown conflict field names", () => {
    const valid = response();
    const conflict = {
      ...valid.items[0], outcome: "rejected", code: "IDENTITY_CONFLICT",
      registration_id: null, registration_status_at_recording: null,
      conflict_fields: ["phone"], guidance: "Review the phone field.",
    };
    valid.items = [conflict];
    expect(validateBatchReceipt(valid, { actor, eventId, request }).items[0]).toEqual(conflict);
    conflict.conflict_fields = ["secret"];
    expect(() => validateBatchReceipt(valid, { actor, eventId, request })).toThrow("could not be verified");
  });
  it("preserves strict Create receipt IDs, nonempty fields and timestamps", async () => {
    const event = {
      id: 1,
      public_id: eventId,
      organizer_id: id,
      title: "Synthetic event",
      overview: null,
      location: "Synthetic hall",
      status: "active",
      start_time: "2027-01-01T10:00:00Z",
      end_time: "2027-01-01T11:00:00Z",
      online_quota: 1,
      offline_quota: 0,
      created_at: at,
      updated_at: at,
    };
    for (const change of [
      { id: 0 },
      { title: "" },
      { location: " " },
      { created_at: "not-a-date" },
      { updated_at: null },
    ]) {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ ...event, ...change }), {
            status: 201,
          }),
        );
      await expect(
        createPhase2Api({ fetchImpl }).createEvent(event, "synthetic-token"),
      ).rejects.toMatchObject({ kind: "contract" });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });
  it("accepts a complete attributed receipt and refuses actor/ID/status drift", () => {
    const valid = response();
    expect(
      validateBatchReceipt(valid, { actor, eventId, request }).items[0].outcome,
    ).toBe("accepted");
    for (const corrupt of [
      { ...valid, actor_id: "other" },
      { ...valid, batch_id: crypto.randomUUID() },
      { ...valid, items: [] },
      {
        ...valid,
        items: [
          { ...valid.items[0], registration_status_at_recording: "approved" },
        ],
      },
      {
        ...valid,
        items: [
          { ...valid.items[0], client_submission_id: crypto.randomUUID() },
        ],
      },
    ])
      expect(() =>
        validateBatchReceipt(corrupt, { actor, eventId, request }),
      ).toThrow("could not be verified");
  });
  it("makes one POST with the unchanged request, bearer header and no-store/no-cookie semantics", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify(response()), { status: 200 }),
      );
    const api = createPhase2Api({ fetchImpl });
    await api.submitOfflineBatch(eventId, request, "synthetic-token", actor);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [path, options] = fetchImpl.mock.calls[0];
    expect(path).toBe(`/api/v2/events/${eventId}/offline-batches`);
    expect(options).toMatchObject({
      method: "POST",
      body: JSON.stringify(request),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    expect(options.headers.Authorization).toBe("Bearer synthetic-token");
    expect(path).not.toContain("token");
  });
  it("never converts transport loss into a retry or a success receipt", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("Lost response"));
    await expect(
      createPhase2Api({ fetchImpl }).submitOfflineBatch(
        eventId,
        request,
        "synthetic",
        actor,
      ),
    ).rejects.toMatchObject({ kind: "network" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it("genuinely omits minimized fields and requires actual serverNULL in the receipt", async () => {
    const application = {
      first_name: "Synthetic",
      last_name: "Example",
      gender: "female",
      age_group_code: "18_29",
      phone: "",
      national_id: "",
    };
    const registration = {
      ...application,
      id,
      participant_id: id,
      event_id: 1,
      created_by_user_id: null,
      channel: "online",
      status: "pending",
      address: null,
      income_band_code: null,
      marriage_status: null,
      medical_record: null,
      created_at: at,
      updated_at: at,
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(registration), { status: 201 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...registration, address: "" }), {
          status: 201,
        }),
      );
    const api = createPhase2Api({ fetchImpl });
    await api.registerGuestForEvent(eventId, application, 1);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    for (const field of [
      "address",
      "income_band_code",
      "marriage_status",
      "medical_record",
    ])
      expect(Object.hasOwn(body, field)).toBe(false);
    await expect(
      api.registerGuestForEvent(eventId, application, 1),
    ).rejects.toMatchObject({ kind: "contract" });
  });
});
