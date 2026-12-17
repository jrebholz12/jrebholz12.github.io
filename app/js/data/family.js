// The family box: several logins sharing one recipe box, menu and grocery list.
//
// The box is the owner's own space, users/{ownerUid}/…, so nothing moves when a family is set up.
//
// households/{ownerUid}       = { ownerUid, members: [uid…] (owner first), memberInfo: { uid: { email } },
//                                 pending: { "<email>": true }, createdAt }
// familyInvites/{ownerUid}_{email} = { ownerUid, toEmail, fromName, sentAt }
// users/{uid}.boxUid          = the box this login uses ('' or missing: their own)
//
// Security rules let members read and write the owner's space, let an invited person (with a confirmed
// email) add only themselves, let a member remove only themselves, and let the owner manage the rest.
// A person's own recipes stay untouched in their own space while they're in someone else's box,
// so leaving puts them straight back.

import { db } from '../firebase.js';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, query, where,
  arrayUnion, arrayRemove, deleteField, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { listRecipes, saveRecipe } from './recipes.js';
import { normalEmail } from './sharing.js';
import { myName } from './me.js';
import { ensureBaseline, notePlusUse } from './milestones.js';

export const MAX_FAMILY = 6;
const householdRef = (ownerUid) => doc(db, 'households', ownerUid);
const inviteRef = (ownerUid, email) => doc(db, 'familyInvites', `${ownerUid}_${normalEmail(email)}`);
const profileRef = (uid) => doc(db, 'users', uid);

let cached = null; // { uid, promise }

/**
 * Which box this login uses: { boxUid, role: 'owner' | 'member', household | null }.
 * Every page reads and writes recipes, menu and list at users/{boxUid}.
 */
export function boxFor(user) {
  if (!user) return Promise.resolve(null);
  if (cached?.uid === user.uid) return cached.promise;
  const promise = resolveBoxWithRetries(user).catch((error) => {
    // Still couldn't check (say, no signal). Use their own box for this page only; nothing is saved,
    // so the next page tries again and finds their family box.
    console.error('Couldn’t check the family box; using your own for now', error);
    cached = null;
    return { boxUid: user.uid, role: 'owner', household: null };
  });
  cached = { uid: user.uid, promise };
  return promise;
}

/** Forget the cached answer (after joining, leaving or inviting). */
export function refreshBox() {
  cached = null;
}

async function resolveBoxWithRetries(user) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const box = await resolveBox(user);
      // The household's first visit since activation tracking began notes what it already has.
      ensureBaseline(box.boxUid);
      return box;
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
}

// Errors that mean "you're not allowed to see that family any more", as opposed to a bad signal.
const isRefused = (error) => error?.code === 'permission-denied';

async function resolveBox(user) {
  const profile = await getDoc(profileRef(user.uid));
  const boxUid = profile.exists() ? profile.data().boxUid || '' : '';
  if (boxUid && boxUid !== user.uid) {
    let snap = null;
    try {
      snap = await getDoc(householdRef(boxUid));
    } catch (error) {
      // A weak signal or a hiccup is not being removed: try again rather than leaving the family.
      if (!isRefused(error)) throw error;
    }
    if (snap?.exists() && (snap.data().members || []).includes(user.uid)) {
      return { boxUid, role: 'member', household: snap.data() };
    }
    // Definitely removed from that family, or it was closed: back to their own box.
    await setDoc(profileRef(user.uid), { boxUid: '' }, { merge: true });
  } else {
    // Not pointed at a family box: if a family still lists them as a member (their link was lost),
    // put them back in it. The family's member list is what counts.
    const family = await findMyFamily(user.uid);
    if (family) {
      await setDoc(profileRef(user.uid), { boxUid: family.ownerUid }, { merge: true });
      return { boxUid: family.ownerUid, role: 'member', household: family };
    }
  }
  const own = await getDoc(householdRef(user.uid)).catch(() => null);
  return { boxUid: user.uid, role: 'owner', household: own?.exists() ? own.data() : null };
}

