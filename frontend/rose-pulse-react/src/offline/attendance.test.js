import 'fake-indexeddb/auto';
import {it,expect,vi} from 'vitest';
import {createAttendanceStore,reconcileAttendanceAction,syncAttendance} from './attendance.js';
it('captures approved roster offline, survives reopen, and syncs same action with real intent/readback',async()=>{const name='attendance-'+crypto.randomUUID();let store=createAttendanceStore({name});const actor={id:'leader',role:'leader'};const event={event:{public_id:'event',title:'Synthetic'},workflow:{version:1}};await store.saveRoster(actor,'event',{event,rows:[{registration_id:'reg',first_name:'A',status:'approved',arrived:false}]});const row=await store.capture(actor,'event','reg');expect(row.state).toBe('pending');await store.close();store=createAttendanceStore({name});expect((await store.pending(actor,'event'))[0].attendance_operation_id).toBe(row.attendance_operation_id);let arrived=false;const client={get:vi.fn(async path=>path.includes('/attendance/')?{state:arrived?'arrived':'pending'}:{workflow:{version:2}}),mutate:vi.fn(async(path,data)=>{expect(data.attendance_operation_id).toBe(row.attendance_operation_id);if(path.endsWith('/attendance'))arrived=true;return {};})};await syncAttendance({store,actor,eventId:'event',client,verify:async()=>actor});expect(client.mutate).toHaveBeenCalledTimes(2);expect((await store.pending(actor,'event'))[0].state).toBe('accepted');await store.close();});
it('refuses cancelled roster and wrong actor sync before business request',async()=>{const store=createAttendanceStore({name:'attendance-'+crypto.randomUUID()});const actor={id:'leader',role:'leader'};await store.saveRoster(actor,'event',{event:{},rows:[{registration_id:'cancelled',status:'cancelled',arrived:false}]});await expect(store.capture(actor,'event','cancelled')).rejects.toThrow();const client={mutate:vi.fn()};await expect(syncAttendance({store,actor,eventId:'event',client,verify:async()=>({id:'other',role:'leader'})})).rejects.toThrow(/same account/);expect(client.mutate).not.toHaveBeenCalled();await store.close();});
it('keeps a server conflict visible and does not turn the stale snapshot into arrival',async()=>{const store=createAttendanceStore({name:'attendance-'+crypto.randomUUID()});const actor={id:'leader',role:'leader'};await store.saveRoster(actor,'event',{event:{},rows:[{registration_id:'reg',status:'approved',arrived:false}]});await store.capture(actor,'event','reg');const client={get:vi.fn(async()=>({workflow:{version:1}})),mutate:vi.fn(async()=>{const e=new Error('Booking cancelled');e.status=409;throw e;})};await syncAttendance({store,actor,eventId:'event',client,verify:async()=>actor});const rows=await store.pending(actor,'event');expect(rows[0].state).toBe('conflict');expect(rows[0].reason).toBe('Booking cancelled');expect(await store.unresolved(actor,'event')).toBe(true);await store.close();});
it('keeps a preflight connection failure proven unsent and retryable without an intent POST',async()=>{const store=createAttendanceStore({name:'attendance-'+crypto.randomUUID()});const actor={id:'leader',role:'leader'};await store.saveRoster(actor,'event',{event:{},rows:[{registration_id:'reg',status:'approved',arrived:false}]});await store.capture(actor,'event','reg');const client={get:vi.fn(async()=>{throw new Error('offline');}),mutate:vi.fn()};await syncAttendance({store,actor,eventId:'event',client,verify:async()=>actor});const row=(await store.pending(actor,'event'))[0];expect(row.state).toBe('pending');expect(row.reason).toMatch(/Not sent/);expect(client.mutate).not.toHaveBeenCalled();client.get.mockImplementation(async path=>path.includes('/attendance/')?{state:'arrived'}:{workflow:{version:1}});client.mutate.mockResolvedValue({});await syncAttendance({store,actor,eventId:'event',client,verify:async()=>actor});expect(client.mutate).toHaveBeenCalledTimes(2);expect(client.mutate.mock.calls.every(([,data])=>data.attendance_operation_id===row.attendance_operation_id&&data.device_id===row.device_id)).toBe(true);expect((await store.pending(actor,'event'))[0].state).toBe('accepted');await store.close();});

