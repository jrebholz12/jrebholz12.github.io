// RebzList Plus: who has it, and paying for it through Stripe.
//
// entitlements/{uid} (written only here; the app can read its own and its family box's):
//   founding: true            accounts from before the paywall: Plus free for life
//   trialEnds: Timestamp      new accounts: 14 days of Plus, no card needed
//   paidUntil: Timestamp      a Stripe subscription's current period end (null when it has ended)
//   status, interval, cancelAtPeriodEnd, customerId, subscriptionId
//   recurring: { amount, currency, interval, intervalCount }   what the subscription costs each
//                             period after recurring discounts, before tax, in cents (for MRR)
//   startedAt: Timestamp      when Stripe says the subscription started
//   firstPaidAt: Timestamp    the account's first ever paid payment (set once, never moved)
//   firstPaidUnverified: true no paid invoice could be found in Stripe to date the first payment
//   lastPayment: { amount, tax, currency, at, txn }   the last checkout paid: amount before tax,
//                             in cents; txn is an opaque id for analytics (not the Stripe id)
//   plusUntil: Timestamp      the one field the app and security rules check: Plus while it's in the future
//
// config/app (set by hand in the Firebase console at launch):
//   paywallLive: true|false     until it's true, everyone gets every feature
//   foundingBefore: Timestamp   accounts created before this are founding families (Plus free for life);
//                               until it's set, every account counts as one

const { onCall, onRequest, HttpsError } = require('firebase-functions/https');
const { defineSecret } = require('firebase-functions/params');
const functionsV1 = require('firebase-functions/v1');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');

// Stripe price ids for RebzList Plus (live mode, set Dec 13, 2026).
// Test-mode ids, for reference: monthly price_1UlwYeHeamj8K56rHxSCiVKB, yearly price_1UlwYdHeamj8K56rbxf1XpSe.
const PRICES = {
  monthly: 'price_1UmIhTHTA7Qf8OPicTNR5vrP', // $3.99 a month
  yearly: 'price_1UmIhVHTA7Qf8OPiebZqpo9I', // $29 a year
};
const TRIAL_DAYS = 14;
const GRACE_DAYS = 3; // a late card payment doesn't switch Plus off straight away
const FOREVER = Date.parse('9999-12-31T00:00:00Z');
const APP_URL = 'https://rebzlist.com/app/';
const DAY = 24 * 60 * 60 * 1000;

const ts = (ms) => admin.firestore.Timestamp.fromMillis(ms);
const entRef = (uid) => admin.firestore().collection('entitlements').doc(uid);

let stripeClient;
function stripe() {
  stripeClient ||= require('stripe')(STRIPE_SECRET_KEY.value());
  return stripeClient;
}

/** The latest moment this account has Plus, from everything it has. */
function plusUntilOf(ent) {
  const times = [0];
  if (ent.founding) times.push(FOREVER);
  if (ent.trialEnds) times.push(ent.trialEnds.toMillis());
  if (ent.paidUntil) times.push(ent.paidUntil.toMillis() + GRACE_DAYS * DAY);
  return ts(Math.max(...times));
}

/** Saves changes to an account's plan. `changes` may be a function of what's saved now. */
async function updateEntitlement(uid, changes) {
  const ref = entRef(uid);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists ? snap.data() : {};
    const next = { ...prev, ...(typeof changes === 'function' ? changes(prev) : changes) };
    next.plusUntil = plusUntilOf(next);
    next.updatedAt = admin.firestore.FieldValue.serverTimestamp();
    tx.set(ref, next);
  });
}

async function foundingBefore() {
  const snap = await admin.firestore().collection('config').doc('app').get();
  const when = snap.exists ? snap.data().foundingBefore : null;
  return when?.toMillis ? when.toMillis() : Infinity; // not launched yet: everyone so far is a founding family
}

