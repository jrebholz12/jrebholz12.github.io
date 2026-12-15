// Star ratings: each person rates a recipe 1 to 5; in a family box everyone's stars are kept
// and the cards show the family average.
//
// users/{box}/settings/ratings = { r: { "<recipe id>": { "<person's uid>": 4 } } }
//
// Each person only ever writes their own entry (a merge or a single-field delete), so two people
// rating at the same moment can't overwrite each other.

import { db } from '../firebase.js';
import { doc, getDoc, setDoc, updateDoc, deleteField, FieldPath } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const ratingsRef = (box) => doc(db, 'users', box, 'settings', 'ratings');

/** { "<recipe id>": { "<uid>": stars } } */
export async function getRatings(box) {
  const snap = await getDoc(ratingsRef(box));
  return snap.exists() ? snap.data().r || {} : {};
}

/** Sets this person's stars for a recipe (1 to 5), or clears them (0). */
export async function setRating(box, recipeId, personUid, stars) {
  if (stars) {
    await setDoc(ratingsRef(box), { r: { [recipeId]: { [personUid]: stars } } }, { merge: true });
  } else {
    await updateDoc(ratingsRef(box), new FieldPath('r', recipeId, personUid), deleteField()).catch(() => {});
  }
}

/** { avg, count, mine } for one recipe; avg is 0 when nobody has rated it. */
export function ratingFor(ratings, recipeId, personUid) {
  const all = Object.values(ratings?.[recipeId] || {}).filter((n) => n >= 1 && n <= 5);
  const avg = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
  return { avg, count: all.length, mine: ratings?.[recipeId]?.[personUid] || 0 };
}

/** "★4.5" for the cards, or '' when unrated. */
export function starLabel({ avg }) {
  if (!avg) return '';
  const rounded = Math.round(avg * 10) / 10;
  return `★${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
}
