import { expect, it } from 'vitest';
import { domainOf, groupAgencies } from './agencies.js';

it('reads the domain of an address or website, but not a personal mailbox', () => {
  expect(['jo@www.lets.example', 'https://www.lets.example/team', 'jo@gmail.com', '', null].map(domainOf)).toEqual(['lets.example', 'lets.example', '', '', '']);
});

it('joins everyone at one agency, however they were saved (F-430)', () => {
  const companies = [{ id: 'co', name: 'Example Lets', website: 'lets.example' }, { id: 'other', name: 'Other Lets' }];
  const contacts = [
    { id: 'a', name: 'No Email', company_id: 'co', created_at: '2026-01-01' },
    { id: 'b', name: 'By Domain', email: 'b@lets.example', created_at: '2026-02-01' },
    { id: 'c', name: 'By Name', company: 'example lets', email: 'c@gmail.com', created_at: '2026-03-01' },
    { id: 'd', name: 'Same Domain', company: 'Example Lets (Leeds)', email: 'd@lets.example', created_at: '2026-04-01' },
    { id: 'e', name: 'Elsewhere', company: 'Other Lets' },
    { id: 'f', name: 'On Their Own', email: 'f@gmail.com' },
    { id: 'g', name: 'Domain Only', email: 'g@new.example' },
  ];
  const groups = groupAgencies(contacts, companies);
  expect(groups.map((g) => [g.name, g.members.map((c) => c.id)])).toEqual([
    ['Example Lets', ['b', 'c', 'd', 'a']], ['new.example', ['g']], ['On Their Own', ['f']], ['Other Lets', ['e']],
  ]);
  expect(groups[0].lead.id).toBe('b');
});
