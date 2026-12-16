export async function payloadFingerprint(request) { const bytes = new TextEncoder().encode(JSON.stringify(request)); return [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(b=>b.toString(16).padStart(2,"0")).join(""); }
import { openDB } from "idb";
import { uploadFileProblem } from "../phase2-api.js";
import { validateRegistrationOptions } from "./options.js";

export const OFFLINE_DB_VERSION = 2;
export const OFFLINE_STATES = [
  "draft",
  "pending_sync",
  "syncing",
  "synced",
  "failed",
  "needs_review",
  "reviewed",
];
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_ID = /^[A-Za-z0-9_-]{21}$/;
const allowedFields = [
  "first_name",
  "last_name",
  "gender",
  "age_group_code",
  "date_of_birth", // Preserve existing immutable draft/batch fingerprints; never transform legacy requests.
  "phone",
  "address",
  "national_id",
  "income_band_code",
  "marriage_status",
  "medical_record",
  "file_ids",
];
export class LocalStoreError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const requireActor = (actor) => {
  if (
    !actor ||
    typeof actor.id !== "string" ||
    !["organizer", "leader"].includes(actor.role)
  )
    throw new LocalStoreError("offline_identity_required");
  return actor.id;
};
const requireUUID = (value) => {
  if (!UUID.test(value) || value !== value.toLowerCase())
    throw new LocalStoreError("offline_invalid_reference");
};
const keyFor = (actor, id) => `${actor}:${id}`;
const attemptedDocument = row => row.documents?.some(doc => doc.state === "unknown");
const settled = row => (row?.receipt?.outcome === "accepted" && row.state === "synced") ||
  (["duplicate", "rejected"].includes(row?.receipt?.outcome) && row.state === "reviewed" && Number.isFinite(row.reviewed_at));
const requestFor = (batchId, rows) => ({
  contract_version: "rose.offline-sync.v2", batch_id: batchId,
  items: rows.map(row => ({client_submission_id: row.client_submission_id, application: row.application})),
});
// Reserve the complete wire envelope before any document leaves this device.
// Server file references are 26 ASCII characters (ULID).
export function selectBatchRows(rows, eventId) {
  const selected = [], projected = [];
  for (const row of rows.filter(row => row.event_public_id === eventId &&
    row.state === "pending_sync" && !row.batch_id)
    .sort((a, b) => a.client_submission_id.localeCompare(b.client_submission_id))) {
    const application = {...row.application};
    if (row.documents?.some(doc => !doc.reference))
      application.file_ids = [...(application.file_ids ?? []), ...row.documents.map(doc => doc.reference?.id ?? "0".repeat(26))];
    projected.push({...row, application});
    if (new TextEncoder().encode(JSON.stringify(requestFor("0".repeat(36), projected))).length > 128 * 1024) {
      if (!selected.length) throw new LocalStoreError("offline_envelope_too_large");
      break;
    }
    selected.push(row);
    if (selected.length === 25) break;
  }
  return selected;
}
async function removeDraft(transaction, row) {
  for (const doc of row.documents ?? [])
    await transaction.objectStore("documentBytes").delete(keyFor(row.key, doc.operation_id));
  await transaction.objectStore("drafts").delete(row.key);
}
async function prepareDocument({ operation_id, file }) {
  requireUUID(operation_id);
  if (uploadFileProblem(file, "supporting_document") || file.name.length > 160 || /[\\/\u0000-\u001f]/.test(file.name))
    throw new LocalStoreError("offline_document_invalid");
  const bytes = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new LocalStoreError("offline_readback_failed"));
    reader.readAsArrayBuffer(file);
  });
  if (bytes.byteLength !== file.size) throw new LocalStoreError("offline_readback_failed");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return { bytes, metadata: { operation_id, name: file.name, mime_type: file.type, size: file.size,
    sha256: Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join(""), state: "local" } };
}

