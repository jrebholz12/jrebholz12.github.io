// The current menu: users/{uid}/menu/current = { items: [{ recipeId, times }], updatedAt }.
// "times" is how many times that recipe is planned (Chicken Enchiladas ×2).

import { db } from '../firebase.js';
import { doc, getDoc, setDoc, serverTimestamp, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { reachMilestone, noteSharedAction } from './milestones.js';

const menuRef = (uid) => doc(db, 'users', uid, 'menu', 'current');

function itemsOf(snap) {
  const items = snap.exists() ? snap.data().items : [];
  return Array.isArray(items)
    ? items.filter((i) => i && typeof i.recipeId === 'string' && i.times > 0)
    : [];
}

export async function getMenu(uid) {
  return itemsOf(await getDoc(menuRef(uid)));
}

/** Calls back with the menu now and whenever it changes (on this phone, another, or a family member's). */
export function watchMenu(uid, onChange) {
  return onSnapshot(menuRef(uid), (snap) => onChange(itemsOf(snap), snap.metadata.hasPendingWrites), (error) => console.warn('Live menu updates paused', error));
}

export function saveMenu(uid, items) {
  const clean = items
    .filter((i) => i.times > 0)
    .map((i) => ({ recipeId: i.recipeId, times: Math.min(Math.round(i.times), 20) }));
  const saved = setDoc(menuRef(uid), { items: clean, updatedAt: serverTimestamp() });
  // A household's first menu with recipes on it (after the save goes through).
  if (clean.length) saved.then(() => reachMilestone(uid, 'menu')).catch(() => {});
  saved.then(() => noteSharedAction(uid)).catch(() => {}); // V5 (A009): a family member's first change
  return saved;
}
