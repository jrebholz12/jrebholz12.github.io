// RebzList Plus: does this box have it, and what kind?
//
// The plan belongs to the box: in a family box, the owner's Plus covers everyone.
// The server keeps entitlements/{uid} (see functions/billing.js); the app only reads it.
// Until config/app.paywallLive is true, everyone gets every feature. Adding ?paywall=preview to
// an app address turns the paywall on in this browser only, for testing before launch
// (?paywall=off turns the preview off again).

import { db } from '../firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { boxFor } from './family.js';
import { callServer } from '../auth.js';
import { listRecipes } from './recipes.js';

export const FREE_RECIPE_LIMIT = 25;
const PREVIEW_KEY = 'rebzlist.paywallPreview';
const DAY = 24 * 60 * 60 * 1000;

try {
  const flag = new URLSearchParams(location.search).get('paywall');
  if (flag === 'preview') localStorage.setItem(PREVIEW_KEY, '1');
  if (flag === 'off') localStorage.removeItem(PREVIEW_KEY);
} catch { /* storage unavailable */ }

let cached = null; // { uid, promise }

/**
 * { plus, live, kind: 'founding' | 'paid' | 'trial' | 'free', until: Date|null, daysLeft, isOwner,
 *   boxUid, cancelAtPeriodEnd, interval, hasCustomer }
 */
export function planFor(user) {
  if (!user) return Promise.resolve(null);
  if (cached?.uid === user.uid) return cached.promise;
  const promise = loadPlan(user);
  cached = { uid: user.uid, promise };
  return promise;
}

const CHECKED_KEY = 'rebzlist.planChecked';
function checkDue(uid) {
  const today = `${uid}:${new Date().toDateString()}`;
  try {
    if (localStorage.getItem(CHECKED_KEY) === today) return false;
    localStorage.setItem(CHECKED_KEY, today);
  } catch { /* ignore */ }
  return true;
}

export function refreshPlan() {
  cached = null;
}

async function paywallLive() {
  try {
    if (localStorage.getItem(PREVIEW_KEY)) return true;
  } catch { /* ignore */ }
  try {
    const snap = await getDoc(doc(db, 'config', 'app'));
    return snap.exists() && snap.data().paywallLive === true;
  } catch {
    return false;
  }
}

async function loadPlan(user) {
  const [box, live] = await Promise.all([boxFor(user), paywallLive()]);
  const isOwner = box.boxUid === user.uid;
  let ent = null;
  try {
    let snap = await getDoc(doc(db, 'entitlements', box.boxUid));
    // No plan yet, or a trial/free plan that may have become a founding family once a day: ask the server.
    const data = snap.exists() ? snap.data() : null;
    if (isOwner && (!data || (!data.founding && !data.subscriptionId && checkDue(user.uid)))) {
      await callServer('checkPlan');
      snap = await getDoc(doc(db, 'entitlements', box.boxUid));
    }
    ent = snap.exists() ? snap.data() : null;
  } catch (error) {
    console.warn('Plan couldn’t be checked', error);
    // If the plan can't be checked (offline, server busy), nobody gets locked out.
    return { plus: true, live, kind: 'unknown', until: null, daysLeft: null, isOwner, boxUid: box.boxUid };
  }
  const until = ent?.plusUntil?.toDate?.() ?? null;
  const now = Date.now();
  const kind = ent?.founding ? 'founding'
    : ent?.paidUntil && ent.paidUntil.toMillis() > now - 3 * DAY ? 'paid'
      : ent?.trialEnds && ent.trialEnds.toMillis() > now ? 'trial'
        : 'free';
  const has = !!(until && until.getTime() > now);
  return {
    plus: !live || has,
    live,
    kind,
    until,
    daysLeft: until ? Math.max(0, Math.ceil((until.getTime() - now) / DAY)) : 0,
    isOwner,
    boxUid: box.boxUid,
    cancelAtPeriodEnd: !!ent?.cancelAtPeriodEnd,
    interval: ent?.interval || null,
    hasCustomer: !!ent?.customerId,
    // A009: a trial that has run out, and whether this household has ever paid.
    trialEnded: !!(ent?.trialEnds && ent.trialEnds.toMillis() <= now),
    everPaid: !!(ent?.firstPaidAt || ent?.lastPayment || ent?.subscriptionId),
  };
}

/** True when another recipe card may be added to this box (Free: up to 25, samples not counted). */
export async function canAddRecipe(user, knownRecipes = null) {
  const plan = await planFor(user);
  if (!plan || plan.plus) return true;
  const recipes = knownRecipes || await listRecipes(plan.boxUid).catch(() => []);
  return recipes.filter((r) => !r.sample).length < FREE_RECIPE_LIMIT;
}

/** Opens Stripe Checkout for Plus. plan: 'monthly' | 'yearly'. */
export async function startCheckout(plan) {
  const { url } = await callServer('createCheckout', { plan });
  location.href = url;
}

/** Opens Stripe's page for changing the card, switching plans or cancelling. */
export async function openBillingPortal() {
  const { url } = await callServer('createPortal');
  location.href = url;
}