/** Another person's family box that lists this login as a member, or null. */
async function findMyFamily(uid) {
  try {
    const snap = await getDocs(query(collection(db, 'households'), where('members', 'array-contains', uid)));
    const theirs = snap.docs.map((d) => d.data()).find((h) => h.ownerUid && h.ownerUid !== uid);
    return theirs || null;
  } catch (error) {
    if (isRefused(error)) return null; // rules not deployed yet: carry on as before
    throw error;
  }
}

/** Invites someone by email to share this login's box. */
export async function inviteToFamily(user, email, fromName) {
  const to = normalEmail(email);
  const box = await boxFor(user);
  if (box.role !== 'owner') throw new FamilyError('Only the person whose box it is can invite people.');
  let household = box.household;
  if (!household) {
    household = {
      ownerUid: user.uid,
      members: [user.uid],
      memberInfo: { [user.uid]: { email: normalEmail(user.email), name: await myName() } },
      pending: {},
      createdAt: serverTimestamp(),
    };
    await setDoc(householdRef(user.uid), household);
  }
  const memberEmails = Object.values(household.memberInfo || {}).map((m) => m.email);
  if (memberEmails.includes(to)) throw new FamilyError('They’re already in your family box.');
  if ((household.pending || {})[escapeKey(to)]) throw new FamilyError('They’re already invited. Let them know to open RebzList, or cancel and invite again.');
  if (household.members.length + Object.keys(household.pending || {}).length >= MAX_FAMILY) {
    throw new FamilyError(`A family box holds up to ${MAX_FAMILY} people, counting invitations not yet answered.`);
  }
  await setDoc(inviteRef(user.uid, to), {
    ownerUid: user.uid,
    toEmail: to,
    fromName: String(fromName ?? '').trim().slice(0, 60),
    sentAt: serverTimestamp(),
  });
  await updateDoc(householdRef(user.uid), { [`pending.${escapeKey(to)}`]: true });
  refreshBox();
  notePlusUse(user.uid, 'familyInvite'); // V5 (A009): an invitation was sent
}

/** Takes back an invitation that hasn't been answered. */
export async function cancelInvite(user, email) {
  await deleteDoc(inviteRef(user.uid, email));
  await updateDoc(householdRef(user.uid), { [`pending.${escapeKey(email)}`]: deleteField() });
  refreshBox();
}

