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

// ---------- The sign-ups page: counts by source, for admins only ----------

exports.signupStats = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const db = admin.firestore();
  const isAdmin = (await db.collection('admins').doc(request.auth.uid).get()).exists;
  if (!isAdmin) throw new HttpsError('permission-denied', 'Not an admin account.');

  const now = Date.now();
  const weekAgo = now - 7 * 864e5;
  const rows = {};
  const row = (source) => (rows[source] ||= { source, week: 0, all: 0, paying: 0 });

  const [signups, entitlements, users] = await Promise.all([
    db.collection('signups').get(),
    db.collection('entitlements').get(),
    admin.auth().listUsers(1000),
  ]);
  const paying = new Set(entitlements.docs
    .filter((d) => d.data().subscriptionId && ['active', 'trialing', 'past_due'].includes(d.data().status))
    .map((d) => d.id));

  const tracked = new Set();
  signups.forEach((doc) => {
    const { source, createdAt } = doc.data();
    const r = row(source || 'direct');
    r.all += 1;
    if (createdAt && createdAt.toMillis() >= weekAgo) r.week += 1;
    if (paying.has(doc.id)) r.paying += 1;
    tracked.add(doc.id);
  });

  // Accounts with no source saved (made before tracking started, or the note didn't arrive).
  users.users.forEach((u) => {
    if (tracked.has(u.uid)) return;
    const r = row('not tracked');
    r.all += 1;
    if (new Date(u.metadata.creationTime).getTime() >= weekAgo) r.week += 1;
    if (paying.has(u.uid)) r.paying += 1;
  });

  const list = Object.values(rows).sort((a, b) => b.week - a.week || b.all - a.all);
  return { rows: list, totalAccounts: users.users.length, asOf: new Date(now).toISOString() };
});
