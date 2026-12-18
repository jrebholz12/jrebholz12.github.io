// Where new accounts come from, counted by platform for the sign-ups page (app/signups.html).
//
// signups/{uid} (server only; the app can't read or write it):
//   source: 'instagram' | 'facebook' | 'pinterest' | 'tiktok' | 'google.com' | 'direct' | …
//   createdAt: Timestamp      when the account was made
//
// admins/{uid} (set by hand in the Firebase console): an empty document whose id is an account
// that may open the sign-ups page.

const { onCall, HttpsError } = require('firebase-functions/https');
const admin = require('firebase-admin');
const logger = require('firebase-functions/logger');

const clean = (value) => String(value || '').toLowerCase().trim().replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'direct';

// ---------- A new account says where it came from (once, right after signing up) ----------

exports.noteSignup = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  const user = await admin.auth().getUser(uid);
  const created = new Date(user.metadata.creationTime);
  // Only brand-new accounts: an old account can't rewrite where it came from.
  if (Date.now() - created.getTime() > 60 * 60 * 1000) return { ok: false };
  const ref = admin.firestore().collection('signups').doc(uid);
  await ref.create({ source: clean(request.data?.source), createdAt: admin.firestore.Timestamp.fromDate(created) })
    .catch((error) => { if (error.code !== 6) throw error; }); // 6 = already saved
  return { ok: true };
});

// ---------- The sign-ups page: business summary and sign-ups by source, for admins only ----------
//
// reportTags/{boxUid} (server only) = { cls: 'founder' | 'friends' | 'test' | 'other', at }
//   Which households aren't genuine customers. No document: genuine.
// users/{box}/settings/milestones (written by the app, or by checkActivation below) =
//   { since, before: { recipe, menu, list }, recipe, menu, list }   see app/js/data/milestones.js

const { buildReport, CLASSES } = require('./report');

async function requireAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const isAdmin = (await admin.firestore().collection('admins').doc(request.auth.uid).get()).exists;
  if (!isAdmin) throw new HttpsError('permission-denied', 'Not an admin account.');
}

const ms = (t) => (t?.toMillis ? t.toMillis() : typeof t === 'number' ? t : null);

async function allAccounts() {
  const list = [];
  let token;
  do {
    const page = await admin.auth().listUsers(1000, token);
    list.push(...page.users);
    token = page.pageToken;
  } while (token);
  return list;
}

/** Every household's box id: family owners, and accounts in no family. */
function boxesOf(accounts, families) {
  const inFamily = new Set(families.flatMap((f) => [f.owner, ...(f.members || [])]));
  return [...new Set([...families.map((f) => f.owner), ...accounts.map((a) => a.uid).filter((uid) => !inFamily.has(uid))])];
}

