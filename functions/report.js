// The Business summary on the admin sign-ups page (app/signups.html): household counts,
// activation, trials, paying households and monthly recurring revenue.
//
// Pure functions with no Firebase in them, so they can be tested on their own
// (functions/test/report.test.js). signups.js gathers the data and calls buildReport().
//
// Definitions (agreed in AN-001, Dec 15, 2026):
// - Household: a family box (households/{ownerUid}: the owner and its members), or an account in
//   no family. Counted by who is in it now, so someone who signed up and later joined a family
//   is part of that family and never a household of their own.
// - A household's sign-up date is its owner's account creation date.
// - Class: genuine (no tag), founder, friends, test or other. Tags are kept per household
//   (reportTags/{boxUid}), so a tagged person who joins a genuine family doesn't take it out.
// - Founding: a member account has entitlements.founding (Plus free for life). Founding
//   households are never trials, paying or MRR, whatever else they have.
// - Initial activation: the first recipe saved, non-empty menu or grocery list made.
//   Deeper activation: a recipe saved AND a grocery list made.
//   Times come from users/{box}/settings/milestones; anything that already existed when tracking
//   began is in `before` and has no date, so it counts in totals but never as "new".
// - Paying: a member has a live paid subscription (active or past_due). New paying: the
//   household's first ever paid payment (firstPaidAt) falls in the period. Renewals, plan
//   changes and returning subscribers are never new.
// - MRR: each live paid subscription's recurring price after recurring discounts, before tax,
//   as a monthly amount (a yearly plan ÷ 12).

const CLASSES = ['genuine', 'friends', 'founder', 'test', 'other'];
const CLASS_NAMES = {
  genuine: 'Genuine', friends: 'Friends & family', founder: 'Founder', test: 'Test', other: 'Other',
};
const PAYING = new Set(['active', 'past_due']);
const TZ = 'America/New_York';
const DAY = 864e5;

/** Midnight in New York, as epoch ms, for the day that contains `ms`. */
function startOfDayNY(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const y = Number(parts.year);
  const m = Number(parts.month) - 1;
  const d = Number(parts.day);
  // New York is 4 or 5 hours behind UTC; pick the offset that lands on midnight there.
  for (const hours of [4, 5]) {
    const guess = Date.UTC(y, m, d, hours);
    const h = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(guess));
    if (Number(h) === 0) return guess;
  }
  return Date.UTC(y, m, d, 5);
}

const dayLabel = (ms) => new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric',
}).format(new Date(ms));

/** Monthly value in cents of a recurring price: { amount, interval, intervalCount }. */
function monthlyCents(recurring) {
  if (!recurring || !(recurring.amount >= 0)) return 0;
  const every = recurring.intervalCount || 1;
  const perMonth = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[recurring.interval];
  return perMonth ? (recurring.amount * perMonth) / every : 0;
}

/** The households, built from family boxes and accounts in no family. */
function householdsOf(accounts, families) {
  const inFamily = new Map(); // uid -> owner
  const list = [];
  for (const f of families) {
    const members = [...new Set([f.owner, ...(f.members || [])])].filter((uid) => accounts.has(uid));
    if (!accounts.has(f.owner)) continue; // the owner's account is gone: not a household any more
    members.forEach((uid) => inFamily.set(uid, f.owner));
    list.push({ box: f.owner, members });
  }
  for (const uid of accounts.keys()) {
    if (!inFamily.has(uid)) list.push({ box: uid, members: [uid] });
  }
  return list;
}

/** When the household reached each milestone: a time, 'before' (before tracking), or null. */
function milestoneTimes(m) {
  if (!m) return null; // not checked yet
  const at = (name) => (m[name] ? m[name] : m.before?.[name] ? 'before' : null);
  return { recipe: at('recipe'), menu: at('menu'), list: at('list') };
}

/** The earliest / latest of several times, where 'before' means "earlier than tracking". */
function earliest(times) {
  const got = times.filter((t) => t != null);
  if (!got.length) return null;
  if (got.includes('before')) return 'before';
  return Math.min(...got);
}
function latest(times) {
  if (times.some((t) => t == null)) return null; // not all reached
  const dated = times.filter((t) => t !== 'before');
  return dated.length ? Math.max(...dated) : 'before';
}

/**
 * data = {
 *   accounts: [{ uid, email, created }],              created: ms
 *   families: [{ owner, members: [uid] }],
 *   entitlements: { uid: { founding, trialEnds, status, subscriptionId, interval, recurring, firstPaidAt, firstPaidUnverified } },
 *   signups: { uid: { source, created } },
 *   milestones: { box: { since, before: { recipe, menu, list }, recipe, menu, list } },
 *   tags: { box: 'founder' | 'friends' | 'test' | 'other' },
 * }
 * All times are epoch ms. period: '7d' (the last 7 days in New York, today included) or 'all'.
 */
