// Read-only access to data saved by the old site. Nothing here ever writes.
// Old shape: users/{uid}/data/recipeList = { recipeList: [ {title, cuisine, ...}, ... ] }

import { db } from '../firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

/** Returns the old site's recipes as an array (empty if there are none). */
export async function getLegacyRecipes(uid) {
  const snap = await getDoc(doc(db, 'users', uid, 'data', 'recipeList'));
  if (!snap.exists()) return [];
  const list = snap.data().recipeList;
  return Array.isArray(list) ? list : [];
}