async function setupUnsent() {
  const name = 'attendance-' + crypto.randomUUID();
  const actor = {id:'staff', role:'leader'};
  const eventId = 'event';
  const store = createAttendanceStore({name});
  await store.saveRoster(actor,eventId,{event:{},rows:[{registration_id:'reg',status:'approved'}]});
  const action = await store.capture(actor,eventId,'reg');
  return {name,store,actor,eventId,action};
}

it('reconciles virgin rows locally and discards only the selected account and event after reload',async()=>{
  const {name,store,actor,eventId,action} = await setupUnsent();
  const other = {id:'other',role:'organizer'};
  await store.saveRoster(other,eventId,{event:{},rows:[{registration_id:'reg',status:'approved'}]});
  await store.capture(other,eventId,'reg');
  let reopened = createAttendanceStore({name});
  const client = {get:vi.fn(),mutate:vi.fn()};
  expect((await reconcileAttendanceAction({store:reopened,actor,eventId,action,client})).state).toBe('pending');
  await expect(reconcileAttendanceAction({store:reopened,actor:other,eventId,action,client,discard:true})).rejects.toThrow('unavailable');
  await expect(reconcileAttendanceAction({store:reopened,actor,eventId:'wrong-event',action,client,discard:true})).rejects.toThrow('unavailable');
  expect((await reconcileAttendanceAction({store:reopened,actor,eventId,action,client,discard:true})).state).toBe('discarded');
  expect(await reopened.storageSummary(actor)).toEqual({rosters:1,actions:1,unresolved:0});
  expect(await reopened.storageSummary(other)).toEqual({rosters:1,actions:1,unresolved:1});
  expect(await reopened.storageSummary({...actor,role:'participant'})).toEqual({rosters:0,actions:0,unresolved:0});
  await reopened.close();
  reopened = createAttendanceStore({name});
  expect((await reopened.pending(actor,eventId))[0].state).toBe('discarded');
  expect((await reopened.capture(actor,eventId,'reg')).attendance_operation_id).not.toBe(action.attendance_operation_id);
  expect(client.get).not.toHaveBeenCalled();
  expect(client.mutate).not.toHaveBeenCalled();
  await Promise.all([store.close(),reopened.close()]);
});

it.each(['durable phase','operation ledger'])('keeps attempted rows after missing receipt (%s)',async marker=>{
  const {store,actor,eventId,action} = await setupUnsent();
  const client = {get:vi.fn().mockRejectedValue(Object.assign(new Error('Missing'),{status:404})),mutate:vi.fn()};
  if(marker==='durable phase')await store.beginIntent(actor,eventId,action.attendance_operation_id);
  else client.pending = () => [{body:{data:{attendance_operation_id:action.attendance_operation_id}}}];
  const result = await reconcileAttendanceAction({store,actor,eventId,action,client,discard:true});
  expect(result.state).toBe('needs_review');
  expect(client.get).toHaveBeenCalledWith('/events/event/attendance/'+action.attendance_operation_id);
  expect(client.mutate).not.toHaveBeenCalled();
  await expect(store.capture(actor,eventId,'reg')).rejects.toThrow('already has a saved attendance action');
  await store.close();
});

it.each([true,false])('serializes local discard and the send claim across independent stores (discard first: %s)',async discardFirst=>{
  const {name,store,actor,eventId,action} = await setupUnsent();
  const other = createAttendanceStore({name});
  const id = action.attendance_operation_id;
  const discard = () => store.discardUnsent(actor,eventId,id);
  const claim = () => other.beginIntent(actor,eventId,id);
  // Open both connections so these share the same IndexedDB transaction scheduler.
  await other.pending(actor,eventId);
  const results = await Promise.all(discardFirst ? [discard(),claim()] : [claim(),discard()]);
  expect(results).toEqual(discardFirst
    ? [expect.objectContaining({state:'discarded'}),null]
    : [expect.objectContaining({phase:'intent_submitting'}),expect.objectContaining({phase:'intent_submitting'})]);
  expect((await store.pending(actor,eventId))[0].state).toBe(discardFirst?'discarded':'needs_review');
  await Promise.all([store.close(),other.close()]);
});
