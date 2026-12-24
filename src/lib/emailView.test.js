import { expect, it } from 'vitest';
import { emailText, replyMailbox, targetName } from './emailView.js';

it('collapses blank lines and invisible spacers without changing indented text', () => {
  expect(emailText('\nDear Alex,\r\n \r\n\u00a0\n\u200b\n  Invoice\n  Total\r\n\r\nThanks\n')).toBe('Dear Alex,\n\n  Invoice\n  Total\n\nThanks');
  expect(emailText(null)).toBe('');
});

it('prefers a saved inbox, then the receiving account, and never guesses between accounts', () => {
  const accounts = [{address:'home@test.invalid'}, {address:'work@test.invalid'}];
  const email = {mailbox:'HOME@test.invalid',received_by:'work@test.invalid'};
  expect(replyMailbox(email,accounts,'work@test.invalid')).toBe('work@test.invalid');
  expect(replyMailbox(email,accounts)).toBe('home@test.invalid');
  expect(replyMailbox(email,accounts,'removed@test.invalid')).toBe('');
  expect(replyMailbox({},accounts)).toBe('');
  expect(replyMailbox({direction:'out',from_address:'Work@test.invalid',mailbox:'home@test.invalid'},accounts)).toBe('work@test.invalid');
});

it('shows postcodes once for listings and properties', () => {
  expect(targetName({name:'The Flat',postcode:'AB1 2CD'})).toBe('The Flat · AB1 2CD');
  expect(targetName({name:'The Flat AB1 2CD',postcode:'AB1 2CD'})).toBe('The Flat AB1 2CD');
});
