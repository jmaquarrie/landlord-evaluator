import {expect,it} from 'vitest';
import {briefAnswer} from './maestroVoices.js';
import {recorder} from '../os/localVoice.js';

it('answers only explicit saved-brief requests, including a real zero',()=>{
  const snapshot={summary:'Saved.',facts:{inbox:{unreadEmails:0}}};
  expect(briefAnswer('Read my briefing.',snapshot)).toBe('Saved.');
  expect(briefAnswer('How many unread emails do I have?',snapshot)).toBe('The last briefing shows 0.');
  expect(briefAnswer('How many overdue tasks?',snapshot)).toBe('');
  expect(briefAnswer('Read my briefing and send it',snapshot)).toBe('');
});
it('waits through short pauses, ends a turn on silence and bounds continuous sound',()=>{
  const capture=recorder(), silent=new Int16Array(512), speech=new Int16Array(512).fill(1000);
  for(let i=0;i<4;i++) capture(speech);
  for(let i=0;i<29;i++)expect(capture(silent)).toBeUndefined();
  expect(capture(silent).size).toBe(34*1024);
  const quiet=recorder(),long=recorder();
  for(let i=0;i<374;i++) quiet(silent);
  expect(quiet(silent)).toBeNull();
  for(let i=0;i<1405;i++) long(speech);
  expect(long(speech).size).toBeLessThanOrEqual(1440000);
});
