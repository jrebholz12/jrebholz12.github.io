// When each household first saved a recipe, planned a menu and made a grocery list, for the
// Business summary on the admin page (functions/report.js) and, with consent, Google Analytics.
//
// users/{box}/settings/milestones = {
//   since: Timestamp                      when this household started being tracked (AN-001)
//   before: { recipe, menu, list }        what it had already done by then (no dates: unknown)
//   recipe, menu, list: Timestamp         the first time, seen as it happened
//   --- lifecycle measurement (A009), prospective only, never backfilled ---
//   lifecycleSince: Timestamp             first visit with lifecycle measurement (observation start)
//   personalList: Timestamp               V2: first list generated with ≥1 ingredient from a personal recipe
//   listChecked: Timestamp                V3a: first item check saved on a personal list
//   listPrinted: Timestamp                V3b: first print started on a personal list
//   occasions: n, lastOccasionAt          V4: repeat planning occasions (personal list generated or
//                                         restarted, at least 3 days after the last one)
//   lastList: { sig, personal, at }       the current list's fingerprint and whether it was personal
//                                         when generated (kept here so older app sessions can't drop it)
//   plusUsed: { link, card, paste, photo, over25, theme, familyInvite, familyJoined, familyShared }
//   plusUsedPlan: { same keys: 'trial' | 'paid' | 'founding' | 'free' }  the household's plan then
//   onboarding: { samplePrompt: { version, firstShownAt, action: 'add' | 'dismiss', actionAt } }
// }
// Only dates, counts and fixed names: never recipe text, ingredients, list items or emails.
// These are written by the app (directional product analytics, not billing records).
//
// The first page a household opens records `before` (once). After that, the first successful
// save of each kind claims its time in a transaction, so two family members at the same moment
// can't both claim it; only the one that does sends the analytics event. These records are
// first-party (they never go to Google) and don't depend on the analytics choice.
// The server does the same `before` check for households that haven't been back
// (checkActivation in functions/signups.js), with the same rules as below.

import { db } from '../firebase.js';
import {
  doc, getDoc, getDocs, collection, runTransaction, serverTimestamp, increment,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { track, analyticsAllowed } from '../../../js/analytics.js';
import { auth } from '../firebase.js';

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
      if ((await getDoc(ref(box))).exists()) {
        markOnce(box, 'lifecycleSince', {}, { skipBaseline: true });
        return true;
      }
      const before = await whatsThere(box);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref(box));
        if (!snap.exists()) tx.set(ref(box), { since: serverTimestamp(), lifecycleSince: serverTimestamp(), before });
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

// ---------- Lifecycle measurement (A009) ----------

const DAY = 864e5;
const OCCASION_GAP_DAYS = 3;
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

/**
 * Sets a dated field once per household, atomically (two family members at once: one wins).
 * `extra` fields are written in the same update. Never throws; true if this call set it.
 */
export async function markOnce(box, name, extra = {}, { skipBaseline = false } = {}) {
  try {
    if (!box) return false;
    if (!skipBaseline && !(await ensureBaseline(box))) return false;
    const cached = await getDoc(ref(box)).catch(() => null);
    if (cached?.exists() && get(cached.data(), name) != null) return false;
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref(box));
      if (!snap.exists() || get(snap.data(), name) != null) return false;
      tx.update(ref(box), { [name]: serverTimestamp(), ...extra });
      return true;
    });
  } catch (error) {
    console.warn('Milestone not saved', error);
    return false;
  }
}