async function gather() {
  const db = admin.firestore();
  const [users, households, entitlements, signups, tags, consentDocs, consentHistory] = await Promise.all([
    allAccounts(),
    db.collection('households').get(),
    db.collection('entitlements').get(),
    db.collection('signups').get(),
    db.collection('reportTags').get(),
    db.collection('consents').get(),
    // If Firestore ever asks for an index for this, the page still loads (email counts show 0).
    db.collectionGroup('consentHistory').get().catch((error) => {
      logger.warn('Consent history not read', { error: error.message });
      return { docs: [] };
    }),
  ]);
  const accounts = users.map((u) => ({ uid: u.uid, email: u.email || '', created: Date.parse(u.metadata.creationTime) }));
  const families = households.docs.map((d) => ({ owner: d.id, members: d.data().members || [] }));
  const boxes = boxesOf(accounts, families);
  const refs = boxes.map((box) => db.doc(`users/${box}/settings/milestones`));
  const snaps = refs.length ? await db.getAll(...refs) : [];
  const milestones = {};
  const lifecycle = {};
  const msMap = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, ms(v)]));
  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const m = snap.data();
    milestones[boxes[i]] = {
      before: m.before || {}, recipe: ms(m.recipe), menu: ms(m.menu), list: ms(m.list),
    };
    // A009 lifecycle fields (prospective only; recipe is the existing V1 milestone)
    const sp = m.onboarding?.samplePrompt;
    const since = ms(m.lifecycleSince);
    lifecycle[boxes[i]] = {
      lifecycleSince: since,
      // true when this household had done something before its observation began (so it isn't fully observed)
      earlier: since == null ? null : ['recipe', 'menu', 'list'].some((k) => m.before?.[k] || (m[k] && ms(m[k]) < since)),
      recipe: m.recipe ? ms(m.recipe) : m.before?.recipe ? 'before' : null,
      personalList: ms(m.personalList),
      listChecked: ms(m.listChecked),
      listPrinted: ms(m.listPrinted),
      occasions: typeof m.occasions === 'number' ? m.occasions : 0,
      plusUsed: msMap(m.plusUsed),
      plusUsedPlan: m.plusUsedPlan || {},
      samplePrompt: sp ? { version: sp.version || null, firstShownAt: ms(sp.firstShownAt), action: sp.action || null, actionAt: ms(sp.actionAt) } : null,
      // M001: first grocery list time, the guided first list and the invite prompt
      list: ms(m.list),
      guide: m.onboarding?.guide ? msMap({ startedAt: m.onboarding.guide.startedAt, skippedAt: m.onboarding.guide.skippedAt, listAt: m.onboarding.guide.listAt }) : null,
      invitePrompt: m.onboarding?.invitePrompt ? { firstShownAt: ms(m.onboarding.invitePrompt.firstShownAt), action: m.onboarding.invitePrompt.action || null } : null,
      tips: Object.fromEntries(Object.entries(m.onboarding?.tips || {}).map(([k, t]) => [k, { shownAt: ms(t?.shownAt), action: t?.action || null }])),
      invited: ms(m.plusUsed?.familyInvite),
      joined: ms(m.plusUsed?.familyJoined),
    };
  });
  const cfg = await db.doc('config/app').get();
  const lifecycleFrom = ms(cfg.exists ? cfg.data().lifecycleFrom : null);
  const ents = {};
  entitlements.forEach((d) => {
    const e = d.data();
    ents[d.id] = {
      founding: !!e.founding,
      trialEnds: ms(e.trialEnds),
      status: e.status || null,
      subscriptionId: e.subscriptionId || null,
      interval: e.interval || null,
      recurring: e.recurring || null,
      firstPaidAt: ms(e.firstPaidAt),
      firstPaidUnverified: !!e.firstPaidUnverified,
    };
  });
  const sign = {};
  signups.forEach((d) => { sign[d.id] = { source: d.data().source || 'direct', created: ms(d.data().createdAt) }; });
  const tagMap = {};
  tags.forEach((d) => { tagMap[d.id] = d.data().cls; });
  const consents = {};
  consentDocs.forEach((d) => { consents[d.id] = { terms: !!d.data().terms, marketing: d.data().marketing?.status || null }; });
  const consentEvents = consentHistory.docs.map((d) => ({
    uid: d.ref.parent.parent.id, type: d.data().type, value: d.data().value, source: d.data().source, at: ms(d.data().at),
  }));
  return { accounts, families, entitlements: ents, signups: sign, milestones, tags: tagMap, boxes, consents, consentEvents, lifecycle, lifecycleFrom };
}

exports.signupStats = onCall(async (request) => {
  await requireAdmin(request);
  const data = await gather();
  const period = request.data?.period === 'all' ? 'all' : '7d';
  const report = buildReport(data, { period });
  const billingMissing = Object.values(data.entitlements)
    .filter((e) => e.subscriptionId && (!e.recurring || (!e.firstPaidAt && !e.firstPaidUnverified))).length;
  return { ...report, billingMissing, totalAccounts: data.accounts.length };
});

// ---------- Admin: mark a household as founder, friends & family, test or other ----------

exports.setHouseholdClass = onCall(async (request) => {
  await requireAdmin(request);
  const box = String(request.data?.box || '');
  const cls = String(request.data?.cls || 'genuine');
  if (!/^[A-Za-z0-9]{10,128}$/.test(box) || !CLASSES.includes(cls)) throw new HttpsError('invalid-argument', 'Unknown household or type.');
  const ref = admin.firestore().collection('reportTags').doc(box);
  if (cls === 'genuine') await ref.delete();
  else await ref.set({ cls, at: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true };
});

// ---------- Admin: note what households already did before activation tracking began ----------

/**
 * For each household with no milestones yet, records what it already has (a saved recipe of its
 * own, a menu with recipes, a grocery list) as "before tracking", with no dates. Never overwrites
 * milestones the app has already recorded. The app does the same for each household on its next
 * visit; this covers households that haven't been back.
 */
exports.checkActivation = onCall(async (request) => {
  await requireAdmin(request);
  const db = admin.firestore();
  const { boxes } = await gather();
  let checked = 0;
  for (const box of boxes) {
    const ref = db.doc(`users/${box}/settings/milestones`);
    if ((await ref.get()).exists) continue;
    const [recipes, menu, list] = await Promise.all([
      db.collection(`users/${box}/recipes`).select('sample').get(),
      db.doc(`users/${box}/menu/current`).get(),
      db.doc(`users/${box}/groceryLists/current`).get(),
    ]);
    const hasList = list.exists && (list.data().items || []).length > 0;
    const before = {
      recipe: recipes.docs.some((d) => d.data().sample !== true),
      menu: (menu.exists && (menu.data().items || []).length > 0) || hasList,
      list: hasList,
    };
    await ref.create({ since: admin.firestore.FieldValue.serverTimestamp(), before, by: 'server' })
      .catch((error) => { if (error.code !== 6) throw error; }); // 6: the app got there first
    checked += 1;
  }
  return { checked };
});
