import {demoTransport} from './demo-transport.js';
import {payloadFingerprint} from './offline/queue.js';
const VERSION='rose.demo-journey.v1',PREFIX='/api/v2/operations';
const rollbackCodes=new Set(['STALE_VERSION','EVENT_CLOSED','WINDOW_CLOSED','CAPACITY_UNAVAILABLE','OFFER_EXPIRED','PENDING_ATTENDANCE','INVALID_TRANSITION','INVALID_INPUT','ALREADY_ARRIVED','RE_REVIEW_CONFIRMATION_REQUIRED']);
const applicationKey=()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');};
export function offerDecision(path) { return /^\/offers\/([^/]+)\/(accept|decline)$/.exec(path); }
export function createJourneyClient({fetchImpl=demoTransport.fetch,storage=globalThis.localStorage,keyStorage,legacyKeyStorage=globalThis.sessionStorage,timeoutMs=15000,now=Date.now,authorize,guestReference,registrationReference,guestHeaders=()=>({})}={}){
 const key=actor=>`rose.demo.synthetic.operations.${actor}`,privateKey=id=>`rose.demo.application-key.${id}`;
 function readRows(actor){try{return JSON.parse(storage.getItem(key(actor))||'[]');}catch{throw new Error('Saved operation references could not be read.');}}
 function save(actor,rows){const text=JSON.stringify(rows);storage.setItem(key(actor),text);if(storage.getItem(key(actor))!==text)throw new Error('Operation reference was not confirmed saved. Nothing was sent.');}
 // Guest recovery lives for 24 hours from original creation. Retire only the
 // credentials and form contents, keeping an unresolved operation marker.
 function records(actor) {
   const rows = readRows(actor);
   if (actor !== 'guest') return rows;
   let changed = false;
   const retireKeys = [];
   const updated = rows.map(row => {
     if (!row.anonymous_application || row.recovery_status === 'expired') return row;
     const id = row.body.operation_id;
     const expiry = Date.parse(row.created_at) + 24 * 60 * 60 * 1000;
     const secret = row.application_key || keyStorage?.getItem(privateKey(id)) || legacyKeyStorage?.getItem(privateKey(id));
     if (!Number.isFinite(expiry) || now() >= expiry || !/^[A-Za-z0-9_-]{43}$/.test(secret || '')) {
       const status = Number.isFinite(expiry) && now() < expiry ? 'unavailable' : 'expired';
       if (row.recovery_status === status) return row;
       changed = true;
       retireKeys.push(id);
       return {path: row.path, body: {operation_id: id}, anonymous_application: true,
         created_at: row.created_at, recovery_status: status};
     }
     if (!keyStorage && !row.application_key) {
       changed = true;
       retireKeys.push(id);
       return {...row, recovery_status: undefined, application_key: secret};
     }
     return row;
   });
   if (changed) {
     save(actor, updated);
     for (const id of retireKeys) {
       legacyKeyStorage?.removeItem(privateKey(id));
       keyStorage?.removeItem(privateKey(id));
     }
   }
   return updated;
 }
 function pending(actor) {
   return records(actor).map(({application_key, ...row}) => row);
 }
 function patch(actor,id,change){save(actor,records(actor).map(row=>row.body.operation_id===id?{...row,...change}:row));}
 function archive(actor,row,reason){const historyKey=key(actor)+'.refused';const rows=JSON.parse(storage.getItem(historyKey)||'[]');const archived = row.anonymous_application ? {path: row.path, body: {operation_id: row.body.operation_id}, created_at: row.created_at} : row;const text=JSON.stringify([...rows,{...archived,terminal_reason:reason}]);storage.setItem(historyKey,text);if(storage.getItem(historyKey)!==text)throw new Error('The refusal could not be saved. Keep the original reference.');save(actor,records(actor).filter(r=>r.body.operation_id!==row.body.operation_id));keyStorage?.removeItem(privateKey(row.body.operation_id));}
 function boundHeaders(actor, id, requireKey = false) {
   const row = records(actor).find(entry => entry.body.operation_id === id);
   if (!row?.anonymous_application && !requireKey) return {};
   if (!row?.anonymous_application || row.recovery_status)
     throw new Error('Private recovery is unavailable. Ask staff to verify the original operation before submitting again.');
   return {'X-Application-Key': row.application_key || keyStorage?.getItem(privateKey(id)) || legacyKeyStorage?.getItem(privateKey(id))};
 }
 async function request(path, {token, headers = {}, method = 'GET', body, signal} = {}) {
   const controller = new AbortController();
   const onCancel = () => controller.abort(new Error('Request cancelled.'));
   const interrupted = new Promise((_, reject) => {
     controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once: true});
   });
   const timer = setTimeout(() => controller.abort(new Error(method === 'GET'
     ? 'The request timed out. Try reading again.'
     : 'The request timed out. Verify the original operation before submitting again.')), timeoutMs);
   signal?.addEventListener('abort', onCancel, {once: true});
   if (signal?.aborted) onCancel();
   async function receive() {
     controller.signal.throwIfAborted();
     const response = await fetchImpl(PREFIX + path, {method, signal: controller.signal,
       headers: {Accept: 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}),
         ...guestHeaders(path), ...headers, ...(body ? {'Content-Type': 'application/json'} : {})},
       ...(body ? {body: JSON.stringify(body)} : {}), cache: 'no-store', credentials: 'omit', redirect: 'error'});
     let data;
     try { data = await response.json(); }
     catch { throw new Error('The response could not be verified. Reconcile before sending again.'); }
     if (!response.ok) {
       const error = new Error(data.detail?.message || 'The operation was refused. Read the current record.');
       error.status = response.status;
       error.code = data.detail?.code;
       error.field = typeof data.detail?.field === 'string' ? data.detail.field : undefined;
       throw error;
     }
     return data;
   }
   try { return await Promise.race([interrupted, receive()]); }
   finally { clearTimeout(timer); signal?.removeEventListener('abort', onCancel); }
 }
 function guestOffer(actor, token, path) { return actor === 'guest' && !token && offerDecision(path); }
 function requireGuestOfferScope(row, legacy = false) {
   if (!guestReference || (row.guest_registration_id !== guestReference &&
       !(legacy && row.guest_registration_id === undefined)))
     throw new Error('The saved offer request could not be verified for this booking.');
 }
 function validateReceipt(data, id, path, guestDecision) {
   const invalid = () => new Error('The operation receipt could not be verified.');
   if (data?.contract_version !== VERSION || data.operation_id !== id || data.outcome !== 'applied')
     throw invalid();
   if (path === '/events' && (data.kind !== 'event_create' || !/^[A-Za-z0-9_-]{21}$/.test(data.resource_id) ||
       data.effects?.event_public_id !== data.resource_id || data.effects?.state !== 'draft')) throw invalid();
   if (path?.endsWith('/applications')) {
     const reference = data.effects?.registration_id;
     if (data.kind !== 'application_create' || data.effects?.status !== 'pending' ||
       typeof reference !== 'string' || !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(reference) ||
       data.resource_id !== reference) throw invalid();
   }
   if (guestDecision) {
     const [, offerId, decision] = guestDecision;
     if (data.kind !== 'offer_' + decision || data.resource_id !== offerId ||
         data.effects?.registration_id !== guestReference ||
         data.effects?.status !== (decision === 'accept' ? 'approved' : 'cancelled')) throw invalid();
   }
   return data;
 }
 function finish(actor,id){save(actor,records(actor).filter(r=>r.body.operation_id!==id));keyStorage?.removeItem(privateKey(id));}
 async function receipt(actor, id, token) {
   const row = pending(actor).find(item => item.body.operation_id === id);
   const decision = guestOffer(actor, token, row?.path);
   if (decision) requireGuestOfferScope(row, true);
   try {
     const data = validateReceipt(await request('/receipts/' + id, {token, headers: boundHeaders(actor,id)}), id, row?.path, decision);
     finish(actor, id);
     return data;
   } catch (error) {
     retireAnonymous(actor,row,error);
     if (error.status === 404 && row && (!decision || row.guest_registration_id))
       patch(actor, id, {missing_receipts: Math.min(2, (row.missing_receipts || 0) + 1)});
     throw error;
   }
 }
 // Legacy rows have no local booking binding. The caller's grant must authorize the original receipt.
 async function reconcileLegacyGuestOffers(actor, token) {
   if (actor !== 'guest' || token || !guestReference)
     throw new Error('Verify this booking before checking saved offer receipts.');
   for (const row of pending(actor)) {
     if (!offerDecision(row.path) || row.guest_registration_id !== undefined) continue;
     try {
       return await receipt(actor, row.body.operation_id, token);
     } catch (error) {
       if (error.status !== 403 && error.status !== 404) throw error;
     }
   }
   throw new Error('No saved offer receipt could be verified for this booking.');
 }
 function retireAnonymous(actor, row, error) {
   if (!row?.anonymous_application || error.status !== 410 || error.code !== 'RECOVERY_EXPIRED') return;
   const id = row.body.operation_id;
   save(actor, records(actor).map(item => item.body.operation_id === id ? {
     path:item.path, body:{operation_id:id}, created_at:item.created_at, anonymous_application:true, recovery_status:'expired',
   } : item));
   keyStorage?.removeItem(privateKey(id));
   legacyKeyStorage?.removeItem(privateKey(id));
 }
 async function send(actor,row,token,body=row.body){try{const data=validateReceipt(await request(row.path,{method:'POST',token,headers:boundHeaders(actor,body.operation_id,row.anonymous_application),body}),body.operation_id,row.path,guestOffer(actor,token,row.path));finish(actor,body.operation_id);return data;}catch(error){retireAnonymous(actor,row,error);if([400,422,429].includes(error.status)||(error.status===409&&rollbackCodes.has(error.code))){archive(actor,row,error.code||String(error.status));error.terminal=true;error.refusal={operation_id:body.operation_id,path:row.path,code:error.code,fingerprint:row.fingerprint,attendance_operation_id:body.data?.attendance_operation_id};}else if(error.status===409&&error.code==='IMMUTABLE_CONFLICT')patch(actor,row.body.operation_id,{immutable_conflict:true});throw error;}}
 return {pending,refused:actor=>JSON.parse(storage.getItem(key(actor)+'.refused')||'[]'),get:(path,options={})=>authorize(token=>request(path,{...options,token})),publicGet:(path,options)=>request(path,options),publicPost:(path,body,headers)=>request(path,{method:'POST',body,headers}),
 mutate: (path, data, expectedVersion) => authorize(async (token, actor) => {
   const actorId = actor?.id || 'guest';
   const decision = guestOffer(actorId, token, path);
   if (decision && !guestReference) throw new Error('Verify this booking before responding to an offer.');
   const body = {contract_version: VERSION, operation_id: crypto.randomUUID(),
     ...(expectedVersion !== undefined ? {expected_version: expectedVersion} : {}), data};
   const fingerprint = await payloadFingerprint(body);
   const current = records(actorId);
   if (current.some(row => row.path === path || (offerDecision(path) &&
       offerDecision(row.path)?.[1] === offerDecision(path)[1])))
     throw new Error('This action has an unresolved reference. Reconcile it first.');
   const sensitive = path === '/accounts';
   const row = {path, body: sensitive ? {...body, data: {...data, password: undefined}} : body,
     fingerprint, sensitive, created_at: new Date(now()).toISOString(),
     anonymous_application: !token && path.endsWith('/applications'),
     ...(decision ? {guest_registration_id: guestReference} : {}),
     ...(token && registrationReference && offerDecision(path) ? {registration_id: registrationReference} : {})};
   if (row.anonymous_application) {
     const secret = applicationKey();
     if (keyStorage) {
       keyStorage.setItem(privateKey(body.operation_id), secret);
       if (keyStorage.getItem(privateKey(body.operation_id)) !== secret)
         throw new Error('Private application recovery key was not confirmed saved. Nothing was sent.');
     } else row.application_key = secret;
   }
   save(actorId, [...current, row]);
   return send(actorId, row, token, body);
 }),
 reconcile:id=>authorize((token,actor)=>receipt(actor?.id||'guest',id,token)),
 reconcileLegacyGuestOffers:()=>authorize((token,actor)=>reconcileLegacyGuestOffers(actor?.id||'guest',token)),
 replayExact:id=>authorize(async(token,actor)=>{const actorId=actor?.id||'guest';const row=pending(actorId).find(r=>r.body.operation_id===id);if(!row||!row.fingerprint||row.sensitive||row.immutable_conflict||(row.missing_receipts||0)<2)throw new Error('Reconcile twice before an explicit exact same-ID retry. Sensitive or immutable conflicts cannot be replayed.');if(guestOffer(actorId,token,row.path))requireGuestOfferScope(row);if(await payloadFingerprint(row.body)!==row.fingerprint)throw new Error('The saved immutable request has changed.');try{return await receipt(actorId,id,token);}catch(error){if(error.status!==404)throw error;}return send(actorId,row,token);}),
 };
}
