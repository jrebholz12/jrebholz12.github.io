// Run: node --test functions/test/
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildReport, startOfDayNY, monthlyCents } = require('../report.js');

const DAY = 864e5;
const NOW = Date.parse('2026-12-15T22:00:00-05:00');
const LONG_AGO = Date.parse('2026-10-01T12:00:00-04:00');
const THIS_WEEK = Date.parse('2026-12-12T10:00:00-05:00');
const LAST_MONTH = Date.parse('2026-11-20T10:00:00-05:00');

function data() {
  return {
    accounts: [
      { uid: 'found', email: 'justin@x', created: LONG_AGO },     // founder household (tagged), founding
      { uid: 'madd', email: 'madd@x', created: LONG_AGO },        // member of founder household, untagged
      { uid: 'fam', email: 'fam@x', created: LONG_AGO },          // genuine family owner, founding
      { uid: 'joiner', email: 'joiner@x', created: THIS_WEEK },   // signed up this week, then joined fam
      { uid: 'tester', email: 'test@x', created: THIS_WEEK },     // was tagged test alone, then joined fam
      { uid: 'newbie', email: 'new@x', created: THIS_WEEK },      // genuine, new, trial, activated this week
      { uid: 'payer', email: 'pay@x', created: LAST_MONTH },      // genuine, paying monthly, first paid this week
      { uid: 'yearly', email: 'yr@x', created: LONG_AGO },        // genuine, yearly 50% off forever, returning subscriber
      { uid: 'oldpay', email: 'old@x', created: LONG_AGO },       // genuine, paying, first payment date unknown
      { uid: 'friend', email: 'fr@x', created: THIS_WEEK },       // friends & family
      { uid: 'quiet', email: 'q@x', created: LONG_AGO },          // genuine, never checked
    ],
    families: [
      { owner: 'found', members: ['found', 'madd'] },
      { owner: 'fam', members: ['fam', 'joiner', 'tester'] },
      { owner: 'gone', members: ['gone'] }, // deleted owner
    ],
    entitlements: {
      found: { founding: true },
      fam: { founding: true, subscriptionId: 'sub_x', status: 'active', recurring: { amount: 399, interval: 'month' } },
      joiner: { trialEnds: NOW + 10 * DAY },
      newbie: { trialEnds: NOW + 10 * DAY },
      payer: { subscriptionId: 's1', status: 'active', interval: 'month', recurring: { amount: 399, currency: 'usd', interval: 'month', intervalCount: 1 }, firstPaidAt: THIS_WEEK + DAY },
      yearly: { subscriptionId: 's2', status: 'active', interval: 'year', recurring: { amount: 1450, currency: 'usd', interval: 'year', intervalCount: 1 }, firstPaidAt: LONG_AGO },
      oldpay: { subscriptionId: 's3', status: 'past_due', interval: 'year' },
      quiet: { trialEnds: NOW - DAY },
    },
    signups: {
      joiner: { source: 'instagram', created: THIS_WEEK },
      newbie: { source: 'instagram', created: THIS_WEEK },
      friend: { source: 'direct', created: THIS_WEEK },
      tester: { source: 'tiktok', created: THIS_WEEK },
    },
    milestones: {
      found: { before: { recipe: true, list: true } },
      fam: { before: { recipe: true }, list: THIS_WEEK },
      newbie: { before: {}, recipe: THIS_WEEK, menu: THIS_WEEK + 1000 },
      payer: { before: { recipe: true, menu: true, list: true } },
      yearly: { before: {}, recipe: LAST_MONTH, list: LAST_MONTH },
      oldpay: { before: {} },
      friend: { before: {}, recipe: THIS_WEEK },
    },
    tags: { found: 'founder', tester: 'test', friend: 'friends' },
  };
}

test('last 7 days', () => {
  const r = buildReport(data(), { now: NOW, period: '7d' });
  const b = r.business;
  assert.equal(r.periodLabel, 'Dec 9, 2026 – Dec 15, 2026');
  // genuine households: fam (with joiner + tester), newbie, payer, yearly, oldpay, quiet
  assert.equal(b.households, 6);
  assert.equal(b.newHouseholds, 1, 'only newbie; joiner and tester joined a family');
  assert.equal(b.activated, 4, 'fam, newbie, payer, yearly');
  assert.equal(b.activatedBeforeTracking, 2, 'fam and payer');
  assert.equal(b.newActivated, 1, 'newbie only; fam was active before tracking');
  assert.equal(b.deeper, 3, 'fam (recipe before + list this week), yearly, payer (both before)');
  assert.equal(b.newDeeper, 1, 'fam reached deeper this week');
  assert.equal(b.notChecked, 1, 'quiet');
  assert.equal(b.trials, 1, 'newbie; joiner is in a founding family');
  assert.equal(b.founding, 1, 'fam');
  assert.equal(b.paying, 3, 'payer, yearly, oldpay; fam is founding');
  assert.equal(b.newPaying, 1, 'payer; yearly is returning');
  assert.equal(b.payingDateUnknown, 1, 'oldpay');
  assert.equal(b.monthly, 1);
  assert.equal(b.yearly, 2);
  assert.equal(b.mrrCents, Math.round(399 + 1450 / 12));
  assert.equal(b.mrrMissing, 1, 'oldpay has no stored price');
  const cls = Object.fromEntries(r.classes.map((c) => [c.cls, c.households]));
  assert.deepEqual(cls, { genuine: 6, friends: 1, founder: 1 });
  const src = Object.fromEntries(r.sources.map((s) => [s.source, [s.period, s.all]]));
  assert.deepEqual(src.instagram, [2, 2], 'joiner and newbie');
  assert.deepEqual(src.tiktok, [1, 1], 'tester counts: they are in a genuine family now');
  assert.equal(src.direct, undefined, 'friend is not genuine');
  assert.equal(r.review.length, 8, '6 genuine + founder + friends; the deleted owner is gone');
});

test('lifetime', () => {
  const b = buildReport(data(), { now: NOW, period: 'all' }).business;
  assert.equal(b.newHouseholds, 6);
  assert.equal(b.newActivated, 2, 'only households with an observed date: newbie, yearly');
  assert.equal(b.newPaying, 2, 'payer, yearly');
});

test('New York days across daylight saving', () => {
  assert.equal(new Date(startOfDayNY(Date.parse('2026-12-15T03:00:00Z'))).toISOString(), '2026-12-14T05:00:00.000Z');
  assert.equal(new Date(startOfDayNY(Date.parse('2026-07-04T15:00:00Z'))).toISOString(), '2026-07-04T04:00:00.000Z');
});

test('monthly value', () => {
  assert.equal(monthlyCents({ amount: 2900, interval: 'year' }), 2900 / 12);
  assert.equal(monthlyCents({ amount: 399, interval: 'month', intervalCount: 3 }), 133);
  assert.equal(monthlyCents(null), 0);
});
