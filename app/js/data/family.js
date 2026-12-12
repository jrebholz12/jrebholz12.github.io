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
  const promise = resolveBox(user).catch((error) => {
    console.error('Couldn’t check the family box; using your own', error);
    return { boxUid: user.uid, role: 'owner', household: null };
  });
  cached = { uid: user.uid, promise };
  return promise;
}

/** Forget the cached answer (after joining, leaving or inviting). */
export function refreshBox() {
  cached = null;
}

async function resolveBox(user) {
  const profile = await getDoc(profileRef(user.uid));
  const boxUid = profile.exists() ? profile.data().boxUid || '' : '';
  if (boxUid && boxUid !== user.uid) {
    try {
      const snap = await getDoc(householdRef(boxUid));
      if (snap.exists() && (snap.data().members || []).includes(user.uid)) {
        return { boxUid, role: 'member', household: snap.data() };
      }
    } catch { /* no longer allowed to read it: they were removed */ }
    // Removed from that family, or it was closed: back to their own box.
    await setDoc(profileRef(user.uid), { boxUid: '' }, { merge: true });
  }
  const own = await getDoc(householdRef(user.uid)).catch(() => null);
  return { boxUid: user.uid, role: 'owner', household: own?.exists() ? own.data() : null };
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
      memberInfo: { [user.uid]: { email: normalEmail(user.email) } },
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

/** Joins the family box. Optionally copies this person's own recipes into it first. */
export async function joinFamily(user, invite, { bringRecipes = false } = {}) {
  const box = await boxFor(user);
  if (box.role === 'owner' && box.household && box.household.members.length > 1) {
    throw new FamilyError('You already share your own box with family. Remove them first, then join this one.');
  }
  const owner = invite.ownerUid;
  await updateDoc(householdRef(owner), {
    members: arrayUnion(user.uid),
    [`memberInfo.${user.uid}`]: { email: normalEmail(user.email) },
  });
  let copied = 0;
  if (bringRecipes) {
    const mine = await listRecipes(user.uid);
    for (const recipe of mine) {
      if (recipe.sample) continue;
      const { id, shareId, ...rest } = recipe; // the copy is new: no old id or share link
      await saveRecipe(owner, rest);
      copied += 1;
    }
  }
  await setDoc(profileRef(user.uid), { boxUid: owner }, { merge: true });
  await deleteDoc(doc(db, 'familyInvites', invite.id));
  // The owner's list of open invitations is theirs to tidy; it clears when they next look.
  refreshBox();
  return copied;
}

export function declineInvite(invite) {
  return deleteDoc(doc(db, 'familyInvites', invite.id));
}

/** A member leaves: they go back to their own box, just as they left it. */
export async function leaveFamily(user) {
  const box = await boxFor(user);
  if (box.role !== 'member') return;
  await updateDoc(householdRef(box.boxUid), {
    members: arrayRemove(user.uid),
    [`memberInfo.${user.uid}`]: deleteField(),
  });
  await setDoc(profileRef(user.uid), { boxUid: '' }, { merge: true });
  refreshBox();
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
