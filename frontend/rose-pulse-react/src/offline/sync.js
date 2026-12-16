import { selectBatchRows } from "./queue.js";

/** Manual-only coordinator. Every send/reconcile starts with fresh server identity. */
export function createManualSync({
  store,
  api,
  verifyIdentity,
  blockAuth = () => {},
}) {
  let busy = false;
  const guarded = async (operation) => {
    if (busy) throw new Error("A manual sync action is already in progress.");
    busy = true;
    try {
      return await operation();
    } finally {
      busy = false;
    }
  };
  async function record(actor, batch, receipt) {
    await store.applyReceipts(actor, batch.batch_id, receipt.items);
    return { state: "recorded", receipt };
  }
  async function unknown(actor, batch, error) {
    blockAuth(error.status);
    await store.markUnknown(
      actor,
      batch.batch_id,
      [401, 403].includes(error.status)
        ? "authentication_blocked"
        : "unknown_needs_reconcile",
    );
    throw error;
  }
  async function uploadDocuments(verified, eventId, drafts, onDocumentState) {
    const { actor, token } = verified;
    let firstFailure;
    for (const draft of drafts) {
      for (const document of draft.documents ?? []) {
        if (document.reference) continue;
        if (document.state === "rejected") {
          firstFailure ??= new Error("Replace refused files before syncing those drafts again.");
          continue;
        }
        const draftId = draft.client_submission_id;
        const operationId = document.operation_id;
        const request = { draftId, document };
        // UI progress is advisory. It must never change the saved operation or its outcome.
        const report = state => {
          try { onDocumentState?.(operationId, state); } catch { /* A detached view cannot interrupt sync. */ }
        };
        let attempted = document.state !== "local";
        let reference;
        try {
          if (document.state !== "local") {
            try {
              report("checking");
              reference = await api.offlineDocument(eventId, request, token, actor);
            } catch (error) {
              if (error.status !== 404) throw error;
            }
          }
          if (!reference) {
            report("preparing");
            const bytes = await store.documentBytes(actor, draftId, operationId);
            await store.updateDocument(actor, draftId, operationId, "unknown");
            attempted = true;
            report("uploading");
            reference = await api.offlineDocument(eventId, { ...request, bytes }, token, actor);
          }
          await store.updateDocument(actor, draftId, operationId, "uploaded", reference);
          report("uploaded");
        } catch (error) {
          if ([401, 403].includes(error.status)) {
            blockAuth(error.status);
            throw error;
          }
          if ([413, 415, 422].includes(error.status)) {
            await store.updateDocument(actor, draftId, operationId, "rejected");
            report("rejected");
          } else report(attempted ? "unknown" : "local");
          firstFailure ??= error;
          break;
        }
      }
    }
    return firstFailure;
  }
  return {
    get busy() {
      return busy;
    },
    sync(actor, eventId, { onDocumentState, submissionIds } = {}) {
      return guarded(async () => {
        const verified = await verifyIdentity(actor);
        const pending = (await store.drafts(verified.actor)).filter(row =>
          (!submissionIds || submissionIds.includes(row.client_submission_id)) &&
          row.event_public_id === eventId && row.state === "pending_sync" && !row.batch_id);
        const eligible = pending.filter(row => !row.documents?.some(doc => doc.state === "rejected"));
        const drafts = selectBatchRows(eligible, eventId);
        const documentFailure = await uploadDocuments(verified, eventId, drafts, onDocumentState) ??
          (eligible.length < pending.length ? new Error("Replace refused files before syncing those drafts again.") : null);
        let batch;
        try {
          batch = await store.prepareBatch(verified.actor, eventId, drafts.map(row => row.client_submission_id));
        } catch (error) {
          if (documentFailure && error.code === "offline_no_pending") throw documentFailure;
          throw error;
        }
        try {
          const result = await record(
            verified.actor,
            batch,
            await api.submitOfflineBatch(
              eventId,
              batch.request,
              verified.token,
              verified.actor,
            ),
          );
          return { ...result, documentFailure: documentFailure?.message };
        } catch (error) {
          return unknown(actor, batch, error);
        }
      });
    },
    reconcile(actor, batchId) {
      return guarded(async () => {
        const verified = await verifyIdentity(actor);
        const batch = await store.batch(verified.actor, batchId);
        try {
          return await record(
            verified.actor,
            batch,
            await api.getOfflineBatch(
              batch.event_public_id,
              batch.request,
              verified.token,
              verified.actor,
            ),
          );
        } catch (error) {
          if (error.status === 404) {
            await store.markReconciledMissing(actor, batchId);
            return { state: "not_found" };
          }
          return unknown(actor, batch, error);
        }
      });
    },
    replayExact(actor, batchId) {
      return guarded(async () => {
        const verified = await verifyIdentity(actor);
        const batch = await store.batch(verified.actor, batchId);
        if (
          batch.state !== "needs_review" ||
          batch.reconcile_status !== "not_found"
        )
          throw new Error(
            "Reconcile this saved batch before an explicit same-ID retry.",
          );
        try {
          const receipt = await api.getOfflineBatch(
            batch.event_public_id,
            batch.request,
            verified.token,
            verified.actor,
          );
          return await record(verified.actor, batch, receipt);
        } catch (error) {
          if (error.status !== 404) return unknown(actor, batch, error);
        }
        await store.markReplayStarted(actor, batchId);
        try {
          return await record(
            verified.actor,
            batch,
            await api.submitOfflineBatch(
              batch.event_public_id,
              batch.request,
              verified.token,
              verified.actor,
            ),
          );
        } catch (error) {
          return unknown(actor, batch, error);
        }
      });
    },
  };
}
