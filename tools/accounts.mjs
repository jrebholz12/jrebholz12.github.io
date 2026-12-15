// RebzList account tool, run by the founder in Google Cloud Shell (it uses his own Google sign-in;
// no keys). Not part of the website.
//
//   node accounts.mjs list                 shows every account; changes nothing
//   node accounts.mjs delete EMAIL EMAIL…  removes those accounts and everything they left behind
//
// For each account deleted: the sign-in, its recipe box (users/{uid} and everything under it),
// its photos, its sign-up record, Plus record, family invites, sent recipes and share links,
// and its place in any family box it had joined.
// It refuses admins, and anyone who owns a family box that other people are still in.

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

initializeApp({ credential: applicationDefault(), projectId: 'rebzlist', storageBucket: 'rebzlist.firebasestorage.app' });
const auth = getAuth();
const db = getFirestore();
const bucket = getStorage().bucket();

const [command, ...args] = process.argv.slice(2);
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : '—');

async function allUsers() {
  const users = [];
  let page;
  do {
    page = await auth.listUsers(1000, page?.pageToken);
    users.push(...page.users);
  } while (page.pageToken);
  return users.sort((a, b) => new Date(a.metadata.creationTime) - new Date(b.metadata.creationTime));
}

async function describe(u) {
  const [recipes, owned, memberOf, entitlement, admin] = await Promise.all([
    db.collection(`users/${u.uid}/recipes`).count().get().then((s) => s.data().count),
    db.doc(`households/${u.uid}`).get(),
    db.collection('households').where('members', 'array-contains', u.uid).get(),
    db.doc(`entitlements/${u.uid}`).get(),
    db.doc(`admins/${u.uid}`).get(),
  ]);
  let family = '';
  if (owned.exists) family = `owns a family box (${(owned.data().members || []).length} people)`;
  else if (!memberOf.empty) family = 'in someone else’s family box';
  const plan = entitlement.exists ? (entitlement.data().status || 'plus record') : '';
  return { u, recipes, family, plan, admin: admin.exists, owned, memberOf };
}

if (command === 'list') {
  const users = await allUsers();
  console.log(`${users.length} accounts (oldest first). Nothing has been changed.\n`);
  for (const u of users) {
    const d = await describe(u);
    const notes = [d.admin ? 'ADMIN' : '', d.family, d.plan ? `plan: ${d.plan}` : ''].filter(Boolean).join(' · ');
    console.log(`${(u.email || '(no email)').padEnd(38)} joined ${day(u.metadata.creationTime)}  last in ${day(u.metadata.lastSignInTime)}  ${String(d.recipes).padStart(3)} recipes  ${notes}`);
  }
} else if (command === 'delete' && args.length) {
  // Matched without regard to capital letters, so two accounts that differ only in case both go.
  const users = await allUsers();
  const targets = [];
  for (const email of args) {
    const found = users.filter((x) => (x.email || '').toLowerCase() === email.trim().toLowerCase());
    if (!found.length) console.log(`✗ ${email}: no account with that email`);
    targets.push(...found.map((u) => [email, u]));
  }
  for (const [email, u] of targets) {
    const d = await describe(u);
    if (d.admin) { console.log(`✗ ${email}: is an admin, skipped`); continue; }
    const othersInOwnBox = (d.owned.exists ? d.owned.data().members || [] : []).filter((m) => m !== u.uid);
    if (othersInOwnBox.length) { console.log(`✗ ${email}: owns a family box with ${othersInOwnBox.length} other people in it, skipped`); continue; }

    // Leave any family box it joined.
    for (const h of d.memberOf.docs) {
      if (h.id === u.uid) continue;
      await h.ref.update({ members: FieldValue.arrayRemove(u.uid), [`memberInfo.${u.uid}`]: FieldValue.delete() });
    }
    // Its own recipe box and everything under it, and its own (empty) family box.
    await db.recursiveDelete(db.doc(`users/${u.uid}`));
    if (d.owned.exists) await d.owned.ref.delete();
    // Odds and ends kept elsewhere.
    for (const path of [`signups/${u.uid}`, `entitlements/${u.uid}`]) await db.doc(path).delete();
    for (const [coll, field] of [['familyInvites', 'ownerUid'], ['sharedRecipes', 'fromUid'], ['publicRecipes', 'ownerUid']]) {
      const snap = await db.collection(coll).where(field, '==', u.uid).get();
      await Promise.all(snap.docs.map((doc) => doc.ref.delete()));
    }
    // Photos, then the sign-in itself.
    await bucket.deleteFiles({ prefix: `users/${u.uid}/` }).catch(() => {});
    await auth.deleteUser(u.uid);
    console.log(`✓ ${email}: deleted (${d.recipes} recipes)`);
  }
} else {
  console.log('Use:  node accounts.mjs list   or   node accounts.mjs delete email1 email2 …');
}