/** A short fingerprint of a list's menu signature (no recipe names leave the list). */
export function listFingerprint(signature) {
  let h = 2166136261;
  for (const c of String(signature)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return `l${(h >>> 0).toString(36)}`;
}

/**
 * A list was generated from the menu (or restarted). Remembers whether it was personal, claims
 * V2, and counts a repeat planning occasion (V4) if the last one was at least 3 days ago.
 */
export async function noteListGenerated(box, signature, personal, { restarted = false } = {}) {
  try {
    if (!(await ensureBaseline(box))) return;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref(box));
      if (!snap.exists()) return;
      const m = snap.data();
      const sig = listFingerprint(signature);
      const changes = {};
      // A restart keeps the list's personal status from when it was generated.
      const isPersonal = restarted ? (m.lastList?.sig === sig && m.lastList?.personal === true) : personal;
      if (!restarted) changes.lastList = { sig, personal: !!personal, at: serverTimestamp() };
      if (isPersonal && !m.personalList && !restarted) changes.personalList = serverTimestamp();
      const last = m.lastOccasionAt?.toMillis?.() ?? 0;
      if (isPersonal && Date.now() - last >= OCCASION_GAP_DAYS * DAY) {
        changes.occasions = increment(1);
        changes.lastOccasionAt = serverTimestamp();
      }
      if (Object.keys(changes).length) tx.update(ref(box), changes);
    });
  } catch (error) {
    console.warn('List milestone not saved', error);
  }
}

/** Was the list with this signature personal when it was generated? */
export async function listIsPersonal(box, signature) {
  try {
    const snap = await getDoc(ref(box));
    const last = snap.exists() ? snap.data().lastList : null;
    return !!(last && last.personal && last.sig === listFingerprint(signature));
  } catch {
    return false;
  }
}

async function planKind() {
  try {
    const { planFor } = await import('./plan.js');
    const plan = await planFor(auth.currentUser);
    return plan?.kind && plan.kind !== 'unknown' ? plan.kind : 'unknown';
  } catch {
    return 'unknown';
  }
}

const PLUS_FEATURES = new Set(['link', 'card', 'paste', 'photo', 'over25', 'theme', 'familyInvite', 'familyJoined', 'familyShared']);

/** V5: first successful use of a Plus feature, with the household's plan at that moment. */
export async function notePlusUse(box, feature) {
  if (!PLUS_FEATURES.has(feature)) return false;
  return markOnce(box, `plusUsed.${feature}`, { [`plusUsedPlan.${feature}`]: await planKind() });
}

/** V5 family: the first change made by someone other than the box's owner. */
export function noteSharedAction(box) {
  const me = auth.currentUser?.uid;
  if (!box || !me || me === box) return Promise.resolve(false);
  return notePlusUse(box, 'familyShared');
}

/** Has this household made a grocery list (now or before tracking began)? */
export async function hasMadeList(box) {
  try {
    const snap = await getDoc(doc(db, 'users', box, 'settings', 'milestones'));
    const m = snap.exists() ? snap.data() : {};
    return !!(m.list || m.before?.list);
  } catch {
    return false;
  }
}

export const GUIDE_VERSION = 'G1';
/** The guided first list (M001): started, skipped, or reached the list. Each set once. */
export function noteGuide(box, event) {
  const at = { start: 'startedAt', skip: 'skippedAt', list: 'listAt' }[event];
  if (!at) return Promise.resolve(false);
  return markOnce(box, `onboarding.guide.${at}`, event === 'start' ? { 'onboarding.guide.version': GUIDE_VERSION } : {});
}

export const SAMPLE_PROMPT_VERSION = 'E1';
export const INVITE_PROMPT_VERSION = 'I1';

/** The invite-your-family prompt (M001): first shown, then the first action ('tap' or 'dismiss'). */
export async function noteInvitePrompt(box, event) {
  if (event === 'shown') {
    return markOnce(box, 'onboarding.invitePrompt.firstShownAt', { 'onboarding.invitePrompt.version': INVITE_PROMPT_VERSION });
  }
  if (event === 'tap' || event === 'dismiss') {
    return markOnce(box, 'onboarding.invitePrompt.actionAt', { 'onboarding.invitePrompt.action': event });
  }
  return false;
}

/** The sample-to-personal prompt: first shown, then the first action ('add' or 'dismiss'). */
export async function noteSamplePrompt(box, event) {
  if (event === 'shown') {
    return markOnce(box, 'onboarding.samplePrompt.firstShownAt', { 'onboarding.samplePrompt.version': SAMPLE_PROMPT_VERSION });
  }
  if (event === 'add' || event === 'dismiss') {
    return markOnce(box, 'onboarding.samplePrompt.actionAt', { 'onboarding.samplePrompt.action': event });
  }
  return false;
}
