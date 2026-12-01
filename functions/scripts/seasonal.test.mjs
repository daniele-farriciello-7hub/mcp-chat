/**
 * Tests the seasonal touches of the interface (src/shared/seasonal.js): the Christmas season, which puts a Santa hat on the
 * assistant's mark, runs from 28 November to 6 January, both days included, by the local date. The browser code is loaded as it
 * is (support/src-alias.mjs). Run: npm test.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSrcAlias } from './support/src-alias.mjs';

registerSrcAlias();
const { isChristmasSeason } = await import(new URL('../../src/shared/seasonal.js', import.meta.url).href);

// local dates (the month is 0-based), as the browser's own are
const at = (year, month, day, hour = 12, minute = 0) => new Date(year, month, day, hour, minute);
const NOV = 10;
const DEC = 11;
const JAN = 0;

test('the season opens on 28 November, from midnight', () => {
  assert.equal(isChristmasSeason(at(2026, NOV, 27, 23, 59)), false);
  assert.equal(isChristmasSeason(at(2026, NOV, 28, 0, 0)), true);
  assert.equal(isChristmasSeason(at(2026, NOV, 29)), true);
  assert.equal(isChristmasSeason(at(2026, NOV, 30)), true);
});

test('all of December is in the season', () => {
  for (let day = 1; day <= 31; day += 1) {
    assert.equal(isChristmasSeason(at(2026, DEC, day)), true, `${day} December`);
  }
});

test('the season runs over the new year and closes at the end of 6 January', () => {
  assert.equal(isChristmasSeason(at(2027, JAN, 1, 0, 0)), true);
  assert.equal(isChristmasSeason(at(2027, JAN, 5)), true);
  assert.equal(isChristmasSeason(at(2027, JAN, 6, 23, 59)), true);
  assert.equal(isChristmasSeason(at(2027, JAN, 7, 0, 0)), false);
});

test('the rest of the year is out of the season', () => {
  const outside = [
    [JAN, 7],
    [JAN, 31],
    [1, 14],
    [1, 29], // a leap year's extra day (2028)
    [3, 20],
    [5, 15],
    [7, 15],
    [9, 31],
    [NOV, 1],
    [NOV, 27]
  ];
  for (const [month, day] of outside) {
    assert.equal(isChristmasSeason(at(2028, month, day)), false, `${day}/${month + 1}`);
  }
});

test('without a date it checks today, and a date that is not one is never in the season', () => {
  assert.equal(typeof isChristmasSeason(), 'boolean');
  assert.equal(isChristmasSeason(new Date(NaN)), false);
});
