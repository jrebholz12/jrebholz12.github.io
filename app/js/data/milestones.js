// When each household first saved a recipe, planned a menu and made a grocery list, for the
// Business summary on the admin page (functions/report.js) and, with consent, Google Analytics.
//
// users/{box}/settings/milestones = {
//   since: Timestamp                      when this household started being tracked
//   before: { recipe, menu, list }        what it had already done by then (no dates: unknown)
//   recipe, menu, list: Timestamp         the first time, seen as it happened
// }
//
// The first page a household opens records `before` (once). After that, the first successful
// save of each kind claims its time in a transaction, so two family members at the same moment
// can't both claim it; only the one that does sends the analytics event. These records are
// first-party (they never go to Google) and don't depend on the analytics choice.
// The server does the same `before` check for households that haven't been back
// (checkActivation in functions/signups.js), with the same rules as below.

import { db } from '../firebase.js';
import {
  doc, getDoc, getDocs, collection, runTransaction, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { track, analyticsAllowed } from '../../../js/analytics.js';

const ref = (box) => doc(db, 'users', box, 'settings', 'milestones');
const EVENTS = {
  recipe: 'first_recipe_saved',
  menu: 'first_meal_plan_created',
  list: 'first_grocery_list_generated',
};
const baselines = new Map(); // box -> promise

/** What this household had already done before tracking: the same rules as the server's check. */
async function whatsThere(box) {
  const [recipes, menu, list] = await Promise.all([
    getDocs(collection(db, 'users', box, 'recipes')),
    getDoc(doc(db, 'users', box, 'menu', 'current')),
    getDoc(doc(db, 'users', box, 'groceryLists', 'current')),
  ]);
  const hasList = list.exists() && (list.data().items || []).length > 0;
  return {
    recipe: recipes.docs.some((d) => d.data().sample !== true),
    menu: (menu.exists() && (menu.data().items || []).length > 0) || hasList,
    list: hasList,
  };
}

/** Records `before` for this household if nothing is recorded yet. Safe to call on every page. */
export function ensureBaseline(box) {
  if (!box) return Promise.resolve(false);
  if (!baselines.has(box)) {
    const work = (async () => {
      if ((await getDoc(ref(box))).exists()) return true;
      const before = await whatsThere(box);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref(box));
        if (!snap.exists()) tx.set(ref(box), { since: serverTimestamp(), before });
      });
      return true;
    })().catch((error) => {
      baselines.delete(box); // try again on the next page or save
      console.warn('Milestones not checked yet', error);
      return false;
    });
    baselines.set(box, work);
  }
  return baselines.get(box);
}

/**
 * Call after a successful save: 'recipe' (a card saved), 'menu' (a menu with recipes saved) or
 * 'list' (a grocery list made). Claims the household's first time, if it's the first; never throws.
 */
export async function reachMilestone(box, name) {
  try {
    if (!EVENTS[name] || !(await ensureBaseline(box))) return false;
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref(box));
      if (!snap.exists()) return false;
      const m = snap.data();
      if (m[name] || m.before?.[name]) return false;
      tx.update(ref(box), { [name]: serverTimestamp() });
      return true;
    });
    if (claimed) track(EVENTS[name]);
    return claimed;
  } catch (error) {
    console.warn('Milestone not saved', error);
    return false;
  }
}

/**
 * After Stripe sends someone back from a paid checkout: sends GA's `purchase` once, with the amount
 * Stripe actually charged (before tax), only if this visitor allowed statistics. The payment's
 * opaque id is claimed in the household's milestones, so a reload or a second device won't send it
 * again. Stripe stays the record of revenue; this is only for seeing which campaigns lead to sales.
 */
export async function notePurchase(box, uid) {
  try {
    if (!analyticsAllowed() || !box || !uid) return false;
    const snap = await getDoc(doc(db, 'entitlements', uid));
    const pay = snap.exists() ? snap.data().lastPayment : null;
    const interval = snap.exists() ? snap.data().interval : null;
    if (!pay?.txn || !(pay.amount > 0) || Date.now() - (pay.at?.toMillis?.() || 0) > 6 * 3600e3) return false;
    if (!(await ensureBaseline(box))) return false;
    const claimed = await runTransaction(db, async (tx) => {
      const m = await tx.get(ref(box));
      if (!m.exists() || m.data().purchases?.[pay.txn]) return false;
      tx.update(ref(box), { [`purchases.${pay.txn}`]: serverTimestamp() });
      return true;
    });
    if (!claimed) return false;
    const value = pay.amount / 100;
    const plan = interval === 'year' ? 'plus_yearly' : interval === 'month' ? 'plus_monthly' : 'plus';
    return track('purchase', {
      transaction_id: pay.txn,
      value,
      tax: (pay.tax || 0) / 100,
      currency: String(pay.currency || 'usd').toUpperCase(),
      items: [{ item_id: plan, item_name: 'RebzList Plus', price: value, quantity: 1 }],
    });
  } catch (error) {
    console.warn('Purchase statistic not sent', error);
    return false;
  }
}
