// The current menu: users/{uid}/menu/current = { items: [{ recipeId, times }], updatedAt }.
// "times" is how many times that recipe is planned (Chicken Enchiladas ×2).
// "servings" (optional) is a serving size picked on the recipe card; the grocery list scales to it.

import { db } from '../firebase.js';
import { doc, getDoc, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const menuRef = (uid) => doc(db, 'users', uid, 'menu', 'current');

export async function getMenu(uid) {
  const snap = await getDoc(menuRef(uid));
  const items = snap.exists() ? snap.data().items : [];
  return Array.isArray(items)
    ? items.filter((i) => i && typeof i.recipeId === 'string' && i.times > 0)
    : [];
}

export function saveMenu(uid, items) {
  const clean = items
    .filter((i) => i.times > 0)
    .map((i) => ({
      recipeId: i.recipeId,
      times: Math.min(Math.round(i.times), 20),
      ...(i.servings > 0 ? { servings: Math.round(i.servings) } : {}),
    }));
  return setDoc(menuRef(uid), { items: clean, updatedAt: serverTimestamp() });
}
