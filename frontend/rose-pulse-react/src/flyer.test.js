import {it,expect} from 'vitest';
import {approvedFlyerSvg, flyerSchedule} from './flyer.js';
import {formatEventSchedule} from './shell-event-time.js';
it('exports only approved public content with escaped text and readable wrapped lines',()=>{const p={state:'approved',paused:false,approved_text:'Long & safe '.repeat(100),public_url:'http://127.0.0.1/?view=event&ref=opaque',flyer_data:{title:'<script>alert(1)</script>',location:'Synthetic hall',start_time:'2026-11-10T10:00:00Z',timezone:'Asia/Kuala_Lumpur'}};const svg=approvedFlyerSvg(p);expect(svg).toContain('&lt;script&gt;');expect(svg).not.toContain('<script>');expect(svg).toContain('Community event flyer');expect(svg.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')).toContain('Educational activity. No medical appointment is booked.');expect(svg).not.toMatch(/\bdemo\b/i);expect(svg).toContain('<a href="http://127.0.0.1/?view=event&amp;ref=opaque">');expect(svg).toContain('Asia/Kuala_Lumpur');expect(svg.match(/<text /g).length).toBeGreaterThan(20);expect(()=>approvedFlyerSvg({...p,state:'draft'})).toThrow();expect(()=>approvedFlyerSvg({...p,paused:true})).toThrow();});

it('keeps the named zone in exported schedules and MYT on the page', () => {
  const event = {start_time: '2026-11-10T10:00:00Z', timezone: 'Asia/Kuala_Lumpur'};
  const range = {...event, end_time: '2026-11-10T11:00:00Z'};
  for (const schedule of [event, range]) {
    expect(flyerSchedule(schedule)).toMatch(/18:00.*Asia\/Kuala_Lumpur$/);
    expect(formatEventSchedule(schedule)).toMatch(/18:00.*MYT$/);
  }
});

it('shows distinct offsets when a DST change repeats the same clock time', () => {
  const event = {
    start_time: '2026-11-01T05:30:00Z',
    end_time: '2026-11-01T06:30:00Z',
    timezone: 'America/New_York',
  };
  const schedule = flyerSchedule(event);
  expect(schedule).toMatch(/01:30.*GMT-4.*–.*01:30.*GMT-5/);
  expect(schedule).toContain('America/New_York');
});

it('reports invalid or non-increasing ranges as unavailable', () => {
  const start_time = '2026-11-10T10:00:00Z';
  for (const end_time of ['invalid', start_time, '2026-11-10T09:00:00Z']) {
    expect(formatEventSchedule({start_time, end_time})).toBe('Unavailable');
  }
  expect(formatEventSchedule({
    start_time, end_time: '2026-11-10T11:00:00Z', timezone: 'Invalid/Zone',
  })).toBe('Unavailable');
});
