// Terms acceptance, Privacy acknowledgment and optional email preferences (A008).
//
// consents/{uid}  (server writes only; the account's owner can read it)
//   terms:     { version, at, source }        version = the Terms' "Last updated" date
//   privacy:   { version, at, source }        acknowledged separately from email choices
//   marketing: { status: 'opted_in' | 'opted_out', at, source, wording }
//              missing = never chosen = not opted in. Sources: signup | prompt | account | unsubscribe_link | one_click
//   unsubToken: the account's unsubscribe code (random; also in unsubscribeTokens/{token})
// consents/{uid}/consentHistory/{autoId}  append-only: { type, value, version|wording, at, source }
// unsubscribeTokens/{token} = { uid }       server-only lookup for unsubscribe links
//
// Rules: every write happens here, tied to the signed-in account (request.auth.uid), so no one can
// change another account's records. Versions and times come from this file and the server clock,
// never from the browser. Optional emails are never required for anything.
//
// Nothing here sends email. marketingAllowed() and marketingHeaders() are for future promotional
// sending, which must check eligibility at the moment of sending.

const { onCall, onRequest, HttpsError } = require('firebase-functions/https');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');
const crypto = require('crypto');

const TERMS_VERSION = '2026-12-14';
const PRIVACY_VERSION = '2026-12-17'; // must match privacy.html "Last updated"
const MARKETING_WORDING = 'mkt-v2'; // the wording shown where people say yes (must match app/js/data/consents.js)
const MARKETING_TEXT = {
  'mkt-v1': 'Email me helpful tips, product updates and occasional offers from RebzList. I can unsubscribe at any time. (Optional)',
  'mkt-v2': 'Yes, email me tips for my first week, a heads-up before my trial ends, and occasional updates and offers. Unsubscribe anytime. (Optional)',
};
const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
const ONE_CLICK_URL = 'https://us-central1-rebzlist.cloudfunctions.net/unsubscribeOneClick';
const PAGE_URL = 'https://rebzlist.com/unsubscribe.html';

const db = () => admin.firestore();
const now = () => admin.firestore.FieldValue.serverTimestamp();
const ref = (uid) => db().collection('consents').doc(uid);
const history = (uid) => ref(uid).collection('consentHistory');
const ms = (t) => (t?.toMillis ? t.toMillis() : null);

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Adds the unsubscribe code inside a transaction if the account has none yet. */
function ensureToken(tx, uid, current) {
  if (current.unsubToken) return current.unsubToken;
  const token = newToken();
  tx.set(db().collection('unsubscribeTokens').doc(token), { uid });
  return token;
}

/** What the browser may see of its own record (no unsubscribe code needed there). */
function publicView(data = {}) {
  return {
    terms: data.terms ? { version: data.terms.version, at: ms(data.terms.at) } : null,
    privacy: data.privacy ? { version: data.privacy.version, at: ms(data.privacy.at) } : null,
    marketing: data.marketing ? { status: data.marketing.status, at: ms(data.marketing.at), source: data.marketing.source } : null,
    termsCurrent: data.terms?.version === TERMS_VERSION,
  };
}

/** Small per-key limiter (same pattern as the email limits in index.js). */
async function allowed(key, { gapSeconds = 0, perDay }) {
  const r = db().collection('emailLog').doc(`consent_${key}`.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 400));
  const today = new Date().toISOString().slice(0, 10);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(r);
    const log = snap.exists ? snap.data() : {};
    const t = Date.now();
    if (gapSeconds && log.last && t - log.last < gapSeconds * 1000) return false;
    const count = log.day === today ? log.count || 0 : 0;
    if (count >= perDay) return false;
    tx.set(r, { last: t, day: today, count: count + 1, expireAt: admin.firestore.Timestamp.fromMillis(t + 30 * 864e5) });
    return true;
  });
}

// ---------- Recording at sign-up (and from the acceptance screen or the existing-user prompt) ----------

/**
 * { termsAccepted: true, marketing: true|false, source: 'signup'|'prompt' }
 * Idempotent: the same Terms/Privacy version is recorded once, however often this is retried.
 * The email choice made here only counts if the account has never chosen before, so a late retry
 * of a sign-up request can't overwrite a change made since on the Account screen or by unsubscribing.
 */
