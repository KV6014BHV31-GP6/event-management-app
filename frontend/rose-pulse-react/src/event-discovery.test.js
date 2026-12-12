import { describe, it, expect, vi } from 'vitest';
import { COMMUNITY_EVENT_IDS, EXERCISE_EVENT_IDS, discoveryView, eventGroup, eventPresentation, readDiscovery } from './event-discovery.js';
import { changeLanguage } from './i18n/index.js';
import { fixtureContent } from './event-fixture-content.js';
const community = [...COMMUNITY_EVENT_IDS].map((public_id, i) => ({public_id, title: `Community ${i}`}));
const exercises = [...EXERCISE_EVENT_IDS].map(public_id => ({public_id, title: 'Community exercise title'}));
describe('explicit release discovery', () => {
  it('classifies by ID, keeps unknown records and never guesses from a title', () => {
    expect(eventGroup({public_id: 'unknown', title: 'Synthetic lifecycle'})).toBe('other');
    const rows = [...exercises, ...community, {public_id:'unknown'}];
    expect(discoveryView(rows).slice(0,6)).toEqual(community);
    expect(discoveryView(rows,'community')).toHaveLength(6);
    expect(discoveryView(rows,'demo')).toEqual(exercises);
    expect(discoveryView(rows)).toHaveLength(7);
  });
  it('reads both server pages before grouping, retaining keyword and abort signal', async () => {
    const rows = [...exercises, ...community], signal = new AbortController().signal;
    const api = {getEvents:vi.fn(async ({page}) => ({data: rows.slice((page-1)*6,page*6), page, total_pages:2, total_count:rows.length}))};
    const result = await readDiscovery(api,{page:1,pageSize:6,keyword:'community',signal});
    expect(result.records.slice(0,6)).toEqual(community);
    expect(result.records.slice(6)).toEqual(exercises);
    expect(api.getEvents).toHaveBeenLastCalledWith({page:2,pageSize:6,keyword:'community',signal});
  });
  it('never presents a partial list when another server page fails', async () => {
    const api = {getEvents:vi.fn().mockResolvedValueOnce({data:community,page:1,total_pages:2}).mockRejectedValueOnce(new Error('read failed'))};
    await expect(readDiscovery(api,{page:1,pageSize:6})).rejects.toThrow('read failed');
  });
});

it('puts a newly published managed event in Community and sorts upcoming events by date', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const newEvent = { public_id: 'new-managed', workflow: { state: 'published' },
    start_time: '2026-12-05T01:00:00Z', end_time: '2026-12-05T02:00:00Z' };
  const later = { ...community[0], start_time: '2026-12-17T01:00:00Z', end_time: '2026-12-17T02:00:00Z' };
  const past = { ...community[1], start_time: '2026-11-24T01:00:00Z', end_time: '2026-11-24T02:00:00Z' };
  const records = [later, past, exercises[0], newEvent];
  expect(discoveryView(records, 'community', now)).toEqual([newEvent, later]);
  expect(discoveryView(records, 'past', now)).toEqual([past]);
  expect(discoveryView(records, 'demo', now)).toEqual([exercises[0]]);
});

it('translates the exact known release fixture but preserves organizer-authored copy', async () => {
  const public_id = [...COMMUNITY_EVENT_IDS][0];
  const fixture = fixtureContent[public_id];
  const event = { public_id, ...Object.fromEntries(Object.entries(fixture).map(([field, [english]]) => [field, english])) };
  await changeLanguage('ms', null);
  try {
    expect(eventPresentation(event)).toMatchObject({
      title: fixture.title[1], overview: fixture.overview[1], location: fixture.location[1], contentLanguage: 'ms',
    });
    const edited = { ...event, overview: 'A revised description from the event organiser.' };
    expect(eventPresentation(edited)).toMatchObject({ overview: edited.overview, originalContent: true });
    expect(eventPresentation({ public_id: 'managed', title: 'New event' })).toMatchObject({
      title: 'New event', originalContent: true,
    });
  } finally {
    await changeLanguage('en', null);
  }
});


it('produces the same complete ordering when navigation initially requests page 1 or page 2', async () => {
  const rows = [...exercises, ...community];
  const api = {getEvents:vi.fn(async ({page, pageSize}) => ({data:rows.slice((page-1)*pageSize,page*pageSize),page,total_pages:2,total_count:rows.length}))};
  const fromFirst = await readDiscovery(api,{page:1,pageSize:6});
  const fromSecond = await readDiscovery(api,{page:2,pageSize:6});
  expect(fromSecond.records).toEqual(fromFirst.records);
  expect(fromSecond.records.slice(0,6)).toEqual(community);
  expect(fromSecond.records.slice(6)).toEqual(exercises);
});


