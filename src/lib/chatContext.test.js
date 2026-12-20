import {it,expect} from 'vitest';
import {chatLocation} from './chatContext.js';

it('uses exact screen targets without copying unrelated query parameters',()=>{
  expect(chatLocation('#/tasks/project-a/task-1?token=secret')).toEqual({page:'#/tasks/project-a/task-1',recordType:'task',recordId:'task-1'});
  expect(chatLocation('#/project/p?task=t&key=private')).toEqual({page:'#/project/p',recordType:'task',recordId:'t'});
  expect(chatLocation('#/company/c')).toMatchObject({recordType:'company',recordId:'c'});
  expect(chatLocation('#/recipes/runs/r')).toMatchObject({recordType:'recipe run',recordId:'r'});
  expect(chatLocation('#/recipes/new?once=task&target=x')).toEqual({page:'#/recipes/new'});
  expect(chatLocation('#/tasks','buyer')).toEqual({page:'#/tasks',entityId:'buyer'});
  expect(chatLocation('#/growth','buyer')).toEqual({page:'#/growth'});
});
