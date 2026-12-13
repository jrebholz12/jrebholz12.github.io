// How often each recipe gets made, for the Cookbook's "Most made" and "Not made lately" sorts.
//
// users/{uid}/settings/made = { counts: { "<recipe id>": { n: 6, last: Timestamp } } }
//
// A recipe counts as made when a grocery list is made with it on the menu. Rebuilding the list
// (or changing ×2 to ×3) within a few days doesn't count again, so one week's shop counts once.

import { db } from '../firebase.js';
import { doc, getDoc, runTransaction, Timestamp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const madeRef = (uid) => doc(db, 'users', uid, 'settings', 'made');
const SAME_SHOP_DAYS = 3;

/** { "<recipe id>": { n, last: Date } } */
export async function getMade(uid) {
  const snap = await getDoc(madeRef(uid));
  const counts = snap.exists() ? snap.data().counts || {} : {};
  return Object.fromEntries(Object.entries(counts).map(([id, c]) => [id, { n: c.n || 0, last: c.last?.toDate?.() ?? null }]));
}

/** Counts each recipe once for this shop. */
export async function noteMade(uid, recipeIds) {
  const ids = [...new Set(recipeIds)].filter(Boolean);
  if (!ids.length) return;
  const now = Date.now();
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(madeRef(uid));
    const counts = { ...(snap.exists() ? snap.data().counts || {} : {}) };
    let changed = false;
    for (const id of ids) {
      const c = counts[id];
      const last = c?.last?.toMillis?.() ?? 0;
      if (now - last < SAME_SHOP_DAYS * 864e5) continue;
      counts[id] = { n: (c?.n || 0) + 1, last: Timestamp.fromMillis(now) };
      changed = true;
    }
    if (changed) tx.set(madeRef(uid), { counts }, { merge: true });
  });
}

/** "Made 6 times · last on Nov 3", or '' if it hasn't been made yet. */
export function madeLabel(made) {
  if (!made?.n) return '';
  const times = made.n === 1 ? 'Made once' : `Made ${made.n} times`;
  if (!made.last) return times;
  const sameYear = made.last.getFullYear() === new Date().getFullYear();
  const when = made.last.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  return `${times} · last on ${when}`;
}