/** Invitations waiting for this person. Needs a confirmed email address. */
export async function myInvites(user) {
  const email = normalEmail(user?.email);
  if (!email || !user.emailVerified) return [];
  const snap = await getDocs(query(collection(db, 'familyInvites'), where('toEmail', '==', email)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Joining happens in steps, so the person can be asked about recipes with the same name:
 *   joinFamily → compareRecipes → bringRecipes → finishJoin.
 * Each step can be run again safely if the page was closed partway.
 */
export async function joinFamily(user, invite) {
  const box = await boxFor(user);
  if (box.role === 'owner' && box.household && box.household.members.length > 1) {
    throw new FamilyError('You already share your own box with family. Remove them first, then join this one.');
  }
  const owner = invite.ownerUid;
  let already = false;
  try {
    const snap = await getDoc(householdRef(owner));
    already = snap.exists() && (snap.data().members || []).includes(user.uid);
  } catch { /* can't read it until joined */ }
  if (!already) {
    await updateDoc(householdRef(owner), {
      members: arrayUnion(user.uid),
      [`memberInfo.${user.uid}`]: { email: normalEmail(user.email), name: await myName() },
    });
  }
}

const sameName = (title) => String(title ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** This person's own recipes, split into new ones and ones whose name is already in the family box. */
export async function compareRecipes(user, ownerUid) {
  const [mine, theirs] = await Promise.all([listRecipes(user.uid), listRecipes(ownerUid)]);
  const names = new Map(theirs.map((r) => [sameName(r.title), r]));
  const own = mine.filter((r) => !r.sample);
  return {
    fresh: own.filter((r) => !names.has(sameName(r.title))),
    matches: own.filter((r) => names.has(sameName(r.title))),
  };
}

/** Copies recipes into the family box as new cards. Returns how many. */
export async function bringRecipes(ownerUid, recipes) {
  for (const recipe of recipes) {
    const { id, shareId, addedBy, editedBy, ...rest } = recipe; // a new card: no old id, link or names
    await saveRecipe(ownerUid, rest);
  }
  return recipes.length;
}

/** Switches this login to the family box and clears the invitation. */
export async function finishJoin(user, invite) {
  await setDoc(profileRef(user.uid), { boxUid: invite.ownerUid }, { merge: true });
  await deleteDoc(doc(db, 'familyInvites', invite.id));
  refreshBox();
  notePlusUse(invite.ownerUid, 'familyJoined'); // V5 (A009): someone accepted and joined
}

export function declineInvite(invite) {
  return deleteDoc(doc(db, 'familyInvites', invite.id));
}

/** The family recipes this member added (or brought along), for "keep a copy" when leaving. */
export async function recipesIAdded(user) {
  const box = await boxFor(user);
  if (box.role !== 'member') return [];
  const recipes = await listRecipes(box.boxUid);
  return recipes.filter((r) => r.addedBy?.uid === user.uid && !r.sample);
}

/**
 * Copies recipes from the family box into this login's own box, skipping any whose name is already
 * there (say, the originals of recipes they brought along when joining). Returns how many were copied.
 */
async function copyToOwnBox(user, recipes) {
  const mine = await listRecipes(user.uid).catch(() => []);
  const names = new Set(mine.map((r) => sameName(r.title)));
  let copied = 0;
  for (const recipe of recipes) {
    if (names.has(sameName(recipe.title))) continue;
    // A new card of their own. The photo link is kept; the stored file stays the family's, so deleting
    // this copy never removes the family's picture.
    const { id, shareId, addedBy, editedBy, photoPath, ...rest } = recipe;
    await saveRecipe(user.uid, rest);
    names.add(sameName(recipe.title));
    copied += 1;
  }
  return copied;
}

/**
 * A member leaves: they go back to their own box, just as they left it. With keepCopies, the recipes
 * they added to the family box are copied into their own box first (they stay in the family box too).
 * Returns how many recipes were copied.
 */
export async function leaveFamily(user, { keepCopies = false } = {}) {
  const box = await boxFor(user);
  if (box.role !== 'member') return 0;
  const copied = keepCopies ? await copyToOwnBox(user, await recipesIAdded(user)) : 0;
  await updateDoc(householdRef(box.boxUid), {
    members: arrayRemove(user.uid),
    [`memberInfo.${user.uid}`]: deleteField(),
  });
  await setDoc(profileRef(user.uid), { boxUid: '' }, { merge: true });
  refreshBox();
  return copied;
}

/** The owner removes someone. */
export async function removeMember(user, memberUid) {
  if (memberUid === user.uid) return;
  await updateDoc(householdRef(user.uid), {
    members: arrayRemove(memberUid),
    [`memberInfo.${memberUid}`]: deleteField(),
  });
  refreshBox();
}

/** Pending invitations that were answered are cleared from the owner's list. */
export async function tidyPending(user, household) {
  const pending = Object.keys(household?.pending || {});
  const joined = new Set(Object.values(household?.memberInfo || {}).map((m) => m.email));
  const stale = [];
  for (const key of pending) {
    const email = unescapeKey(key);
    if (joined.has(email)) { stale.push(key); continue; }
    const snap = await getDoc(inviteRef(user.uid, email)).catch(() => null);
    if (snap && !snap.exists()) stale.push(key); // declined
  }
  if (stale.length) {
    await updateDoc(householdRef(user.uid), Object.fromEntries(stale.map((k) => [`pending.${k}`, deleteField()])));
    refreshBox();
  }
  return pending.filter((k) => !stale.includes(k)).map(unescapeKey);
}

// Emails contain dots, which Firestore reads as nesting in a field path, so they're stored escaped.
function escapeKey(email) {
  return normalEmail(email).replace(/\./g, ',');
}
function unescapeKey(key) {
  return key.replace(/,/g, '.');
}

export class FamilyError extends Error {}