/** Sets up the plan for an account that has none yet: founding family, or a trial from when it was created. */
async function ensureEntitlement(uid) {
  const snap = await entRef(uid).get();
  const existing = snap.exists ? snap.data() : null;
  if (existing?.founding || existing?.subscriptionId) return existing;
  const user = await admin.auth().getUser(uid);
  const created = Date.parse(user.metadata.creationTime) || Date.now();
  // Created before launch: a founding family, even if a trial was set up earlier (the launch date moved).
  if (created < (await foundingBefore())) {
    await updateEntitlement(uid, { founding: true });
    return (await entRef(uid).get()).data();
  }
  if (existing) return existing;
  await updateEntitlement(uid, { trialEnds: ts(created + TRIAL_DAYS * DAY) });
  return (await entRef(uid).get()).data();
}

// ---------- New accounts start a 14-day trial ----------

exports.startTrial = functionsV1.auth.user().onCreate(async (user) => {
  try {
    await ensureEntitlement(user.uid);
  } catch (error) {
    logger.error('Trial not started', { uid: user.uid, error: String(error) });
  }
});

// ---------- The app asks for its plan (and sets one up if missing) ----------

exports.checkPlan = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  await ensureEntitlement(request.auth.uid);
  return { ok: true };
});

// ---------- Founding families never need to buy Plus ----------

const FOUNDING_MESSAGE = 'You’re one of our founding families. You already have lifetime access to RebzList Plus. There’s no subscription to purchase. Thank you for being part of our story.';

/** True if this account, or the owner of a family box it belongs to, is a founding family. */
async function inFoundingHousehold(uid, ownEnt) {
  if (ownEnt?.founding) return true;
  const households = await admin.firestore().collection('households').where('members', 'array-contains', uid).get();
  for (const h of households.docs) {
    if (h.id === uid) continue;
    const owner = await entRef(h.id).get();
    if (owner.exists && owner.data().founding) return true;
  }
  return false;
}

// ---------- Upgrade: a Stripe Checkout page ----------

exports.createCheckout = onCall({ secrets: [STRIPE_SECRET_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const price = PRICES[request.data?.plan];
  if (!price) throw new HttpsError('invalid-argument', 'Choose monthly or yearly.');
  const uid = request.auth.uid;
  await require('./consents').requireTerms(uid);
  const ent = await ensureEntitlement(uid);
  // Customer protection (A009): founding households already have Plus for life.
  if (await inFoundingHousehold(uid, ent)) throw new HttpsError('failed-precondition', FOUNDING_MESSAGE);
  if (ent.subscriptionId && ['active', 'trialing', 'past_due'].includes(ent.status)) {
    throw new HttpsError('already-exists', 'You already have RebzList Plus. Use Manage subscription to change it.');
  }
  let customerId = ent.customerId;
  if (!customerId) {
    const user = await admin.auth().getUser(uid);
    const customer = await stripe().customers.create({ email: user.email, metadata: { uid } });
    customerId = customer.id;
    await updateEntitlement(uid, { customerId });
  }
  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    client_reference_id: uid,
    line_items: [{ price, quantity: 1 }],
    subscription_data: { metadata: { uid } },
    allow_promotion_codes: true,
    success_url: `${APP_URL}?upgraded=1`,
    cancel_url: `${APP_URL}?upgrade=cancelled`,
  });
  return { url: session.url };
});

// ---------- Manage subscription: Stripe's customer portal ----------

