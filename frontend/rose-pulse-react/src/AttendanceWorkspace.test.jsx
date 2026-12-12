import React from 'react';
import 'fake-indexeddb/auto';
import {it,expect,vi} from 'vitest';
import {render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AttendanceWorkspace from './AttendanceWorkspace.jsx';
import {createAttendanceStore} from './offline/attendance.js';
it('queues from a preloaded approved roster without API, then retains pending after component restart',async()=>{const actor={id:'actor-'+crypto.randomUUID(),role:'leader'},eventId='event';const store=createAttendanceStore();await store.saveRoster(actor,eventId,{event:{event:{title:'Synthetic clinic'}},rows:[{registration_id:'reg',first_name:'Siti',last_name:'Demo',status:'approved',arrived:false}]});await store.close();const client={get:vi.fn(),mutate:vi.fn()},runtime={freshOfflineIdentity:vi.fn()};const onQueueState=vi.fn();const props={runtime,client,actor,eventId,onError:vi.fn(),onQueueState};const view=render(<AttendanceWorkspace {...props}/>);await screen.findByText('Siti Demo');expect(onQueueState).toHaveBeenLastCalledWith(false);await userEvent.click(screen.getByRole('button',{name:'Save check-in on this device'}));await screen.findByText('Check-in saved on this device. Awaiting confirmation.');expect(onQueueState).toHaveBeenLastCalledWith(true);expect(screen.queryByText('Arrival confirmed')).not.toBeInTheDocument();expect(client.get).not.toHaveBeenCalled();expect(client.mutate).not.toHaveBeenCalled();expect(runtime.freshOfflineIdentity).not.toHaveBeenCalled();view.unmount();render(<AttendanceWorkspace {...props}/>);await waitFor(()=>expect(screen.getAllByText('Saved on this device').length).toBeGreaterThan(0));expect(screen.getByRole('button',{name:'Save check-in on this device'})).toBeDisabled();});

it('keeps filtered counts and local pending separate until the server confirms the arrival',async()=>{
  const actor={id:'actor-'+crypto.randomUUID(),role:'leader'},eventId='event';
  const store=createAttendanceStore();
  await store.saveRoster(actor,eventId,{event:{event:{title:'Synthetic clinic'}},rows:[
    {registration_id:'reg-100',first_name:'Siti',last_name:'Demo',phone_hint:'***17',status:'approved',arrived:false},
    {registration_id:'reg-200',first_name:'Lee',last_name:'Demo',phone_hint:'***74',status:'approved',arrived:true},
  ]});
  await store.close();
  let arrived=false;
  const client={
    get:vi.fn(async path=>path.includes('/attendance/')?{state:arrived?'arrived':'pending'}:{workflow:{version:2}}),
    mutate:vi.fn(async path=>{if(path.endsWith('/attendance'))arrived=true;return {};}),
  };
  render(<AttendanceWorkspace runtime={{freshOfflineIdentity:async()=>({actor})}} client={client} actor={actor} eventId={eventId} onError={vi.fn()} />);
  const user=userEvent.setup();
  const search=await screen.findByRole('textbox',{name:'Search participant list'});
  const filter=screen.getByRole('combobox',{name:'Filter by arrival'});
  const totals=screen.getAllByRole('definition')[0].parentElement.parentElement;
  const total=label=>within(totals).getByText(label,{selector:'dt'}).nextElementSibling.textContent;
  const readCounts=()=>['Expected','Confirmed arrivals','Not arrived','Check-ins awaiting confirmation'].map(total);
  expect(readCounts()).toEqual(['2','1','1','0']);
  await user.type(search,'74');
  expect(screen.getByText('Lee Demo')).toBeInTheDocument();
  expect(screen.queryByText('Siti Demo')).not.toBeInTheDocument();
  await user.clear(search);
  await user.type(search,'reg-100');
  expect(screen.getByText('Siti Demo')).toBeInTheDocument();
  expect(screen.queryByText('Lee Demo')).not.toBeInTheDocument();
  await user.clear(search);
  await user.selectOptions(filter,'expected');
  expect(screen.queryByText('Lee Demo')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Save check-in on this device'}));
  await waitFor(()=>expect(readCounts()).toEqual(['2','1','1','1']));
  expect(client.mutate).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:'Send saved check-ins'}));
  await waitFor(()=>expect(readCounts()).toEqual(['2','2','0','0']));
  expect(screen.getByText('No matching bookings.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', {name:'Clear filters'}));
  expect(filter).toHaveValue('all');
  expect(search).toHaveValue('');
  await user.selectOptions(filter,'arrived');
  expect(screen.getByText('Lee Demo')).toBeInTheDocument();
  expect(client.mutate).toHaveBeenCalledTimes(2);
});

it('confirms local discard without a request and hides a previous account roster immediately',async()=>{
  const actor={id:'actor-'+crypto.randomUUID(),role:'organizer'},eventId='event';
  const store=createAttendanceStore();
  await store.saveRoster(actor,eventId,{event:{},rows:[{registration_id:'reg',first_name:'Siti Demo',status:'approved'}]});
  await store.capture(actor,eventId,'reg');
  await store.close();
  const client={get:vi.fn(),mutate:vi.fn()},runtime={freshOfflineIdentity:vi.fn()};
  const props={runtime,client,actor,eventId,onError:vi.fn()};
  const view=render(<AttendanceWorkspace {...props} />);
  const user=userEvent.setup();
  await user.click(await screen.findByRole('button',{name:'Discard saved check-in'}));
  await user.click(screen.getByRole('button',{name:'Keep check-in'}));
  expect(screen.getByRole('button',{name:'Save check-in on this device'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Discard saved check-in'}));
  await user.click(screen.getByRole('button',{name:'Confirm discard'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Save check-in on this device'})).toBeEnabled());
  expect(client.get).not.toHaveBeenCalled();
  expect(client.mutate).not.toHaveBeenCalled();
  view.rerender(<AttendanceWorkspace {...props} actor={{id:'different',role:'organizer'}} />);
  expect(screen.queryByText('Siti Demo')).not.toBeInTheDocument();
  await screen.findByText('No saved check-ins yet.');
});
