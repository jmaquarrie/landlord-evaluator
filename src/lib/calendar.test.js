import {describe,expect,it} from 'vitest';
import {calendarDay,calendarRows,weekOf} from './calendar.js';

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
});
