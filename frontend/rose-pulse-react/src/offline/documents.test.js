import { expect, it, vi } from "vitest";
import { openDB } from "idb";
import { createOfflineStore } from "./queue.js";
import { createManualSync } from "./sync.js";

const actor = { id: "synthetic-staff", role: "leader" };
const event = { id: 1, public_id: "ABCDEFGHIJKLMNOPQRSTU" };
const document = label => ({
  operation_id: crypto.randomUUID(),
  file: new File(["%PDF-1.4 Synthetic " + label], label + ".pdf", { type: "application/pdf" }),
});
const input = documents => ({ event_public_id: event.public_id, documents, syntheticConfirmed: true,
  application: { first_name: "Synthetic" }, retentionDays: 1 });

it("bounds file uploads to the same 25 IDs sent in the batch", async () => {
  const store = createOfflineStore({name:crypto.randomUUID()});
  await store.saveEvent(actor,event,{verifiedOnline:true});
  for (let n = 0; n < 26; n++) {
    const draft = await store.saveDraft(actor,input([document("Synthetic" + n)]));
    await store.queue(actor,draft.client_submission_id);
  }
  const uploads = [];
  const api = {
    offlineDocument: async (_, {draftId}) => { uploads.push(draftId); return {id:"0".repeat(26)}; },
    submitOfflineBatch: async (_, request) => {
      expect(request.items.map(row => row.client_submission_id)).toEqual(uploads);
      return {items:request.items.map(({client_submission_id}) => ({client_submission_id,outcome:"accepted"}))};
    },
  };
  await createManualSync({store,api,verifyIdentity:async()=>({actor})}).sync(actor,event.public_id);
  expect(uploads).toHaveLength(25);
  expect((await store.drafts(actor)).filter(row=>!row.batch_id)).toMatchObject([{documents:[{state:"local"}]}]);
  await store.close();
});

it("preserves mixed deadlines and unreviewed bytes even for an older earliest-expiry batch", async () => {
  const name = crypto.randomUUID();
  let now = Date.now();
  const store = createOfflineStore({name, now:()=>now});
  await store.saveEvent(actor,event,{verifiedOnline:true});
  const doc = document("Long");
  const short = await store.saveDraft(actor,input([]));
  const long = await store.saveDraft(actor,{...input([doc]),retentionDays:7});
  for (const draft of [short,long]) await store.queue(actor,draft.client_submission_id);
  await store.updateDocument(actor,long.client_submission_id,doc.operation_id,"uploaded",{id:"file"});
  const batch = await store.prepareBatch(actor,event.public_id);
  await store.applyReceipts(actor,batch.batch_id,[
    {client_submission_id:short.client_submission_id,outcome:"accepted"},
    {client_submission_id:long.client_submission_id,outcome:"duplicate"},
  ]);
  const raw = await openDB(name);
  await raw.put("batches",{...await raw.get("batches",batch.key),expires_at:short.expires_at});
  raw.close();
  await store.close();
  now = short.expires_at + 1;
  expect(await store.purgeExpired(actor)).toBe(0);
  expect(await store.deleteActor(actor,{confirmed:true})).toBe(0);
  expect((await store.documentBytes(actor,long.client_submission_id,doc.operation_id)).byteLength).toBe(doc.file.size);
  await store.reviewReceipt(actor,long.client_submission_id);
  expect(await store.purgeExpired(actor)).toBe(0);
  expect((await store.batch(actor,batch.batch_id)).request).toEqual(batch.request);
  now = long.expires_at + 1;
  expect(await store.purgeExpired(actor)).toBe(2);
  await store.close();
});

it("preserves a v1 draft when an older tab blocks the file-store upgrade", async () => {
  const name = crypto.randomUUID();
  const legacy = await openDB(name, 1, { upgrade(db) {
    for (const store of ["events", "drafts", "batches"])
      db.createObjectStore(store, { keyPath: "key" }).createIndex("actor_id", "actor_id");
  }});
  const old = { key:actor.id+":old", actor_id:actor.id, state:"pending_sync", application:{ first_name:"Legacy" } };
  await legacy.put("drafts", old);
  const store = createOfflineStore({ name });
  await expect(store.drafts(actor)).rejects.toMatchObject({ code: "offline_upgrade_blocked" });
  legacy.close();
  await vi.waitFor(async () => expect(await store.drafts(actor)).toEqual([old]));
  await store.close();
});

it("replaces only the refused bytes and keeps the successful file and application ID", async () => {
  const store = createOfflineStore({ name:crypto.randomUUID() });
  await store.saveEvent(actor,event,{verifiedOnline:true});
  const a = document("A"), b = document("B");
  const { client_submission_id:id } = await store.saveDraft(actor,input([a,b]));
  await store.queue(actor,id);
  await store.updateDocument(actor,id,a.operation_id,"uploaded",{id:"server-A"});
  await store.updateDocument(actor,id,b.operation_id,"unknown");
  await expect(store.replaceRejectedDocument(actor,id,b.operation_id,document("C").file)).rejects.toThrow();
  await store.updateDocument(actor,id,b.operation_id,"rejected");
  await store.replaceRejectedDocument(actor,id,b.operation_id,document("C").file);
  const [draft] = await store.drafts(actor);
  expect(draft.client_submission_id).toBe(id);
  expect(draft.documents[0].reference.id).toBe("server-A");
  expect(draft.documents[1].name).toBe("C.pdf");
  expect(draft.documents[1].operation_id).not.toBe(b.operation_id);
  await expect(store.documentBytes(actor,id,b.operation_id)).rejects.toThrow();
  await store.updateDocument(actor,id,draft.documents[1].operation_id,"uploaded",{id:"server-C"});
  expect((await store.prepareBatch(actor,event.public_id)).request.items[0].application.file_ids).toEqual(["server-A","server-C"]);
  await store.close();
});

