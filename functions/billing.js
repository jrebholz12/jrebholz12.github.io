// RebzList Plus: who has it, and paying for it through Stripe.
//
// entitlements/{uid} (written only here; the app can read its own and its family box's):
//   founding: true            accounts from before the paywall: Plus free for life
//   trialEnds: Timestamp      new accounts: 14 days of Plus, no card needed
//   paidUntil: Timestamp      a Stripe subscription's current period end (null when it has ended)
//   status, interval, cancelAtPeriodEnd, customerId, subscriptionId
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

async function updateEntitlement(uid, changes) {
  const ref = entRef(uid);
  await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = { ...(snap.exists ? snap.data() : {}), ...changes };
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

// ---------- Upgrade: a Stripe Checkout page ----------

exports.createCheckout = onCall({ secrets: [STRIPE_SECRET_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const price = PRICES[request.data?.plan];
  if (!price) throw new HttpsError('invalid-argument', 'Choose monthly or yearly.');
  const uid = request.auth.uid;
  const ent = await ensureEntitlement(uid);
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

async function applySubscription(sub, uidHint) {
  const uid = sub.metadata?.uid || uidHint;
  if (!uid) {
    logger.warn('Subscription without a RebzList account', { subscription: sub.id });
    return;
  }
  const live = ['active', 'trialing', 'past_due'].includes(sub.status);
  const end = periodEnd(sub);
  await updateEntitlement(uid, {
    subscriptionId: sub.id,
    customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null,
    status: sub.status,
    interval: sub.items?.data?.[0]?.price?.recurring?.interval || null,
    cancelAtPeriodEnd: !!(sub.cancel_at_period_end || sub.cancel_at),
    paidUntil: live && end ? ts(end) : null,
  });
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
          const sub = await stripe().subscriptions.retrieve(object.subscription);
          await applySubscription(sub, object.client_reference_id);
        }
        break;
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await applySubscription(object);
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

// For tests.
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
exports._test = { plusUntilOf, periodEnd, PRICES };
