// RebzList account tool, run by the founder in Google Cloud Shell (it uses his own Google sign-in;
// no keys). Not part of the website.
//
//   node accounts.mjs list                 shows every account; changes nothing
//   node accounts.mjs delete EMAIL EMAIL…  removes those accounts and everything they left behind
//   node accounts.mjs inventory            maps what's stored in Firestore and Storage and flags
//                                          anything the app no longer uses; changes nothing
//   node accounts.mjs cleanup [--yes]      removes the old site's leftovers and account folders with
//                                          no sign-in; without --yes it only shows what it would do,
//                                          and with --yes it saves a copy of everything first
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

// ---------- What's stored, compared with what the app uses (read-only) ----------

// Everything the current code reads or writes. Paths use {id} for any document id.
const KNOWN = {
  users: 'each account’s recipe box', households: 'family boxes', familyInvites: 'family invitations',
  sharedRecipes: 'recipes sent by email', publicRecipes: 'share links', entitlements: 'Plus subscriptions',
  config: 'launch switches', admins: 'admin accounts', signups: 'sign-up sources', emailLog: 'email and daily-limit counters',
  reportTags: 'admin page household types', consents: 'Terms acceptance and email preferences',
  unsubscribeTokens: 'unsubscribe link codes', lifecycleEmails: 'which first-week emails were sent',
};
const KNOWN_IN_BOX = {
  recipes: 'recipe cards', trash: 'Recently deleted', 'menu/current': 'this week’s menu',
  'groceryLists/current': 'the grocery list', 'settings/made': 'made counts', 'settings/ratings': 'star ratings',
  'settings/milestones': 'first recipe, menu and list dates',
  'settings/sections': 'store sections', 'settings/staples': 'always-on-hand items', 'settings/sharedPhotos': 'photos used by share links',
};
const OLD_SITE = { 'data/recipeList': 'the old site’s recipe list (already copied into recipe cards)' };

async function inventory() {
  const authUids = new Set((await allUsers()).map((u) => u.uid));
  console.log('FIRESTORE: top-level collections\n');
  const unknownTop = [];
  for (const c of await db.listCollections()) {
    const n = (await c.count().get()).data().count;
    if (KNOWN[c.id]) console.log(`  ✓ ${c.id.padEnd(16)} ${String(n).padStart(5)} docs  ${KNOWN[c.id]}`);
    else { unknownTop.push(c.id); console.log(`  ? ${c.id.padEnd(16)} ${String(n).padStart(5)} docs  NOT USED by the current app`); }
  }

  console.log('\nINSIDE EACH ACCOUNT (users/{id})\n');
  const tally = {};       // path → count of accounts that have it
  const orphans = [];     // users/{id} with no sign-in behind it
  const userDocs = await db.collection('users').listDocuments();
  for (const ref of userDocs) {
    if (!authUids.has(ref.id)) orphans.push(ref.id);
    for (const sub of await ref.listCollections()) {
      const docs = await sub.listDocuments();
      if (sub.id === 'recipes' || sub.id === 'trash') { tally[sub.id] = (tally[sub.id] || 0) + 1; continue; }
      for (const d of docs) tally[`${sub.id}/${d.id}`] = (tally[`${sub.id}/${d.id}`] || 0) + 1;
    }
  }
  for (const [path, n] of Object.entries(tally).sort()) {
    const mark = KNOWN_IN_BOX[path] ? '✓' : OLD_SITE[path] ? '~' : '?';
    const what = KNOWN_IN_BOX[path] || OLD_SITE[path] || 'NOT USED by the current app';
    console.log(`  ${mark} ${path.padEnd(24)} in ${String(n).padStart(3)} accounts  ${what}`);
  }
  console.log(`\n  ${userDocs.length} account folders; ${orphans.length} with no sign-in behind them${orphans.length ? ': ' + orphans.join(', ') : ''}`);

  // Other collections whose documents belong to one account.
  const loose = [];
  for (const [coll, field] of [['households', null], ['signups', null], ['entitlements', null], ['consents', null], ['lifecycleEmails', null], ['unsubscribeTokens', 'uid'], ['familyInvites', 'ownerUid'], ['sharedRecipes', 'fromUid'], ['publicRecipes', 'ownerUid']]) {
    for (const d of (await db.collection(coll).get()).docs) {
      const owner = field ? d.get(field) : d.id;
      if (owner && !authUids.has(owner)) loose.push(`${coll}/${d.id}`);
    }
  }
  console.log(`  ${loose.length} records elsewhere that belong to a deleted account${loose.length ? ':\n    ' + loose.join('\n    ') : ''}`);

  console.log('\nSTORAGE (photos)\n');
  const [files] = await bucket.getFiles();
  const byTop = {};
  let orphanPhotos = 0, orphanBytes = 0, bytes = 0;
  for (const f of files) {
    const parts = f.name.split('/');
    const size = Number(f.metadata.size || 0);
    bytes += size;
    const shape = parts[0] === 'users' && parts[2] === 'photos' ? 'users/{id}/photos' : parts.slice(0, -1).join('/') || '(top level)';
    byTop[shape] = (byTop[shape] || 0) + 1;
    if (parts[0] === 'users' && !authUids.has(parts[1])) { orphanPhotos += 1; orphanBytes += size; }
  }
  for (const [shape, n] of Object.entries(byTop)) console.log(`  ${shape === 'users/{id}/photos' ? '✓' : '?'} ${shape.padEnd(24)} ${String(n).padStart(5)} files${shape === 'users/{id}/photos' ? '' : '  NOT USED by the current app'}`);
  console.log(`  ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB in all; ${orphanPhotos} photos (${(orphanBytes / 1048576).toFixed(1)} MB) belong to deleted accounts`);
  console.log('\nKey: ✓ in use   ~ left over from the old site   ? not used. Nothing was changed.');
}

