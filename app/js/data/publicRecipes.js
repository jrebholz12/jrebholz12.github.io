// Share links: a read-only copy of a recipe that anyone with the link can open.
//
// publicRecipes/{shareId}: { ownerUid, fromName, recipe, updatedAt }
// The owner's own card keeps the shareId, so edits update the page and deleting the card removes it.
// The shareId is long and random, so a page can only be found through its link.
// Security rules: anyone can read one page (no listing); only the owner can create, change or remove it.

import { db } from '../firebase.js';
import {
  doc, getDoc, setDoc, deleteDoc, serverTimestamp, arrayUnion,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { cleanRecipe, saveRecipe } from './recipes.js';
import { reachMilestone } from './milestones.js';

const pageRef = (shareId) => doc(db, 'publicRecipes', shareId);

function newShareId() {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 24);
}

function publicCopy(recipe) {
  const copy = cleanRecipe(recipe);
  delete copy.photoPath;
  // A website's written steps belong to that website: a public link points to the original instead.
  if (copy.importedFrom && copy.sourceUrl) copy.directions = [];
  return copy;
}

/** The address to send people. On the live site it's the short rebzlist.com/r?id=… form. */
export function shareLink(shareId) {
  const short = /(^|\.)rebzlist\.com$/.test(location.hostname);
  return short
    ? `https://rebzlist.com/r?id=${encodeURIComponent(shareId)}`
    : `${location.origin}/app/recipe.html?share=${encodeURIComponent(shareId)}`;
}

/** Turns the link on (or refreshes the page if it's already on). Returns the shareId. */
export async function shareRecipe(uid, recipe, fromName) {
  const shareId = recipe.shareId || newShareId();
  await setDoc(pageRef(shareId), {
    ownerUid: uid,
    fromName: String(fromName ?? '').trim().slice(0, 60),
    recipe: publicCopy(recipe),
    updatedAt: serverTimestamp(),
  });
  if (!recipe.shareId) await setDoc(doc(db, 'users', uid, 'recipes', recipe.id), { shareId }, { merge: true });
  await keepPhoto(uid, recipe.photoPath);
  return shareId;
}

/** Keeps the shared page in step after the owner edits the card. */
export async function updateSharedPage(uid, recipe) {
  if (!recipe.shareId) return;
  await setDoc(pageRef(recipe.shareId), { ownerUid: uid, recipe: publicCopy(recipe), updatedAt: serverTimestamp() }, { merge: true });
  await keepPhoto(uid, recipe.photoPath);
}

/** Turns the link off: the page is removed and the old link stops working. */
export async function unshareRecipe(uid, recipe) {
  if (!recipe.shareId) return;
  await deleteDoc(pageRef(recipe.shareId));
  await setDoc(doc(db, 'users', uid, 'recipes', recipe.id), { shareId: '' }, { merge: true });
}

/** Removes the page of a card that's being deleted. */
export function removeSharedPage(shareId) {
  return shareId ? deleteDoc(pageRef(shareId)) : Promise.resolve();
}

/** Opens a shared page, or null if the link was turned off. */
export async function getSharedRecipe(shareId) {
  const snap = await getDoc(pageRef(shareId));
  return snap.exists() ? { shareId, ...snap.data() } : null;
}

/** Saves a shared recipe into the viewer's own box as their own new card. */
export async function saveSharedRecipe(uid, page) {
  const recipe = { ...page.recipe, photoPath: '' };
  if (!recipe.source && page.fromName) recipe.source = page.fromName;
  const id = await saveRecipe(uid, recipe);
  reachMilestone(uid, 'recipe');
  return id;
}

// A photo shown on a public page must stay even if the owner later replaces it on the card.
async function keepPhoto(uid, path) {
  if (!path) return;
  await setDoc(doc(db, 'users', uid, 'settings', 'sharedPhotos'), { paths: arrayUnion(path) }, { merge: true });
}
