import {describe,expect,it} from 'vitest';
import {calendarDay,calendarRows,dayTimeline,daysAway,daysShown,entryDays,todaySchedule,weekOf} from './calendar.js';

describe('global calendar',()=>{
  it('uses UK calendar dates including summer time and weeks across the new year',()=>{
    expect(calendarDay('2026-06-21T23:30Z')).toBe('2026-06-22');
    expect(weekOf('2026-06-21T23:30Z')).toEqual(['2026-06-22','2026-06-29']);
    expect(weekOf('2027-01-01')).toEqual(['2026-12-28','2027-01-04']);
  });
  it('combines all four sources without creating entries for undated tasks',()=>{
    const result=calendarRows([
      {scheduled_for:'2026-12-22',event_type:'event'},
      {scheduled_for:'2026-12-20',event_type:'event',source:'ical:personal'},
      {scheduled_for:'2026-12-19',event_type:'viewing'},
    ],[{id:'abc',project_id:'pid',due_on:'2026-12-21'},{}],[{id:'pid',name:'Kitchen refit'}]);
    expect(result.map(v=>v.category)).toEqual(['Viewings','Synced','Tasks','Manual']);
    expect(result[2]).toMatchObject({href:'#/tasks/pid/abc',project:'Kitchen refit'});
  });

  it('lists the days in a week and a day, in UK time',()=>{
    expect(daysShown('week','2027-03-28')).toEqual(['2027-03-22','2027-03-23','2027-03-24','2027-03-25','2027-03-26','2027-03-27','2027-03-28']);
    expect(daysShown('day','2027-03-28')).toEqual(['2027-03-28']);
    expect(entryDays({scheduled_for:'2027-01-06T12:00:00Z',end_at:'2027-01-08T12:00:00Z',all_day:true})).toEqual(['2027-01-06','2027-01-07','2027-01-08']);
    expect(entryDays({scheduled_for:'2027-01-06T22:00:00Z',end_at:'2027-01-07T00:00:00Z'})).toEqual(['2027-01-06']);
  });

  it('places entries by the hour and puts overlapping ones side by side',()=>{
    const at=(id,from,to)=>({id,scheduled_for:from,end_at:to});
    const {allDay,timed}=dayTimeline([
      at('a','2027-06-01T08:00:00Z','2027-06-01T10:00:00Z'), // 9 to 11 in British Summer Time
      at('b','2027-06-01T09:00:00Z','2027-06-01T09:10:00Z'),
      at('c','2027-06-01T10:00:00Z',null),
      at('night','2027-05-31T22:30:00Z','2027-06-01T01:00:00Z'),
      {id:'t',category:'Tasks',scheduled_for:'2027-06-01T12:00:00Z'},
    ],'2027-06-01');
    expect(allDay.map(v=>v.id)).toEqual(['t']);
    expect(timed.map(t=>[t.entry.id,t.from,t.to,t.lane,t.lanes])).toEqual([['night',0,120,0,1],['a',540,660,0,2],['b',600,630,1,2],['c',660,720,0,1]]);
  });
});

it('names the project and its property above a task (F-423)', () => {
  const [row] = calendarRows([], [{ id: 't', name: 'Order kitchen', due_on: '2026-12-23', project_id: 'p' }], [{ id: 'p', name: 'Refurb', property_id: 'h' }], [{ id: 'h', name: '12 Sample Street' }]);
  expect(row.project).toBe('Refurb | 12 Sample Street');
});

it('says how far off a day is (F-587)', () => {
  expect(['2026-12-27', '2026-12-28', '2027-01-02'].map((d) => daysAway('2026-12-27', d))).toEqual(['Today', 'Tomorrow', '6 days']);
});

it('keeps viewings, synced and manual events in Today with open task dates', () => {
  const day = '2026-12-31';
  const rows = todaySchedule({
    tasks: [{ id: 'task', due_on: day }, {id:'finished',due_on:day,done_at:day}],
    viewings: [
      { id: 'later', scheduled_for: '2027-01-08' },
      { id: 'last', scheduled_for: '2027-01-07' },
      { id: 'manual', scheduled_for: '2027-01-06', event_type: 'event' },
      { id: 'viewing', scheduled_for: day, status: 'completed' },
      { id: 'synced', scheduled_for: '2027-01-02', source: 'ical:personal' },
      { id: 'cancelled', scheduled_for: day, status: 'cancelled' },
      { id: 'task-event', scheduled_for: day, event_type: 'task' },
    ],
  }, day);
  expect(rows.map(row=>row.category)).toEqual(['Viewings','Tasks','Synced','Manual','Viewings']);
});