exports.recordConsents = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (request.data?.termsAccepted !== true) {
    throw new HttpsError('invalid-argument', 'Please agree to the Terms of Service to continue.');
  }
  const uid = request.auth.uid;
  const source = request.data?.source === 'prompt' ? 'prompt' : 'signup';
  const wantsEmail = request.data?.marketing === true;
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref(uid));
    const current = snap.exists ? snap.data() : {};
    const changes = {};
    const events = [];
    if (current.terms?.version !== TERMS_VERSION) {
      changes.terms = { version: TERMS_VERSION, at: now(), source };
      events.push({ type: 'terms', value: 'accepted', version: TERMS_VERSION, source });
    }
    if (current.privacy?.version !== PRIVACY_VERSION) {
      changes.privacy = { version: PRIVACY_VERSION, at: now(), source };
      events.push({ type: 'privacy', value: 'acknowledged', version: PRIVACY_VERSION, source });
    }
    if (!current.marketing) {
      // The first choice is recorded either way: declining is a choice too (not opted in).
      const status = wantsEmail ? 'opted_in' : 'opted_out';
      changes.marketing = { status, at: now(), source, wording: MARKETING_WORDING };
      events.push({ type: 'marketing', value: status, wording: MARKETING_WORDING, source });
    }
    const token = ensureToken(tx, uid, current);
    if (!current.unsubToken) changes.unsubToken = token;
    if (Object.keys(changes).length) tx.set(ref(uid), changes, { merge: true });
    events.forEach((e) => tx.set(history(uid).doc(), { ...e, at: now() }));
    return { changed: events.length };
  });
  const snap = await ref(uid).get();
  return { ...publicView(snap.data()), changed: result.changed };
});

// ---------- The Account screen's switch ----------

/**
 * { optIn: true|false, basedOn: <marketing.at in ms the screen was showing, or null> }
 * If the preference changed since the screen loaded (another device, an unsubscribe link), the
 * change is refused with 'aborted' and the current state is returned, so nothing stale wins.
 */
exports.setEmailPreference = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const uid = request.auth.uid;
  if (typeof request.data?.optIn !== 'boolean') throw new HttpsError('invalid-argument', 'Choose on or off.');
  const status = request.data.optIn ? 'opted_in' : 'opted_out';
  const basedOn = typeof request.data.basedOn === 'number' ? request.data.basedOn : null;
  const source = request.data?.source === 'card' ? 'card' : 'account'; // Account switch, or the one-time card (M001)
  const outcome = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref(uid));
    const current = snap.exists ? snap.data() : {};
    const seen = ms(current.marketing?.at);
    if ((seen ?? null) !== basedOn) return 'stale';
    if (current.marketing?.status === status) return 'same';
    const token = ensureToken(tx, uid, current);
    tx.set(ref(uid), {
      marketing: { status, at: now(), source, wording: MARKETING_WORDING },
      ...(current.unsubToken ? {} : { unsubToken: token }),
    }, { merge: true });
    tx.set(history(uid).doc(), { type: 'marketing', value: status, wording: MARKETING_WORDING, source, at: now() });
    return 'saved';
  });
  const view = publicView((await ref(uid).get()).data());
  if (outcome === 'stale') {
    throw new HttpsError('aborted', 'Your email preference changed somewhere else. Here’s the current setting.', view);
  }
  return view;
});

/** The signed-in account's own record (read-only). */
exports.myConsents = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return publicView((await ref(request.auth.uid).get()).data());
});

// ---------- Unsubscribe (no sign-in) ----------

/** Turns optional emails off for the account behind a token. Only ever turns them off. */
async function unsubscribeToken(token, source) {
  if (!TOKEN.test(String(token || ''))) return false;
  const lookup = await db().collection('unsubscribeTokens').doc(token).get();
  const uid = lookup.exists ? lookup.data().uid : null;
  if (!uid) return false;
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref(uid));
    const current = snap.exists ? snap.data() : {};
    if (current.unsubToken !== token) return; // replaced or removed
    if (current.marketing?.status === 'opted_out') return; // already off: nothing to record
    tx.set(ref(uid), { marketing: { status: 'opted_out', at: now(), source, wording: current.marketing?.wording || MARKETING_WORDING } }, { merge: true });
    tx.set(history(uid).doc(), { type: 'marketing', value: 'opted_out', source, at: now() });
  });
  return true;
}

/**
 * The page rebzlist.com/unsubscribe.html calls this when the person taps the button (a POST).
 * Same answer whether or not the code exists, so codes can't be tested. Codes are never logged.
 */
exports.unsubscribe = onCall(async (request) => {
  // Limited per network, keyed by a one-way hash so no IP address is stored.
  const ip = crypto.createHash('sha256').update(`rebzlist-unsub:${request.rawRequest?.ip || 'unknown'}`).digest('hex').slice(0, 24);
  if (!(await allowed(`unsub_${ip}`, { gapSeconds: 1, perDay: 200 }))) {
    throw new HttpsError('resource-exhausted', 'Too many tries. Please try again in a minute.');
  }
  try {
    await unsubscribeToken(request.data?.token, 'unsubscribe_link');
  } catch (error) {
    logger.error('Unsubscribe failed', { error: error.message }); // never the code
    throw new HttpsError('internal', 'That didn’t go through. Please try again.');
  }
  return { ok: true };
});