it("aborts both stores and reports storage full if the draft write fails after the byte writes", async () => {
  const name = crypto.randomUUID();
  const store = createOfflineStore({ name });
  await store.saveEvent(actor, event, { verifiedOnline: true });
  const original = IDBObjectStore.prototype.put;
  const fault = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (...args) {
    if (this.name === "drafts") throw new DOMException("Full", "QuotaExceededError");
    return original.apply(this, args);
  });
  await expect(store.saveDraft(actor, input([document("A")]))).rejects.toMatchObject({ code: "offline_storage_full" });
  fault.mockRestore();
  expect(await store.drafts(actor)).toHaveLength(0);
  const db = await openDB(name);
  expect(await db.count("documentBytes")).toBe(0);
  db.close();
  await store.close();
});

it("keeps account cleanup effective when a document is still being read for local save", async () => {
  const store = createOfflineStore({name: crypto.randomUUID()});
  await store.saveEvent(actor,event,{verifiedOnline:true});
  const original = FileReader.prototype.readAsArrayBuffer;
  let resume;
  vi.spyOn(FileReader.prototype,"readAsArrayBuffer").mockImplementation(function(file) {
    resume = () => original.call(this,file);
  });
  const saving = store.saveDraft(actor,input([document("A")]));
  await store.deleteActor(actor,{confirmed:true});
  resume();
  await expect(saving).rejects.toMatchObject({code:"offline_record_unavailable"});
  expect(await store.drafts(actor)).toEqual([]);
  await store.close();
});

it("retains successful and unknown uploads across reopen, then reconciles the same ID before registration", async () => {
  const name = crypto.randomUUID();
  let now = Date.now();
  let store = createOfflineStore({ name, now: () => now });
  const [a,b] = [document("A"), document("B")];
  await store.saveEvent(actor, event, { verifiedOnline: true });
  const draft = await store.saveDraft(actor, input([a,b]));
  const id = draft.client_submission_id;
  await store.queue(actor, id);
  const puts = [], reads = [];
  const api = {
    async offlineDocument(eventId, { draftId, document, bytes }, token, current) {
      expect(current.id).toBe(actor.id);
      expect([eventId, draftId]).toEqual([event.public_id, id]);
      if (bytes) {
        puts.push(document.operation_id);
        if (document.operation_id === b.operation_id) throw new Error("Lost after commit");
      } else reads.push(document.operation_id);
      return { id: "server-" + document.name };
    },
    submitOfflineBatch: vi.fn(async (_event, request) => {
      expect(request.items[0].application.file_ids).toEqual(["server-A.pdf", "server-B.pdf"]);
      return { items: [{ client_submission_id: id, outcome: "accepted", code: "RECORDED" }] };
    }),
  };
  const manual = () => createManualSync({ store, api, verifyIdentity: async () => ({ actor, token: "test" }) });
  const progress = vi.fn();
  await expect(manual().sync(actor, event.public_id, {onDocumentState:progress})).rejects.toThrow("Lost after commit");
  expect(progress.mock.calls).toEqual([
    [a.operation_id, "preparing"], [a.operation_id, "uploading"], [a.operation_id, "uploaded"],
    [b.operation_id, "preparing"], [b.operation_id, "uploading"], [b.operation_id, "unknown"],
  ]);
  expect(api.submitOfflineBatch).not.toHaveBeenCalled();
  await store.close();
  store = createOfflineStore({ name, now: () => now });
  expect((await store.drafts(actor))[0].documents.map(doc => doc.state)).toEqual(["uploaded", "unknown"]);
  expect(new TextDecoder().decode(await store.documentBytes(actor, id, b.operation_id))).toEqual("%PDF-1.4 Synthetic B");
  await expect(store.documentBytes({ ...actor, id: "other" }, id, a.operation_id)).rejects.toThrow();
  progress.mockClear();
  await manual().sync(actor, event.public_id, {onDocumentState:progress});
  expect(progress.mock.calls).toEqual([[b.operation_id, "checking"], [b.operation_id, "uploaded"]]);
  expect(puts).toEqual([a.operation_id,b.operation_id]);
  expect(reads).toEqual([b.operation_id]);
  expect((await store.drafts(actor))[0].state).toEqual("synced");
  now += 86400001;
  expect(await store.purgeExpired(actor)).toBe(1);
  await expect(store.documentBytes(actor,id,b.operation_id)).rejects.toThrow();
  await store.close();
});