it('recovers duplicate pagination and a missing source event with exactly one bounded snapshot read', async () => {
  const rows = [...exercises, ...community], signal = new AbortController().signal;
  const api = {getEvents:vi.fn(async ({page,pageSize}) => {
    if (pageSize === 100) return {data:rows,page:1,total_pages:1,total_count:rows.length};
    const pages = [exercises, [community[1],community[2],community[3]], [community[4],community[5],community[2]]];
    return {data:pages[page-1],page,total_pages:3,total_count:rows.length};
  })};
  const result = await readDiscovery(api,{page:1,pageSize:3,keyword:'community',signal});
  expect(result.records).toHaveLength(rows.length);
  expect(discoveryView(result.records,'community')).toEqual(community);
  expect(api.getEvents).toHaveBeenCalledTimes(4);
  expect(api.getEvents).toHaveBeenLastCalledWith({page:1,pageSize:100,keyword:'community',signal});
});

it.each([
  {data:[community[0]],page:1,total_pages:1,total_count:2},
  {data:[community[0]],page:1,total_pages:2,total_count:101},
])('fails closed when the one bounded snapshot cannot prove completeness', async snapshot => {
  const api = {getEvents:vi.fn(async ({page,pageSize}) => pageSize === 100 ? snapshot : ({data:[community[0]],page,total_pages:2,total_count:2}))};
  await expect(readDiscovery(api,{page:1,pageSize:1})).rejects.toThrow('complete');
  expect(api.getEvents).toHaveBeenCalledTimes(3);
});

it('keeps known exercises out of public results while retaining every unknown event', async () => {
  const { publicDiscovery } = await import('./event-discovery.js');
  const newEvent = {public_id:'new-id', title:'New community workshop'};
  expect(publicDiscovery([...exercises, ...community, newEvent])).toEqual([...community, newEvent]);
  expect(publicDiscovery(exercises)).toEqual([]);
  expect(discoveryView(exercises, 'demo')).toEqual(exercises);
});


it('R3 retrieves the remaining listing when a bookmark outlives page two', async () => {
  const options={page:2,pageSize:6,keyword:'workshop',signal:new AbortController().signal};
  const api={getEvents:vi.fn(async ({page})=>({
    page, total_pages:1, total_count:1, data:page===1?[community[0]]:[],
  }))};
  const result=await readDiscovery(api,options);
  expect(result).toMatchObject({records:[community[0]],total_count:1,complete:true});
  expect(api.getEvents.mock.calls).toEqual([[options],[{...options,page:1}]]);
});

it('R3 accepts a truly empty result without requesting another page', async () => {
  const api={getEvents:vi.fn(async ()=>({page:2,total_pages:0,total_count:0,data:[]}))};
  await expect(readDiscovery(api,{page:2,pageSize:6})).resolves.toMatchObject({records:[],complete:true});
  expect(api.getEvents).toHaveBeenCalledTimes(1);
});

it('R3 rejects an incomplete one-page collection after only one bounded recovery', async () => {
  const options={page:1,pageSize:6,keyword:'workshop',signal:new AbortController().signal};
  const api={getEvents:vi.fn(async ()=>({page:1,total_pages:1,total_count:1,data:[]}))};
  await expect(readDiscovery(api,options)).rejects.toThrow('complete');
  expect(api.getEvents.mock.calls).toEqual([[options],[{...options,pageSize:100}]]);
});


it('matches displayed Malay fixture and venue while retaining original text', async () => {
  const {matchesDiscovery} = await import('./event-discovery.js');
  const public_id = [...COMMUNITY_EVENT_IDS][0], fixture = fixtureContent[public_id];
  const event = {public_id, ...Object.fromEntries(Object.entries(fixture).map(([field, pair]) => [field, pair[0]]))};
  await changeLanguage('ms', null);
  try {
    expect(matchesDiscovery(event, fixture.title[1])).toBe(true);
    expect(matchesDiscovery(event, fixture.location[1])).toBe(true);
    expect(matchesDiscovery(event, fixture.title[0])).toBe(true);
    expect(matchesDiscovery(event, 'no-such-event')).toBe(false);
  } finally { await changeLanguage('en', null); }
});

it('isolates the reviewed exercise ID without title matching or history deletion', () => {
  const records = ['PNCaYBFI9ZWLPgyV9XU_C','ordinary-event'].map(public_id =>
    ({public_id, title:'Demo event', location:'Test room', end_time:'2026-12-01T10:00:00Z'}));
  expect(discoveryView(records,'past',Date.parse('2026-12-12T00:00:00Z'))).toEqual([records[1]]);
  expect(discoveryView(records,'demo')).toEqual([records[0]]);
});