async function writeDocuments(database, change) {
  const tx = database.transaction(["drafts", "documentBytes", "events"], "readwrite");
  tx.done.catch(() => {}); // A request may reject before the transaction settles.
  try {
    await change(tx.objectStore("drafts"), tx.objectStore("documentBytes"), tx.objectStore("events"));
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* already aborted by a failed request */ }
    await tx.done.catch(() => {});
    return safeFailure(error);
  }
}
const safeFailure = (error) => {
  throw error instanceof LocalStoreError
    ? error
    : new LocalStoreError(
        error?.name === "QuotaExceededError"
          ? "offline_storage_full"
          : "offline_storage_unavailable",
      );
};
const applicationCopy = (input) => {
  const copy = Object.fromEntries(
    allowedFields
      .filter((key) => Object.hasOwn(input, key))
      .map((key) => [key, input[key]]),
  );
  if (
    Object.values(copy).some(
      (value) => value !== null && !["string", "object"].includes(typeof value),
    )
  )
    throw new LocalStoreError("offline_invalid_application");
  if (
    copy.file_ids &&
    (!Array.isArray(copy.file_ids) ||
      copy.file_ids.length > 3 ||
      copy.file_ids.some((id) => typeof id !== "string"))
  )
    throw new LocalStoreError("offline_invalid_application");
  return structuredClone(copy);
};

// Match the server-issued time of the one recorded group, never participant data.
// An unrelated rejection, another event or a later take must not opt into correction.
const identityRefusal = item => item?.outcome === "rejected" && item.code === "IDENTITY_CONFLICT" &&
  !item.registration_id && item.conflict_fields?.length > 0;
export function recordingSources(rows, actor, user) {
  if (actor?.role !== "leader" || user?.id !== actor.id || user.username !== "leader1") return [];
  const scope = rows.filter(row => row.synthetic_only === true && row.actor_id === actor.id &&
    row.actor_role === actor.role && row.event_public_id === "nu26_5f4182417579f5e0" &&
    !row.sample_group && !row.retry_of && row.batch_id);
  const anchor = scope.find(row => identityRefusal(row.receipt) &&
    row.receipt.recorded_at?.startsWith("2026-12-16T14:26:59."));
  if (!anchor) return [];
  const group = scope.filter(row => row.batch_id === anchor.batch_id);
  return group.length === 3 ? group.filter(row => identityRefusal(row.receipt) &&
    row.receipt.client_submission_id === row.client_submission_id && row.state === "failed" && !row.retry_id) : [];
}

