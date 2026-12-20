import { describe, expect, it } from 'vitest';
import { companyFromDomain, newestPart, readContact, splitDisplayName, tidyPhone } from '../signature.js';

const FREE = ['gmail.com', 'hotmail.co.uk'];

describe('Gmail contact reader', () => {
  it('reads a typical agent signature', () => {
    const bodyText = `Hi Josh,

Thanks for viewing yesterday. The vendor will consider offers.

Kind regards,

Jane Doe
Senior Lettings Negotiator
Acme Lettings Ltd
1 Sample Road
Leeds LS1 1AA
T: 0113 496 0000 | M: +44 (0)7700 900123
www.acme-lettings.co.uk
This email is confidential and intended for the recipient only.

On Mon, 14 Dec 2026 at 10:00, Josh <josh@example.com> wrote:
> Can I see it on Tuesday? 07000 000000`;
    const r = readContact({ name: 'Jane Doe', email: 'Jane.Doe@acme-lettings.co.uk', bodyText }, { freeDomains: FREE });
    expect(r).toMatchObject({ name: 'Jane Doe', email: 'jane.doe@acme-lettings.co.uk', phone: '07700 900123', otherPhone: '0113 496 0000', jobTitle: 'Senior Lettings Negotiator', freeDomain: false });
    expect(r.company).toEqual({ name: 'Acme Lettings Ltd', website: 'https://www.acme-lettings.co.uk', phone: '0113 496 0000', address: '1 Sample Road, Leeds LS1 1AA' });
  });

  it('falls back to the domain for the company and finds no company for a personal address', () => {
    const r = readContact({ name: 'Sam Roe', email: 'sam@roe-builders.co.uk', bodyText: 'Quote attached.\n\nThanks\nSam\n07700 900456' }, { freeDomains: FREE });
    expect(r).toMatchObject({ phone: '07700 900456', company: { name: 'Roe Builders', website: 'https://roe-builders.co.uk' } });
    const p = readContact({ name: 'Bob Smith', email: 'bob@gmail.com', bodyText: 'Cheers\nBob\nMob 07700900789' }, { freeDomains: FREE });
    expect(p).toMatchObject({ name: 'Bob Smith', phone: '07700 900789', freeDomain: true, company: null });
  });

  it('tidies phones, names and domains', () => {
    expect(tidyPhone('+44 (0)20 7946 0018')).toBe('020 7946 0018');
    expect(tidyPhone('0113-496-0000')).toBe('0113 496 0000');
    expect(tidyPhone('12345')).toBe(null);
    expect(companyFromDomain('mail.smith-and-co.com')).toBe('Smith And Co');
    expect(companyFromDomain('acme.co.uk')).toBe('Acme');
    expect(splitDisplayName('Jane Doe | Acme Lettings')).toEqual({ name: 'Jane Doe', company: 'Acme Lettings' });
    expect(splitDisplayName('Jane Doe')).toEqual({ name: 'Jane Doe', company: '' });
    expect(newestPart('Hi\n> quoted')).toEqual(['Hi']);
  });
});
