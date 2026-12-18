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
const FEATURES = ['link', 'card', 'paste', 'photo', 'over25', 'theme', 'familyInvite', 'familyJoined', 'familyShared'];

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
    const life = data.lifecycle?.[h.box] || null;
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
      life,
      hasSubscriptionRecord: memberEnts.some((e) => e.subscriptionId),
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

  // ---------- A009: segments (raw counts with %), and lifecycle measured from its release ----------
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  const seg = (name, list, of) => ({
    name,
    households: list.length,
    pctOf: of == null ? null : pct(list.length, of),
    activated: count(list, (h) => h.activatedAt != null),
    deeper: count(list, (h) => h.deeperAt != null),
    notChecked: count(list, (h) => !h.checked),
  });
  const eligibleHH = genuine.filter((h) => !h.founding);
  const segments = [
    { key: 'genuine', level: 0, ...seg('Genuine households', genuine, null) },
    { key: 'founding', level: 1, ...seg('Founding families (free for life)', genuine.filter((h) => h.founding), genuine.length) },
    { key: 'eligible', level: 1, ...seg('Commercially eligible', eligibleHH, genuine.length) },
    { key: 'trial', level: 2, ...seg('On trial', eligibleHH.filter((h) => h.trial), eligibleHH.length) },
    { key: 'free', level: 2, ...seg('Free', eligibleHH.filter((h) => !h.trial && !h.paying), eligibleHH.length) },
    { key: 'paying', level: 2, ...seg('Paying', eligibleHH.filter((h) => h.paying), eligibleHH.length) },
    ...CLASSES.filter((c) => c !== 'genuine').map((c) => ({
      key: c, level: 0, excluded: true, ...seg(`Excluded: ${CLASS_NAMES[c]}`, households.filter((h) => h.cls === c), null),
    })),
  ];

  const lifeFrom = typeof data.lifecycleFrom === 'number' ? data.lifecycleFrom : null;
  let lifecycle = { started: false };
  if (lifeFrom) {
    const after = (t, start) => typeof t === 'number' && t >= start;
    const funnel = (list) => {
      const d = list.length;
      const n = (test) => { const k = count(list, test); return { n: k, pct: pct(k, d) }; };
      const occ = list.map((h) => h.life?.occasions || 0).filter((x) => x > 0).sort((a, b) => a - b);
      const features = Object.fromEntries(FEATURES.map((f) => [f, {
        ...n((h) => h.life?.plusUsed?.[f] != null),
        byPlan: list.reduce((o, h) => {
          if (h.life?.plusUsed?.[f] == null) return o;
          const k = h.life.plusUsedPlan?.[f] || 'unknown';
          o[k] = (o[k] || 0) + 1;
          return o;
        }, {}),
      }]));
      return {
        denominator: d,
        v1: n((h) => after(h.life?.recipe, h.life?.lifecycleSince ?? lifeFrom)),
        v1Before: n((h) => h.life?.recipe === 'before' || (typeof h.life?.recipe === 'number' && h.life.recipe < (h.life?.lifecycleSince ?? lifeFrom))),
        v2: n((h) => h.life?.personalList != null),
        v3checked: n((h) => h.life?.listChecked != null),
        v3printStarted: n((h) => h.life?.listPrinted != null),
        v4any: n((h) => (h.life?.occasions || 0) >= 1),
        v4repeat: n((h) => (h.life?.occasions || 0) >= 2),
        v4median: occ.length ? occ[Math.floor((occ.length - 1) / 2)] : 0,
        features,
        newlyPaying: n((h) => h.paying && after(h.firstPaidAt, lifeFrom)),
      };
    };
    const observed = eligibleHH.filter((h) => h.life?.lifecycleSince != null);
    // New cohort: signed up since measurement began AND observed from the start (no activity before its
    // lifecycleSince). New sign-ups that aren't fully observed (an older app session, or not opened yet)
    // are counted apart rather than shown as zero activity.
    const signedUpSince = eligibleHH.filter((h) => typeof h.created === 'number' && h.created >= lifeFrom);
    const cohort = signedUpSince.filter((h) => h.life?.lifecycleSince != null && h.life?.earlier === false);
    const exposed = eligibleHH.filter((h) => h.life?.samplePrompt?.firstShownAt != null);
    const sp = (h) => h.life.samplePrompt;
    lifecycle = {
      started: true,
      from: lifeFrom,
      fromLabel: dayLabel(lifeFrom),
      eligible: eligibleHH.length,
      notYetObserved: eligibleHH.length - observed.length,
      cohortIncomplete: signedUpSince.length - cohort.length,
      observed: funnel(observed),
      cohort: funnel(cohort),
      // M001: new households making a grocery list within 24 hours of signing up (only those signed up 24h+ ago)
      firstListIn24h: (() => {
        const old = cohort.filter((h) => now - h.created >= 864e5);
        const quick = (h) => typeof h.life?.list === 'number' && h.life.list - h.created <= 864e5;
        const part = (list) => ({ n: list.filter(quick).length, of: list.length });
        const n = old.filter(quick).length;
        return {
          n, of: old.length, pct: old.length ? Math.round((n / old.length) * 100) : 0,
          guided: part(old.filter((h) => h.life?.guide?.startedAt != null)),
          notGuided: part(old.filter((h) => h.life?.guide?.startedAt == null)),
        };
      })(),
      tips: Object.fromEntries(['checkoff', 'pantry', 'snap'].map((id) => [id, {
        shown: count(eligibleHH, (h) => h.life?.tips?.[id]?.shownAt != null),
        tapped: count(eligibleHH, (h) => h.life?.tips?.[id]?.action === 'tap'),
        closed: count(eligibleHH, (h) => h.life?.tips?.[id]?.action === 'close'),
      }])),
      guide: {
        started: count(eligibleHH, (h) => h.life?.guide?.startedAt != null),
        skipped: count(eligibleHH, (h) => h.life?.guide?.skippedAt != null),
        reachedList: count(eligibleHH, (h) => h.life?.guide?.listAt != null),
      },
      invitePrompt: {
        shown: count(eligibleHH, (h) => h.life?.invitePrompt?.firstShownAt != null),
        tapped: count(eligibleHH, (h) => h.life?.invitePrompt?.action === 'tap'),
        dismissed: count(eligibleHH, (h) => h.life?.invitePrompt?.action === 'dismiss'),
        thenInvited: count(eligibleHH, (h) => h.life?.invitePrompt?.firstShownAt != null && h.life?.invited > h.life.invitePrompt.firstShownAt),
        thenJoined: count(eligibleHH, (h) => h.life?.invitePrompt?.firstShownAt != null && h.life?.joined > h.life.invitePrompt.firstShownAt),
      },
      samplePrompt: {
        exposed: exposed.length,
        chose: count(exposed, (h) => sp(h).action === 'add'),
        dismissed: count(exposed, (h) => sp(h).action === 'dismiss'),
        thenV1: count(exposed, (h) => typeof h.life?.recipe === 'number' && h.life.recipe > sp(h).firstShownAt),
        thenV2: count(exposed, (h) => typeof h.life?.personalList === 'number' && h.life.personalList > sp(h).firstShownAt),
      },
    };
  }
  const foundingWithSubscription = households
    .filter((h) => h.founding && h.hasSubscriptionRecord)
    .map((h) => ({ email: h.email, cls: h.cls }));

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
    segments,
    lifecycle,
    foundingWithSubscription,
    classes,
    sources,
    review,
  };
}

module.exports = { buildReport, startOfDayNY, monthlyCents, CLASSES, _test: { householdsOf, earliest, latest } };
