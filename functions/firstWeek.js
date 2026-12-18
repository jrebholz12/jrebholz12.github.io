// First-week emails (M001): three short emails, only to people opted in to optional emails right now.
//
//   first_list   ~1 day after sign-up, if the household has no grocery list yet
//   invite       3+ days after sign-up, has a list, box owner, nobody else in the box, on the Plus trial
//   trial_ending 3 days before the owner's Plus trial ends, never paid, not founding
//
// Each is sent at most once per person: lifecycleEmails/{uid} = { first_list: Timestamp, ... }
// (server-only; the app can't read or write it). Sending runs only when config/app.firstWeekEmails
// is "on". Consent is checked again immediately before every send, and test accounts are skipped.

const admin = require('firebase-admin');
const emails = require('./emails');
const consents = require('./consents');

const DAY = 864e5;
const db = () => admin.firestore();
const ms = (t) => (t?.toMillis ? t.toMillis() : null);
const KINDS = ['first_list', 'invite', 'trial_ending'];

function endDate(millis) {
  return new Date(millis).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
}

/** Which email (if any) this opted-in person is due today. */
async function dueFor(uid, user, now) {
  const created = Date.parse(user.metadata?.creationTime || '') || 0;
  const age = now - created;
  const sent = (await db().doc(`lifecycleEmails/${uid}`).get()).data() || {};
  // Which box they use: a family box they're in, else their own.
  const fam = await db().collection('households').where('members', 'array-contains', uid).get();
  const household = fam.docs[0]?.data() || null;
  const box = household?.ownerUid || uid;
  const isOwner = box === uid;
  const milestones = (await db().doc(`users/${box}/settings/milestones`).get()).data() || {};
  const hasList = !!milestones.list || !!milestones.before?.list;
  const ent = (await db().doc(`entitlements/${box}`).get()).data() || {};
  const trialEnds = ms(ent.trialEnds);
  const paid = !!(ent.subscriptionId || ent.firstPaidAt || ent.lastPayment);
  const onTrial = !ent.founding && !paid && trialEnds && trialEnds > now;

  if (!sent.first_list && !hasList && age >= 20 * 3600e3 && age < 4 * DAY) return { kind: 'first_list' };
  const alone = (household?.members?.length || 1) <= 1 && !Object.keys(household?.pending || {}).length;
  if (!sent.invite && hasList && isOwner && alone && onTrial && age >= 3 * DAY && age < 10 * DAY) return { kind: 'invite' };
  if (!sent.trial_ending && isOwner && onTrial && trialEnds - now > 2 * DAY && trialEnds - now <= 3 * DAY) {
    return { kind: 'trial_ending', endDate: endDate(trialEnds) };
  }
  return null;
}

function build(kind, { firstName, endDate: end, unsubUrl }) {
  if (kind === 'first_list') return emails.firstListEmail({ firstName, unsubUrl });
  if (kind === 'invite') return emails.inviteEmail({ firstName, unsubUrl });
  return emails.trialEndingEmail({ firstName, endDate: end, unsubUrl });
}

async function firstNameOf(uid) {
  const data = (await db().doc(`users/${uid}`).get()).data() || {};
  return String(data.myName || '').trim().split(/\s+/)[0] || '';
}

/** The daily run. send(to, message) delivers one email. Returns a small summary for the logs. */
async function runDaily(send, now = Date.now()) {
  const cfg = (await db().doc('config/app').get()).data() || {};
  if (cfg.firstWeekEmails !== 'on') return { skipped: 'off' };
  if (!emails.hasPostalAddress()) return { skipped: 'no postal address in the footer yet' }; // required by law
  const [optedIn, isTest] = await Promise.all([
    db().collection('consents').where('marketing.status', '==', 'opted_in').get(),
    consents.testBoxes(),
  ]);
  const summary = { checked: 0, sent: { first_list: 0, invite: 0, trial_ending: 0 }, failed: 0 };
  for (const doc of optedIn.docs.slice(0, 500)) {
    const uid = doc.id;
    summary.checked += 1;
    if (isTest(uid)) continue;
    const user = await admin.auth().getUser(uid).catch(() => null);
    if (!user?.email) continue;
    const due = await dueFor(uid, user, now).catch(() => null);
    if (!due) continue;
    if (!(await consents.marketingAllowed(uid))) continue; // checked again right before sending
    const token = (await db().doc(`consents/${uid}`).get()).data()?.unsubToken;
    if (!token) continue; // every opted-in account has one; without it there's no way to unsubscribe
    const message = build(due.kind, { firstName: await firstNameOf(uid), endDate: due.endDate, unsubUrl: consents.unsubscribePageLink(token) });
    message.headers = consents.marketingHeaders(token);
    try {
      // Claim first, so a retry or a second run never sends the same email twice.
      const claimed = await db().runTransaction(async (tx) => {
        const ref = db().doc(`lifecycleEmails/${uid}`);
        const snap = await tx.get(ref);
        if (snap.exists && snap.data()[due.kind]) return false;
        tx.set(ref, { [due.kind]: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        return true;
      });
      if (!claimed) continue;
      await send(user.email, message);
      summary.sent[due.kind] += 1;
    } catch (error) {
      summary.failed += 1;
    }
  }
  return summary;
}

/** Test sends: all three, to the admin's own address only, marked [Test]. Records nothing. */
async function sendTests(send, uid) {
  const user = await admin.auth().getUser(uid);
  const consent = (await db().doc(`consents/${uid}`).get()).data() || {};
  const unsubUrl = consent.unsubToken ? consents.unsubscribePageLink(consent.unsubToken) : 'https://rebzlist.com/unsubscribe.html';
  const firstName = await firstNameOf(uid);
  const sample = endDate(Date.now() + 3 * DAY);
  for (const kind of KINDS) {
    const message = build(kind, { firstName, endDate: sample, unsubUrl });
    message.subject = `[Test] ${message.subject}`;
    if (consent.unsubToken) message.headers = consents.marketingHeaders(consent.unsubToken);
    await send(user.email, message);
  }
  return { sentTo: user.email, count: KINDS.length };
}

module.exports = { runDaily, sendTests, _test: { dueFor, build, endDate } };