exports.createPortal = onCall({ secrets: [STRIPE_SECRET_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const snap = await entRef(request.auth.uid).get();
  const customerId = snap.exists ? snap.data().customerId : null;
  if (!customerId) throw new HttpsError('failed-precondition', 'There’s no subscription to manage yet.');
  const session = await stripe().billingPortal.sessions.create({ customer: customerId, return_url: APP_URL });
  return { url: session.url };
});

// ---------- Stripe tells us when a subscription starts, renews, changes or ends ----------

/** A subscription's current period end (Stripe now keeps it on the subscription's items). */
function periodEnd(sub) {
  const items = sub.items?.data || [];
  const ends = items.map((i) => i.current_period_end).filter(Boolean);
  if (sub.current_period_end) ends.push(sub.current_period_end);
  return ends.length ? Math.max(...ends) * 1000 : null;
}

/**
 * What a subscription costs each billing period, in cents, after discounts that keep applying
 * (a coupon that lasts forever, or for several months and hasn't ended), before tax.
 * Needs the subscription's discounts expanded; returns null if there's no price to read.
 */
function recurringOf(sub, now = Date.now()) {
  const items = sub.items?.data || [];
  const price = items[0]?.price;
  if (!price?.recurring) return null;
  let amount = items.reduce((n, i) => n + (i.price?.unit_amount || 0) * (i.quantity || 1), 0);
  const discounts = [...(sub.discounts || []), ...(sub.discount ? [sub.discount] : [])]
    .filter((d) => d && typeof d === 'object');
  const seen = new Set();
  for (const d of discounts) {
    const coupon = d.coupon || d.source?.coupon;
    if (!coupon || seen.has(d.id || coupon.id)) continue;
    seen.add(d.id || coupon.id);
    if (coupon.duration === 'once') continue; // a first-payment discount isn't recurring
    if (d.end && d.end * 1000 <= now) continue; // a repeating discount that has run out
    if (coupon.percent_off) amount *= 1 - coupon.percent_off / 100;
    else if (coupon.amount_off) amount -= coupon.amount_off;
  }
  return {
    amount: Math.max(0, Math.round(amount)),
    currency: price.currency || 'usd',
    interval: price.recurring.interval,
    intervalCount: price.recurring.interval_count || 1,
  };
}

/** An id for analytics that can't be traced back to Stripe or the account. */
function opaqueId(value) {
  return `rl_${require('crypto').createHash('sha256').update(`rebzlist-txn:${value}`).digest('hex').slice(0, 20)}`;
}

/**
 * The subscription with its discounts filled in (so the recurring price can be worked out).
 * If the Stripe key isn't allowed to read discounts, falls back to the plain subscription, so
 * turning on Plus never depends on it (the recurring price then leaves discounts out).
 */
async function fullSubscription(subOrId) {
  const id = typeof subOrId === 'string' ? subOrId : subOrId.id;
  try {
    return await stripe().subscriptions.retrieve(id, { expand: ['discounts'] });
  } catch (error) {
    logger.warn('Subscription read without discounts', { subscription: id, error: error.message });
    return stripe().subscriptions.retrieve(id);
  }
}

async function applySubscription(sub, uidHint) {
  const uid = sub.metadata?.uid || uidHint;
  if (!uid) {
    logger.warn('Subscription without a RebzList account', { subscription: sub.id });
    return;
  }
  const live = ['active', 'trialing', 'past_due'].includes(sub.status);
  const end = periodEnd(sub);
  const recurring = recurringOf(sub);
  await updateEntitlement(uid, {
    subscriptionId: sub.id,
    customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null,
    status: sub.status,
    interval: sub.items?.data?.[0]?.price?.recurring?.interval || null,
    cancelAtPeriodEnd: !!(sub.cancel_at_period_end || sub.cancel_at),
    paidUntil: live && end ? ts(end) : null,
    ...(recurring ? { recurring } : {}),
    ...(sub.start_date ? { startedAt: ts(sub.start_date * 1000) } : {}),
  });
  return uid;
}

/** A checkout that was paid: remembers the amount, and the account's first payment (once). */
async function notePayment(session, uid) {
  if (session.payment_status !== 'paid' || !(session.amount_total > 0) || !uid) return;
  const tax = session.total_details?.amount_tax || 0;
  const at = (session.created || Math.floor(Date.now() / 1000)) * 1000;
  await updateEntitlement(uid, (prev) => ({
    lastPayment: {
      amount: session.amount_total - tax,
      tax,
      currency: session.currency || 'usd',
      at: ts(at),
      txn: opaqueId(session.id),
    },
    // Only the very first payment counts: renewals, plan changes and coming back later don't move it.
    ...(prev.firstPaidAt ? {} : { firstPaidAt: ts(at), firstPaidUnverified: false }),
  }));
}

exports.stripeWebhook = onRequest({ secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET] }, async (req, res) => {
  let event;
  try {
    event = stripe().webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET.value());
  } catch (error) {
    logger.warn('Webhook signature check failed', { error: String(error) });
    res.status(400).send('Bad signature');
    return;
  }
  try {
    const object = event.data.object;
    switch (event.type) {
      case 'checkout.session.completed':
        if (object.mode === 'subscription' && object.subscription) {
          const sub = await fullSubscription(object.subscription);
          const uid = await applySubscription(sub, object.client_reference_id);
          // Reporting only: a problem here must never undo turning Plus on.
          await notePayment(object, uid).catch((error) => logger.warn('Payment not noted', { error: error.message }));
        }
        break;
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        // Fetched again so its discounts come filled in (the event only names them).
        await applySubscription(await fullSubscription(object).catch(() => object));
        break;
      default:
        break;
    }
    res.json({ received: true });
  } catch (error) {
    logger.error('Webhook not handled', { type: event.type, error: String(error) });
    res.status(500).send('Not handled'); // Stripe tries again later
  }
});

