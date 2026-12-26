import { normalizeCaseNumber, sameCaseNumber } from './case-number';

it('normalizes Thai digits, dots and spaces without dropping the prefix', () => {
  expect(normalizeCaseNumber(' ผ.บ. ๑๘๑ / ๒๕๖๙ ')).toBe('ผบ181/2569');
  expect(sameCaseNumber('ผ.บ. ๑๘๑ / ๒๕๖๙', 'ผบ181/2569')).toBe(true);
});
it.each(['พ181/2569', 'ผบ18/2569', 'ผบ181/2568', '181/2569', null])('does not conflate %s', value => {
  expect(sameCaseNumber(value, 'ผบ181/2569')).toBe(false);
});
it.each(['', 'ผบ', '181', 'ไม่ทราบ'])('rejects incomplete numbers %s', value => {
  expect(sameCaseNumber(value, value)).toBe(false);
});
