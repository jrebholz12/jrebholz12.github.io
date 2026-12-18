// Sending a recipe to someone by email.
//
// A sent recipe waits at sharedRecipes/{id} until the person with that email opens RebzList:
// { toEmail, fromUid, fromName, note, recipe, sentAt, batch? }
// Several sent together share batch { id, count, lead }: only the lead one triggers the email.
// They can save their own copy (edits on either side then stay separate) or decline it.
// Security rules let anyone signed in send one, and only the sender or the (email-confirmed)
// recipient read or remove it.

import { db } from '../firebase.js';
import {
  collection, doc, addDoc, getDocs, deleteDoc, setDoc, getDoc, query, where, serverTimestamp, arrayUnion, writeBatch,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { cleanRecipe, saveRecipe } from './recipes.js';
import { reachMilestone } from './milestones.js';

const shared = collection(db, 'sharedRecipes');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalEmail = (email) => String(email ?? '').trim().toLowerCase();
export const looksLikeEmail = (email) => EMAIL.test(normalEmail(email));

/** Sends a copy of the recipe as it is right now. */
export async function sendRecipe(user, boxUid, recipe, { toEmail, fromName, note }) {
  const copy = cleanRecipe(recipe);
  delete copy.photoPath; // the photo file stays the sender's; the copy just shows it
  await addDoc(shared, {
    toEmail: normalEmail(toEmail),
    fromUid: user.uid,
    fromName: String(fromName ?? '').trim().slice(0, 60),
    note: String(note ?? '').trim().slice(0, 300),
    recipe: copy,
    sentAt: serverTimestamp(),
  });
  // An uploaded photo now appears in someone else's box too, so it is kept even if the sender replaces it.
  if (recipe.photoPath) {
    await setDoc(doc(db, 'users', boxUid, 'settings', 'sharedPhotos'), { paths: arrayUnion(recipe.photoPath) }, { merge: true });
  }
}

export const MAX_BATCH = 30;

/** Sends copies of several recipes in one go: they arrive together and the person gets one email. */
export async function sendRecipes(user, boxUid, list, { toEmail, fromName, note }) {
  const picked = list.slice(0, MAX_BATCH);
  if (picked.length === 1) return sendRecipe(user, boxUid, picked[0], { toEmail, fromName, note });
  const batchId = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const writes = writeBatch(db);
  picked.forEach((recipe, i) => {
    const copy = cleanRecipe(recipe);
    delete copy.photoPath;
    writes.set(doc(shared), {
      toEmail: normalEmail(toEmail),
      fromUid: user.uid,
      fromName: String(fromName ?? '').trim().slice(0, 60),
      note: String(note ?? '').trim().slice(0, 300),
      recipe: copy,
      sentAt: serverTimestamp(),
      batch: { id: batchId, count: picked.length, lead: i === 0 },
    });
  });
  await writes.commit();
  const photos = picked.map((r) => r.photoPath).filter(Boolean);
  if (photos.length) {
    await setDoc(doc(db, 'users', boxUid, 'settings', 'sharedPhotos'), { paths: arrayUnion(...photos) }, { merge: true });
  }
}

/** Recipes waiting for this person, newest first. Needs a confirmed email address. */
export async function listIncoming(user) {
  const email = normalEmail(user?.email);
  if (!email || !user.emailVerified) return [];
  const snap = await getDocs(query(shared, where('toEmail', '==', email)));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.sentAt?.toMillis?.() ?? 0) - (a.sentAt?.toMillis?.() ?? 0));
}

/** Puts the sent recipe in the box as a new card of the recipient's own, then clears it from the inbox. */
export async function acceptIncoming(uid, item) {
  const recipe = { ...item.recipe, photoPath: '' };
  if (!recipe.source && item.fromName) recipe.source = item.fromName;
  const id = await saveRecipe(uid, recipe);
  reachMilestone(uid, 'recipe');
  await deleteDoc(doc(shared, item.id));
  return id;
}

export function declineIncoming(item) {
  return deleteDoc(doc(shared, item.id));
}

/** Photo files that appear in someone else's box and so must not be deleted. */
export async function sharedPhotoPaths(uid) {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'sharedPhotos'));
    return new Set(snap.exists() ? snap.data().paths || [] : []);
  } catch {
    return new Set();
  }
}
