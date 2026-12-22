// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { newTabRel } from './newTabRel';

it('tells only a page of this Folio where the reader came from', () => {
  expect(newTabRel(location.origin + '/s/team/p/one')).toBe('noopener');
  expect(newTabRel('/s/team/p/one')).toBe('noopener');
  expect(newTabRel('https://example.com/')).toBe('noopener noreferrer');
  expect(newTabRel('http://[')).toBe('noopener noreferrer');
});