function buildReport(data, { now = Date.now(), period = '7d' } = {}) {
  const accounts = new Map(data.accounts.map((a) => [a.uid, a]));
  const ents = data.entitlements || {};
  const from = period === 'all' ? -Infinity : startOfDayNY(now) - 6 * DAY;
  const inPeriod = (t) => typeof t === 'number' && t >= from && t <= now;

  const households = householdsOf(accounts, data.families || []).map((h) => {
    const owner = accounts.get(h.box);
    const memberEnts = h.members.map((uid) => ents[uid] || {});
    const founding = memberEnts.some((e) => e.founding);
    const liveSubs = memberEnts.filter((e) => e.subscriptionId && PAYING.has(e.status));
    const paying = !founding && liveSubs.length > 0;
    const trial = !founding && !paying && memberEnts.some((e) => (e.trialEnds || 0) > now);
    const firstPaid = memberEnts.map((e) => e.firstPaidAt).filter((t) => typeof t === 'number');
    const times = milestoneTimes(data.milestones?.[h.box]);
    const activatedAt = times ? earliest([times.recipe, times.menu, times.list]) : null;
    const deeperAt = times ? latest([times.recipe, times.list]) : null;
    const cls = CLASSES.includes(data.tags?.[h.box]) ? data.tags[h.box] : 'genuine';
    return {
      box: h.box,
      email: owner?.email || '',
      members: h.members.length,
      memberUids: h.members,
      created: owner?.created || null,
      cls,
      founding,
      trial,
      paying,
      subs: paying ? liveSubs : [],
      firstPaidAt: firstPaid.length ? Math.min(...firstPaid) : null,
      paidDateUnknown: paying && !firstPaid.length,
      checked: !!times,
      activatedAt,
      deeperAt,
    };
  });

  const genuine = households.filter((h) => h.cls === 'genuine');
  const count = (list, test) => list.filter(test).length;
  const subs = genuine.flatMap((h) => h.subs);

  const business = {
    newHouseholds: count(genuine, (h) => inPeriod(h.created)),
    households: genuine.length,
    newActivated: count(genuine, (h) => inPeriod(h.activatedAt)),
    activated: count(genuine, (h) => h.activatedAt != null),
    activatedBeforeTracking: count(genuine, (h) => h.activatedAt === 'before'),
    newDeeper: count(genuine, (h) => inPeriod(h.deeperAt)),
    deeper: count(genuine, (h) => h.deeperAt != null),
    notChecked: count(genuine, (h) => !h.checked),
    trials: count(genuine, (h) => h.trial),
    founding: count(genuine, (h) => h.founding),
    newPaying: count(genuine, (h) => h.paying && inPeriod(h.firstPaidAt)),
    paying: count(genuine, (h) => h.paying),
    payingDateUnknown: count(genuine, (h) => h.paidDateUnknown),
    monthly: subs.filter((s) => (s.recurring?.interval || s.interval) === 'month').length,
    yearly: subs.filter((s) => (s.recurring?.interval || s.interval) === 'year').length,
    mrrCents: Math.round(subs.reduce((n, s) => n + monthlyCents(s.recurring), 0)),
    mrrMissing: subs.filter((s) => !s.recurring).length,
    currency: (subs.find((s) => s.recurring?.currency)?.recurring.currency || 'usd').toUpperCase(),
  };

  const classes = CLASSES.map((cls) => {
    const list = households.filter((h) => h.cls === cls);
    return {
      cls,
      name: CLASS_NAMES[cls],
      households: list.length,
      activated: count(list, (h) => h.activatedAt != null),
      paying: count(list, (h) => h.paying),
    };
  }).filter((c) => c.cls === 'genuine' || c.households > 0);

  // Sign-ups by source: accounts in genuine households, by where they came from.
  const genuineUids = new Set(genuine.flatMap((h) => h.memberUids));
  const rows = {};
  for (const a of accounts.values()) {
    if (!genuineUids.has(a.uid)) continue;
    const s = data.signups?.[a.uid];
    const source = s ? s.source || 'direct' : 'not tracked';
    const r = (rows[source] ||= { source, period: 0, all: 0 });
    r.all += 1;
    if (inPeriod(s?.created ?? a.created)) r.period += 1;
  }
  const sources = Object.values(rows).sort((a, b) => b.period - a.period || b.all - a.all);

  // Email permissions (A008): accounts in genuine households, from consents and their history.
  const consents = data.consents || {};
  const events = (data.consentEvents || []).filter((e) => genuineUids.has(e.uid));
  const genuineList = [...genuineUids];
  const marketingEvents = (sources, value) => events.filter((e) => e.type === 'marketing' && e.value === value
    && sources.includes(e.source) && inPeriod(e.at)).length;
  const eligible = genuineList.filter((uid) => consents[uid]?.marketing === 'opted_in').length;
  const emailPermissions = {
    accounts: genuineList.length,
    eligible,
    eligiblePct: genuineList.length ? Math.round((eligible / genuineList.length) * 1000) / 10 : 0,
    termsAccepted: genuineList.filter((uid) => consents[uid]?.terms).length,
    optInsAtSignup: marketingEvents(['signup'], 'opted_in'),
    declinedAtSignup: marketingEvents(['signup'], 'opted_out'),
    laterOptIns: marketingEvents(['account', 'prompt'], 'opted_in'),
    optOutsAccount: marketingEvents(['account'], 'opted_out'),
    optOutsLink: marketingEvents(['unsubscribe_link', 'one_click'], 'opted_out'),
  };

  const review = households
    .map((h) => ({
      box: h.box,
      email: h.email,
      members: h.members,
      created: h.created,
      cls: h.cls,
      status: h.founding ? 'founding' : h.paying ? 'paying' : h.trial ? 'trial' : 'free',
      activated: h.activatedAt != null,
    }))
    .sort((a, b) => (b.created || 0) - (a.created || 0));

  return {
    period,
    periodLabel: period === 'all' ? 'Lifetime' : `${dayLabel(from)} – ${dayLabel(now)}`,
    timeZone: TZ,
    asOf: now,
    business,
    emailPermissions,
    classes,
    sources,
    review,
  };
}

module.exports = { buildReport, startOfDayNY, monthlyCents, CLASSES, _test: { householdsOf, earliest, latest } };