// ---------- Removing leftovers (only with --yes; a copy of everything is saved first) ----------

async function cleanup(apply) {
  const authUids = new Set((await allUsers()).map((u) => u.uid));
  // Anything that still points at an account keeps that account's folder safe.
  const pointedAt = new Set();
  for (const h of (await db.collection('households').get()).docs) { pointedAt.add(h.id); for (const m of h.get('members') || []) pointedAt.add(m); }
  for (const c of ['admins', 'entitlements', 'signups']) for (const d of (await db.collection(c).get()).docs) pointedAt.add(d.id);
  for (const [c, f] of [['familyInvites', 'ownerUid'], ['sharedRecipes', 'fromUid'], ['publicRecipes', 'ownerUid']]) for (const d of (await db.collection(c).get()).docs) pointedAt.add(d.get(f));
  const [files] = await bucket.getFiles({ prefix: 'users/' });
  const hasPhotos = new Set(files.map((f) => f.name.split('/')[1]));

  const plan = [];   // { label, ref | folder }
  const kept = [];
  for (const ref of await db.collection('users').listDocuments()) {
    const uid = ref.id;
    if (!authUids.has(uid)) {
      if (pointedAt.has(uid) || hasPhotos.has(uid)) kept.push(`users/${uid}: no sign-in, but something still points to it; left alone`);
      else plan.push({ label: `users/${uid} (no sign-in behind it) and everything in it`, folder: ref });
      continue;
    }
    const categories = ref.collection('data').doc('ingredientCategoryList');
    if ((await categories.get()).exists) plan.push({ label: `users/${uid}/data/ingredientCategoryList (old site's ingredient categories)`, ref: categories });
    const oldList = ref.collection('data').doc('recipeList');
    if ((await oldList.get()).exists) {
      const profile = await ref.get();
      if (profile.exists && profile.get('v2CopiedAt')) plan.push({ label: `users/${uid}/data/recipeList (old site's recipes, already copied into cards)`, ref: oldList });
      else kept.push(`users/${uid}/data/recipeList: not copied into cards yet; left alone`);
    }
  }

  for (const line of kept) console.log(`  · ${line}`);
  if (!plan.length) { console.log('Nothing to remove.'); return; }
  console.log(`${apply ? 'Removing' : 'Would remove'} ${plan.length}:`);
  for (const item of plan) console.log(`  - ${item.label}`);
  if (!apply) { console.log('\nNothing was changed. Run again with --yes to remove these (a copy is saved first).'); return; }

  // Save a copy of every document about to go, so anything could be put back by hand.
  const copy = {};
  const grab = async (docRef) => {
    const snap = await docRef.get();
    if (snap.exists) copy[docRef.path] = snap.data();
    for (const sub of await docRef.listCollections()) for (const d of await sub.listDocuments()) await grab(d);
  };
  for (const item of plan) await grab(item.ref || item.folder);
  const { writeFileSync } = await import('node:fs');
  const file = `rebzlist-cleanup-copy-${new Date().toISOString().slice(0, 10)}.json`;
  writeFileSync(file, JSON.stringify(copy, null, 1));
  console.log(`\nSaved a copy of ${Object.keys(copy).length} documents to ~/rebz/${file}`);

  for (const item of plan) {
    if (item.ref) await item.ref.delete();
    else await db.recursiveDelete(item.folder);
  }
  console.log('Done.');
}

// Runs last, so everything above is defined first.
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
    for (const path of [`signups/${u.uid}`, `entitlements/${u.uid}`, `lifecycleEmails/${u.uid}`]) await db.doc(path).delete();
    // Terms acceptance, email preferences, their history, and the unsubscribe code (A008).
    await db.recursiveDelete(db.doc(`consents/${u.uid}`));
    const tokens = await db.collection('unsubscribeTokens').where('uid', '==', u.uid).get();
    await Promise.all(tokens.docs.map((doc) => doc.ref.delete()));
    for (const [coll, field] of [['familyInvites', 'ownerUid'], ['sharedRecipes', 'fromUid'], ['publicRecipes', 'ownerUid']]) {
      const snap = await db.collection(coll).where(field, '==', u.uid).get();
      await Promise.all(snap.docs.map((doc) => doc.ref.delete()));
    }
    // Photos, then the sign-in itself.
    await bucket.deleteFiles({ prefix: `users/${u.uid}/` }).catch(() => {});
    await auth.deleteUser(u.uid);
    console.log(`✓ ${email}: deleted (${d.recipes} recipes)`);
  }
} else if (command === 'inventory') {
  await inventory();
} else if (command === 'cleanup') {
  await cleanup(args.includes('--yes'));
} else {
  console.log('Use:  node accounts.mjs list | inventory | cleanup [--yes] | delete email1 email2 …');
}