// ---------- Admin: fill in billing details for subscriptions from before they were kept ----------

/**
 * For each subscription missing its recurring price or first payment date, reads them from Stripe:
 * the price after discounts, and the first paid invoice (the real date, never a guess). If Stripe
 * has no paid invoice for it, the account is marked firstPaidUnverified so the report says so.
 * Admin only; run from the sign-ups page. Changes nothing in Stripe.
 */
exports.refreshBilling = onCall({ secrets: [STRIPE_SECRET_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const db = admin.firestore();
  if (!(await db.collection('admins').doc(request.auth.uid).get()).exists) {
    throw new HttpsError('permission-denied', 'Not an admin account.');
  }
  const ents = await db.collection('entitlements').where('subscriptionId', '!=', null).get();
  let updated = 0;
  let unverified = 0;
  for (const doc of ents.docs) {
    const ent = doc.data();
    if (!ent.subscriptionId || (ent.recurring && (ent.firstPaidAt || ent.firstPaidUnverified))) continue;
    let sub;
    try {
      sub = await fullSubscription(ent.subscriptionId);
      await applySubscription(sub, doc.id);
    } catch (error) {
      logger.warn('refreshBilling: subscription not read', { error: error.message });
      continue;
    }
    if (!ent.firstPaidAt) {
      // Every paid invoice for this customer, oldest first: the first one that took money.
      let invoices;
      try {
        invoices = await stripe().invoices.list({ customer: sub.customer, status: 'paid', limit: 100 });
      } catch (error) {
        // Usually the Stripe key can't read invoices: leave the date empty (shown as missing), never guess.
        logger.warn('refreshBilling: invoices not readable', { error: error.message });
        updated += 1;
        continue;
      }
      const paidAt = invoices.data
        .filter((i) => i.amount_paid > 0)
        .map((i) => i.status_transitions?.paid_at || i.created)
        .sort((a, b) => a - b)[0];
      await updateEntitlement(doc.id, (prev) => (prev.firstPaidAt ? {} : paidAt
        ? { firstPaidAt: ts(paidAt * 1000), firstPaidUnverified: false }
        : { firstPaidUnverified: true }));
      if (!paidAt) unverified += 1;
    }
    updated += 1;
  }
  return { updated, unverified };
});

// ---------- For other server code: may this account use a Plus feature? ----------

/**
 * True before launch (paywallLive off), or when the account's box has Plus: in a family box the
 * owner's Plus covers everyone, so both the account and its box owner are checked.
 */
async function hasPlus(uid) {
  const db = admin.firestore();
  const cfg = await db.collection('config').doc('app').get();
  if (!(cfg.exists && cfg.data().paywallLive === true)) return true;
  const household = await db.collection('households').where('members', 'array-contains', uid).limit(1).get();
  const owners = [uid, ...household.docs.map((d) => d.id)];
  const ents = await Promise.all([...new Set(owners)].map((id) => entRef(id).get()));
  const now = Date.now();
  return ents.some((e) => e.exists && e.data().plusUntil?.toMillis?.() > now);
}

exports.hasPlus = hasPlus;
exports._test = { plusUntilOf, periodEnd, PRICES, recurringOf, opaqueId, inFoundingHousehold, FOUNDING_MESSAGE };