/** Actor partitioning is a UI boundary, not encryption or protection from device access. */
export function createOfflineStore({
  name = "rose-pulse-offline-v1",
  now = () => Date.now(),
  uuid = () => crypto.randomUUID(),
} = {}) {
  let opening;
  function db() {
    if (opening) return opening;
    let reportBlocked;
    const blocked = new Promise((_, reject) => { reportBlocked = reject; });
    const connection = openDB(name, OFFLINE_DB_VERSION, {
      upgrade(database) {
        for (const store of ["events", "drafts", "batches", "documentBytes"]) {
          if (database.objectStoreNames.contains(store)) continue;
          const table = database.createObjectStore(store, { keyPath: "key" });
          table.createIndex("actor_id", "actor_id");
        }
      },
      blocked() {
        reportBlocked(new LocalStoreError("offline_upgrade_blocked"));
      },
      blocking(_current, _next, event) {
        event.target.close();
        opening = undefined;
      },
    });
    opening = Promise.race([connection, blocked]);
    // The browser continues its upgrade after the older tab closes.
    connection.then(database => { opening = Promise.resolve(database); }, () => { opening = undefined; });
    return opening;
  }
  async function getOwned(store, actor, id) {
    const actorId = requireActor(actor);
    const row = await (await db()).get(store, keyFor(actorId, id));
    if (!row || row.actor_id !== actorId)
      throw new LocalStoreError("offline_record_unavailable");
    return row;
  }
  async function saveReadback(store, row) {
    const database = await db();
    await database.put(store, row);
    const read = await database.get(store, row.key);
    if (!read || JSON.stringify(read) !== JSON.stringify(row))
      throw new LocalStoreError("offline_readback_failed");
    return read;
  }
  const api = {
    async saveEvent(actor, event, { verifiedOnline = false, options } = {}) {
      try {
        const actorId = requireActor(actor);
        if (
          !verifiedOnline ||
          !PUBLIC_ID.test(event?.public_id) ||
          !Number.isSafeInteger(event.id)
        )
          throw new LocalStoreError("offline_online_verification_required");
        const publicEvent = Object.fromEntries(
          [
            "id",
            "public_id",
            "title",
            "overview",
            "location",
            "start_time",
            "end_time",
            "status",
            "online_quota",
            "offline_quota",
          ].map((key) => [key, event[key]]),
        );
        const timestamp = now();
        const optionSnapshot = options === undefined ? {} : {
          registration_options: { version: 1, fetched_at: timestamp, ...validateRegistrationOptions(options) },
        };
        return await saveReadback("events", {
          key: keyFor(actorId, event.public_id),
          actor_id: actorId,
          event: publicEvent,
          updated_at: timestamp,
          downloaded_at: timestamp,
          ...optionSnapshot,
        });
      } catch (error) {
        return safeFailure(error);
      }
    },
    async events(actor) {
      try {
        return await (
          await db()
        ).getAllFromIndex("events", "actor_id", requireActor(actor));
      } catch (error) {
        return safeFailure(error);
      }
    },
    async drafts(actor) {
      try {
        return (
          await (
            await db()
          ).getAllFromIndex("drafts", "actor_id", requireActor(actor))
        ).sort((a, b) => b.created_at - a.created_at);
      } catch (error) {
        return safeFailure(error);
      }
    },
    // A refused submission is immutable. Keep it and its file bytes for review.
    // Link one correction per source in the same transaction as the new uploads.
    async prepareRecordingRetry(actor, user, batchId, receipt) {
      const actorId = requireActor(actor);
      const batch = await api.batch(actor, batchId);
      const sources = recordingSources(batch.items, actor, user);
      if (!sources.length || batch.state !== "synced" || receipt.actor_id !== actorId ||
          receipt.event_public_id !== batch.event_public_id || receipt.batch_id !== batchId)
        throw new LocalStoreError("offline_record_locked");
      const ids = [];
      await writeDocuments(await db(), async (drafts, blobs) => {
        for (const source of sources) {
          const original = await drafts.get(source.key);
          const sourceId = source.client_submission_id;
          const server = receipt.items.find(item => item.client_submission_id === sourceId);
          const item = batch.request.items.find(row => row.client_submission_id === sourceId);
          if (!identityRefusal(server) || server.recorded_at !== source.receipt.recorded_at ||
              original?.retry_id || original?.state !== "failed" || original.batch_id !== batchId ||
              JSON.stringify(original.application) !== JSON.stringify(item?.application))
            throw new LocalStoreError("offline_record_locked");
          const id = uuid();
          const key = keyFor(actorId, id);
          const application = applicationCopy(original.application);
          application.national_id = "DEMO-" + sourceId;
          const documents = [];
          const fileIds = application.file_ids ?? [];
          if (fileIds.length !== (original.documents?.length ?? 0))
            throw new LocalStoreError("offline_document_invalid");
          for (const doc of original.documents ?? []) {
            const saved = await blobs.get(keyFor(original.key, doc.operation_id));
            if (!doc.reference?.id || !fileIds.includes(doc.reference.id) ||
                saved?.actor_id !== actorId || saved.bytes?.byteLength !== doc.size)
              throw new LocalStoreError("offline_document_invalid");
            const operation_id = uuid();
            await blobs.add({ key: keyFor(key, operation_id), actor_id: actorId, bytes: saved.bytes });
            documents.push({ operation_id, name: doc.name, mime_type: doc.mime_type,
              size: doc.size, sha256: doc.sha256, state: "local" });
          }
          delete application.file_ids;
          await drafts.add({ ...original, key, application, documents, client_submission_id: id,
            retry_of: sourceId, updated_at: now(), state: "pending_sync", batch_id: null,
            receipt: null, reason_code: null, reviewed_at: null });
          await drafts.put({ ...original, retry_id: id });
          ids.push(id);
        }
      });
      return ids;
    },
    // One transaction also guards against two tabs preparing the same group.
    async queueSampleGroup(actor, eventId, applications, file) {
      const actorId = requireActor(actor);
      if (actor.role !== "leader" || applications.length !== 3)
        throw new LocalStoreError("offline_synthetic_required");
      const attachment = await prepareDocument({ operation_id: uuid(), file });
      const group = uuid();
      await writeDocuments(await db(), async (drafts, blobs, events) => {
        if (!await events.getKey(keyFor(actorId, eventId)))
          throw new LocalStoreError("offline_record_unavailable");
        const rows = await drafts.index("actor_id").getAll(actorId);
        if (rows.some(row => row.event_public_id === eventId && !row.receipt)) return;
        const timestamp = now();
        for (const [index, application] of applications.entries()) {
          const id = uuid();
          const key = keyFor(actorId, id);
          if (!index) await blobs.add({
            key: keyFor(key, attachment.metadata.operation_id), actor_id: actorId, bytes: attachment.bytes,
          });
          await drafts.add({
            key, actor_id: actorId, actor_role: actor.role, schema_version: "rose.offline-draft.v1",
            event_public_id: eventId, client_submission_id: id, application: applicationCopy(application),
            documents: index === 0 ? [attachment.metadata] : [], state: "pending_sync",
            batch_id: null, reason_code: null, receipt: null, sample_group: group,
            created_at: timestamp, updated_at: timestamp, expires_at: timestamp + 7 * 86400000,
            synthetic_only: true,
          });
        }
      });
    },
    async saveDraft(
      actor,
      {
        event_public_id,
        application,
        documents,
        client_submission_id,
        syntheticConfirmed,
        retentionDays = 7,
      },
    ) {
      try {
        const actorId = requireActor(actor);
        if (!syntheticConfirmed || ![1, 7].includes(retentionDays))
          throw new LocalStoreError("offline_synthetic_required");
        const id = client_submission_id || uuid();
        requireUUID(id);
        const payload = applicationCopy(application);
        const selected = documents ?? [];
        if (selected.length + (payload.file_ids?.length || 0) > 3 ||
            new Set(selected.map(doc => doc.operation_id)).size !== selected.length)
          throw new LocalStoreError("offline_document_invalid");
        const prepared = await Promise.all(selected.map(prepareDocument));
        const key = keyFor(actorId, id);
        await writeDocuments(await db(), async (drafts, blobs, events) => {
          if (!await events.getKey(keyFor(actorId, event_public_id)))
            throw new LocalStoreError("offline_record_unavailable");
          const existing = await drafts.get(key);
          if (existing && (existing.state !== "draft" || existing.batch_id || existing.event_public_id !== event_public_id))
            throw new LocalStoreError("offline_record_locked");
          const metadata = documents === undefined ? existing?.documents ?? [] : prepared.map(row => row.metadata);
          if (documents !== undefined) {
            for (const doc of existing?.documents ?? []) await blobs.delete(keyFor(key, doc.operation_id));
            for (const doc of prepared) await blobs.put({
              key: keyFor(key, doc.metadata.operation_id), actor_id: actorId, bytes: doc.bytes,
            });
          }
          const timestamp = now();
          await drafts.put({
            key,
            actor_id: actorId,
            actor_role: actor.role,
            schema_version: "rose.offline-draft.v1",
            event_public_id,
            client_submission_id: id,
            application: payload,
            documents: metadata,
            state: "draft",
            batch_id: null,
            reason_code: null,
            receipt: null,
            created_at: existing?.created_at ?? timestamp,
            updated_at: timestamp,
            expires_at:
              existing?.expires_at ?? timestamp + retentionDays * 86400000,
            synthetic_only: true,
          });
        });
        return await getOwned("drafts", actor, id);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async replaceRejectedDocument(actor, draftId, rejectedId, file) {
      const actorId = requireActor(actor);
      const key = keyFor(actorId, draftId);
      const replacement = await prepareDocument({ operation_id: uuid(), file });
      await writeDocuments(await db(), async (drafts, blobs) => {
        const draft = await drafts.get(key);
        const index = draft?.documents?.findIndex(doc => doc.operation_id === rejectedId && doc.state === "rejected");
        if (draft?.state !== "pending_sync" || draft.batch_id || !(index >= 0))
          throw new LocalStoreError("offline_record_locked");
        await blobs.delete(keyFor(key, rejectedId));
        await blobs.put({ key: keyFor(key, replacement.metadata.operation_id), actor_id: actorId, bytes: replacement.bytes });
        draft.documents[index] = replacement.metadata;
        draft.updated_at = now();
        await drafts.put(draft);
      });
    },
    async documentBytes(actor, draftId, operationId) {
      const key = keyFor(keyFor(requireActor(actor), draftId), operationId);
      const row = await (await db()).get("documentBytes", key);
      if (!row || row.actor_id !== actor.id) throw new LocalStoreError("offline_record_unavailable");
      return row.bytes;
    },
    async updateDocument(actor, draftId, operationId, state, reference = null) {
      try {
        const key = keyFor(requireActor(actor), draftId);
        const tx = (await db()).transaction("drafts", "readwrite");
        const draft = await tx.store.get(key);
        const doc = draft?.documents?.find(item => item.operation_id === operationId);
        if (!doc || draft.state !== "pending_sync" || draft.batch_id)
          throw new LocalStoreError("offline_record_locked");
        if (!doc.reference) {
          Object.assign(doc, { state, reference });
          if (draft.documents.every(item => item.reference)) {
            draft.application.file_ids = [...(draft.application.file_ids ?? []), ...draft.documents.map(item => item.reference.id)];
          }
          await tx.store.put(draft);
        }
        await tx.done;
      } catch (error) {
        return safeFailure(error);
      }
    },
    async queue(actor, id) {
      try {
        const tx = (await db()).transaction("drafts", "readwrite");
        const row = await tx.store.get(keyFor(requireActor(actor), id));
        if (!row) throw new LocalStoreError("offline_record_unavailable");
        if (row.state !== "draft")
          throw new LocalStoreError("offline_record_locked");
        await tx.store.put({
          ...row,
          state: "pending_sync",
          updated_at: now(),
        });
        await tx.done;
        return await getOwned("drafts", actor, id);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async prepareBatch(actor, eventId, selectedIds) {
      try {
        const actorId = requireActor(actor);
        const database = await db();
        const candidates = (await database.getAllFromIndex("drafts", "actor_id", actorId))
          .filter(row => (!selectedIds || selectedIds.includes(row.client_submission_id)) &&
            (row.documents ?? []).every(doc => doc.reference));
        const entries = selectBatchRows(candidates, eventId);
        if (!entries.length) {
          throw new LocalStoreError("offline_no_pending");
        }
        const batchId = uuid();
        requireUUID(batchId);
        const request = requestFor(batchId, entries);
        const fingerprint = await payloadFingerprint(request);
        const transaction = database.transaction(["drafts","batches"],"readwrite");
        for (const row of entries) {
          const fresh = await transaction.objectStore("drafts").get(row.key);
          if (!fresh || fresh.state !== "pending_sync" || fresh.batch_id || JSON.stringify(fresh.application)!==JSON.stringify(row.application)) { transaction.abort(); throw new LocalStoreError("offline_record_locked"); }
        }
        const timestamp = now();
        const batch = {
          payload_fingerprint: fingerprint,
          schema_version: "rose.offline-batch.v1",
          key: keyFor(actorId, batchId),
          actor_id: actorId,
          event_public_id: eventId,
          batch_id: batchId,
          client_submission_ids: entries.map((row) => row.client_submission_id),
          state: "syncing",
          created_at: timestamp,
          updated_at: timestamp,
          expires_at: Math.max(...entries.map((row) => row.expires_at)),
          request,
        };
        for (const row of entries)
          await transaction.objectStore("drafts").put({
            ...row,
            batch_id: batchId,
            state: "syncing",
            updated_at: timestamp,
          });
        await transaction.objectStore("batches").put(batch);
        await transaction.done;
        return await api.batch(actor, batchId);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async batch(actor, id) {
      try {
        requireUUID(id);
        let batch = await getOwned("batches", actor, id);
        const fingerprint = await payloadFingerprint(batch.request);
        if (!batch.payload_fingerprint) {
          // Add local integrity metadata to retained v1 batches without changing wire IDs/payload.
          batch = await saveReadback("batches", {...batch,payload_fingerprint:fingerprint,schema_version:"rose.offline-batch.v1",updated_at:now()});
        }
        if (batch.payload_fingerprint !== fingerprint) throw new LocalStoreError("offline_payload_conflict");
        const items = await Promise.all(
          batch.client_submission_ids.map((submission) =>
            getOwned("drafts", actor, submission),
          ),
        );
        return { ...batch, items };
      } catch (error) {
        return safeFailure(error);
      }
    },
    async batches(actor) {
      try {
        return await (
          await db()
        ).getAllFromIndex("batches", "actor_id", requireActor(actor));
      } catch (error) {
        return safeFailure(error);
      }
    },
    async markUnknown(actor, id, reason = "unknown_needs_reconcile") {
      try {
        const batch = await api.batch(actor, id);
        const transaction = (await db()).transaction(
          ["drafts", "batches"],
          "readwrite",
        );
        const timestamp = now();
        for (const item of batch.items)
          if (item.state !== "synced")
            await transaction.objectStore("drafts").put({
              ...item,
              state: "needs_review",
              reason_code: reason,
              updated_at: timestamp,
            });
        const { items, ...saved } = batch;
        await transaction.objectStore("batches").put({
          ...saved,
          state: "needs_review",
          reason_code: reason,
          updated_at: timestamp,
        });
        await transaction.done;
      } catch (error) {
        return safeFailure(error);
      }
    },
    async markReconciledMissing(actor, id) {
      const batch = await api.batch(actor, id);
      const { items, ...saved } = batch;
      await api.markUnknown(actor, id);
      return saveReadback("batches", {
        ...saved,
        state: "needs_review",
        reconcile_status: "not_found",
        updated_at: now(),
      });
    },
    async markReplayStarted(actor, id) {
      const batch = await api.batch(actor, id);
      if (
        batch.state !== "needs_review" ||
        batch.reconcile_status !== "not_found"
      )
        throw new LocalStoreError("offline_record_locked");
      const transaction = (await db()).transaction(
        ["drafts", "batches"],
        "readwrite",
      );
      const timestamp = now();
      for (const item of batch.items)
        await transaction
          .objectStore("drafts")
          .put({ ...item, state: "syncing", updated_at: timestamp });
      const { items, ...saved } = batch;
      await transaction
        .objectStore("batches")
        .put({
          ...saved,
          state: "syncing",
          reconcile_status: null,
          updated_at: timestamp,
        });
      await transaction.done;
    },
    async recover(actor) {
      try {
        const batches = await api.batches(actor);
        for (const batch of batches.filter((row) => row.state === "syncing"))
          await api.markUnknown(actor, batch.batch_id);
        return await api.drafts(actor);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async applyReceipts(actor, id, receipts) {
      try {
        const batch = await api.batch(actor, id);
        if (
          !Array.isArray(receipts) ||
          receipts.length !== batch.items.length ||
          new Set(receipts.map((row) => row.client_submission_id)).size !==
            receipts.length ||
          receipts.some(
            (row) =>
              !batch.client_submission_ids.includes(row.client_submission_id) ||
              !["accepted", "rejected", "duplicate"].includes(row.outcome),
          )
        )
          throw new LocalStoreError("offline_invalid_receipt");
        const transaction = (await db()).transaction(
          ["drafts", "batches"],
          "readwrite",
        );
        const timestamp = now();
        for (const item of batch.items) {
          const receipt = receipts.find(
            (row) => row.client_submission_id === item.client_submission_id,
          );
          await transaction.objectStore("drafts").put({
            ...item,
            state:
              receipt.outcome === "accepted"
                ? "synced"
                : receipt.outcome === "duplicate"
                  ? "needs_review"
                  : "failed",
            receipt: structuredClone(receipt),
            reviewed_at: null,
            reason_code: receipt.code ?? null,
            updated_at: timestamp,
          });
        }
        const { items, ...saved } = batch;
        await transaction
          .objectStore("batches")
          .put({ ...saved, state: "synced", updated_at: timestamp });
        await transaction.done;
        return await api.drafts(actor);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async reviewReceipt(actor, id) {
      const tx = (await db()).transaction("drafts", "readwrite");
      const row = await tx.store.get(keyFor(requireActor(actor), id));
      if (!["duplicate", "rejected"].includes(row?.receipt?.outcome))
        throw new LocalStoreError("offline_record_unavailable");
      await tx.store.put({...row, state: "reviewed", reviewed_at: now()});
      await tx.done;
    },
    async deleteDraft(actor, id) {
      try {
        const key = keyFor(requireActor(actor), id);
        const tx = (await db()).transaction(["drafts","documentBytes"], "readwrite");
        const row = await tx.objectStore("drafts").get(key);
        if (!row) throw new LocalStoreError("offline_record_unavailable");
        if (row.batch_id || attemptedDocument(row) || !["draft", "pending_sync"].includes(row.state))
          throw new LocalStoreError("offline_reconcile_before_delete");
        await removeDraft(tx, row);
        await tx.done;
      } catch (error) {
        return safeFailure(error);
      }
    },
    async deleteActor(actor, { confirmed = false } = {}) {
      try {
        const actorId = requireActor(actor);
        if (!confirmed)
          throw new LocalStoreError("offline_delete_confirmation");
        const transaction = (await db()).transaction(
          ["drafts", "events", "batches", "documentBytes"],
          "readwrite",
        );
        const owned = store => transaction.objectStore(store).index("actor_id").getAll(actorId);
        const batches = await owned("batches");
        const drafts = await owned("drafts");
        const byId = new Map(drafts.map(row => [row.client_submission_id, row]));
        const completed = new Set(batches.filter(batch => batch.state === "synced" &&
          batch.client_submission_ids.every(id => settled(byId.get(id)))).map(batch => batch.batch_id));
        const keepEvents = new Set();
        let removed = 0;
        for (const row of drafts) {
          if (completed.has(row.batch_id)) {
            await removeDraft(transaction, row);
            removed++;
          } else {
            keepEvents.add(row.event_public_id);
          }
        }
        for (const batch of batches) {
          if (completed.has(batch.batch_id)) await transaction.objectStore("batches").delete(batch.key);
          else keepEvents.add(batch.event_public_id);
        }
        for (const row of await owned("events"))
          if (!keepEvents.has(row.event.public_id)) await transaction.objectStore("events").delete(row.key);
        await transaction.done;
        return removed;
      } catch (error) {
        return safeFailure(error);
      }
    },
    async purgeExpired(actor) {
      try {
        const actorId = requireActor(actor);
        const transaction = (await db()).transaction(
          ["drafts", "batches", "documentBytes"],
          "readwrite",
        );
        const owned = store => transaction.objectStore(store).index("actor_id").getAll(actorId);
        const entries = await owned("drafts");
        const batches = await owned("batches");
        const timestamp = now();
        const byId = new Map(entries.map(row => [row.client_submission_id, row]));
        const expiredBatches = new Set(
          batches
            .filter((batch) => batch.state === "synced" && batch.expires_at <= timestamp &&
              batch.client_submission_ids.every(id => settled(byId.get(id)) && byId.get(id).expires_at <= timestamp))
            .map((batch) => batch.batch_id),
        );
        let count = 0;
        for (const item of entries) {
          if (expiredBatches.has(item.batch_id) ||
              (!item.batch_id && item.state === "draft" && item.expires_at <= timestamp && !attemptedDocument(item))) {
            await removeDraft(transaction, item);
            count++;
          }
        }
        for (const batch of batches)
          if (expiredBatches.has(batch.batch_id))
            await transaction.objectStore("batches").delete(batch.key);
        await transaction.done;
        return count;
      } catch (error) {
        return safeFailure(error);
      }
    },
    async close() {
      if (opening) (await opening).close();
      opening = undefined;
    },
  };
  return api;
}