/**
 * One-click unsubscribe for mail apps (RFC 8058): the List-Unsubscribe header points here and the
 * mail app POSTs "List-Unsubscribe=One-Click". Opening it (GET) changes nothing. Separate from the
 * page people see. The code arrives in the address, as the standard requires; this function never
 * logs it, but Google Cloud's own request logs may record addresses (visible only to the founder).
 */
exports.unsubscribeOneClick = onRequest(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (req.method !== 'POST') {
    res.set('Allow', 'POST');
    res.status(405).send('To unsubscribe, use the link in the email.');
    return;
  }
  try {
    await unsubscribeToken(String(req.query.t || ''), 'one_click');
  } catch (error) {
    logger.error('One-click unsubscribe failed', { error: error.message });
    res.status(500).send('Please try again.');
    return;
  }
  res.status(200).send('You’re unsubscribed.');
});

// ---------- For future promotional sending (not used yet) ----------

/** True only if the account has opted in right now. Check immediately before every send. */
async function marketingAllowed(uid) {
  const snap = await ref(uid).get();
  return snap.exists && snap.data().marketing?.status === 'opted_in';
}

/** Headers a future promotional email must carry (Gmail/Yahoo one-click unsubscribe). */
function marketingHeaders(token) {
  return {
    'List-Unsubscribe': `<${ONE_CLICK_URL}?t=${token}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}
const unsubscribePageLink = (token) => `${PAGE_URL}?t=${token}`;

// ---------- Terms acceptance on server operations ----------

/**
 * Server-side check for accounts created after config/app.consentRequiredFrom (set at release):
 * they must have accepted the current Terms before Plus checkout, web-link import or Snap a card.
 * Accounts created before that date are never blocked (they get the in-app prompt instead).
 */
async function requireTerms(uid) {
  const cfg = await db().doc('config/app').get();
  const from = ms(cfg.exists ? cfg.data().consentRequiredFrom : null);
  if (!from) return;
  const user = await admin.auth().getUser(uid);
  if (Date.parse(user.metadata.creationTime) < from) return;
  const snap = await ref(uid).get();
  if (!snap.exists || !snap.data().terms) {
    throw new HttpsError('failed-precondition', 'Please accept the Terms of Service to continue.');
  }
}

// ---------- Admin: who may receive optional emails right now ----------

async function requireAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!(await db().collection('admins').doc(request.auth.uid).get()).exists) {
    throw new HttpsError('permission-denied', 'Not an admin account.');
  }
}

/** Households tagged Test (by their box), and which box each account belongs to. */
async function testBoxes() {
  const [tags, households] = await Promise.all([db().collection('reportTags').get(), db().collection('households').get()]);
  const test = new Set(tags.docs.filter((d) => d.data().cls === 'test').map((d) => d.id));
  const boxOf = new Map();
  households.forEach((h) => [h.id, ...(h.data().members || [])].forEach((uid) => boxOf.set(uid, h.id)));
  return (uid) => test.has(boxOf.get(uid) || uid);
}

/** Opted-in accounts that still exist and aren't test accounts, as of now. */
exports.marketingList = onCall(async (request) => {
  await requireAdmin(request);
  const [optedIn, isTest] = await Promise.all([
    db().collection('consents').where('marketing.status', '==', 'opted_in').get(),
    testBoxes(),
  ]);
  const rows = [];
  for (const d of optedIn.docs) {
    if (isTest(d.id)) continue;
    const user = await admin.auth().getUser(d.id).catch(() => null);
    if (!user?.email) continue; // account deleted
    rows.push({ email: user.email, since: ms(d.data().marketing.at) });
  }
  rows.sort((a, b) => a.email.localeCompare(b.email));
  return { generatedAt: Date.now(), rows };
});

/** "Check before sending": which of these addresses may receive optional emails right now. */
exports.checkEligibility = onCall(async (request) => {
  await requireAdmin(request);
  const list = [...new Set((request.data?.emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))].slice(0, 500);
  const isTest = await testBoxes();
  const results = [];
  for (const email of list) {
    const user = await admin.auth().getUserByEmail(email).catch(() => null);
    if (!user) { results.push({ email, eligible: false, reason: 'no account' }); continue; }
    if (isTest(user.uid)) { results.push({ email, eligible: false, reason: 'test account' }); continue; }
    const ok = await marketingAllowed(user.uid);
    results.push({ email, eligible: ok, reason: ok ? 'opted in' : 'not opted in' });
  }
  return { checkedAt: Date.now(), results };
});

module.exports = {
  ...exports,
  TERMS_VERSION, PRIVACY_VERSION, MARKETING_WORDING, MARKETING_TEXT,
  marketingAllowed, marketingHeaders, unsubscribePageLink, requireTerms, testBoxes,
  _test: { unsubscribeToken, publicView, TOKEN },
};
