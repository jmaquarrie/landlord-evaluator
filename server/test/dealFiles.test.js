import {it, expect} from 'vitest';
import {filesExpired} from '../src/domain/dealFiles.js';

it('uses a full grace period for legacy records and protects uncertain or reopened deals', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const old = '2026-11-01T12:00:00Z';
  const deal = {stage:'Dropped', data:{createdAt:old}, updated_at:old};
  const eligible = (changes, meta={}) => filesExpired({...deal,...changes},meta,now);
  expect(eligible({})).toBe(true);
  expect(eligible({updated_at:'2026-12-06T12:00:01Z'})).toBe(false);
  expect(eligible({updated_at:null})).toBe(false);
  expect(eligible({data:{decisions:[{to:'Lead',at:old}]}})).toBe(false);
  expect(eligible({data:{decisions:[{to:'Dropped',at:old},{to:'Lead',at:old},
    {to:'Dropped',at:'2026-12-19T12:00:00Z'}]}})).toBe(false);
  expect(eligible({}, {Dropped:{won:true}})).toBe(false);
  expect(eligible({}, {Dropped:{closed:false}})).toBe(false);
  expect(eligible({property_id:'sample'})).toBe(false);
  expect(eligible({purchased:true})).toBe(false);
});
