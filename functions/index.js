// RebzList's server code: sends RebzList's own emails through Resend (resend.com).
//
// Deploy from the repository folder:  firebase deploy --only functions
// The Resend key lives in Google Secret Manager:  firebase functions:secrets:set RESEND_API_KEY

const functionsV1 = require('firebase-functions/v1');
const { onCall, HttpsError } = require('firebase-functions/https');
const { onDocumentCreated } = require('firebase-functions/firestore');
const { onSchedule } = require('firebase-functions/scheduler');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const admin = require('firebase-admin');
const emails = require('./emails');

admin.initializeApp();

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const FROM = 'The RebzList Team <hello@rebzlist.com>';
const APP_URL = 'https://rebzlist.com/app/';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalEmail = (e) => String(e ?? '').trim().toLowerCase();

// ---------- Sending ----------

async function send(to, message) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY.value()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject: message.subject, html: message.html, text: message.text, ...(message.headers ? { headers: message.headers } : {}) }),
  });
  if (!response.ok) {
    throw new Error(`Resend refused the email (${response.status}): ${await response.text()}`);
  }
}

/**
 * Keeps any one person, address or sender from sending too many emails.
 * emailLog/{key} = { last, day, count, expireAt }; the app can't read or write it (no security rule allows it).
 * expireAt is 30 days after the last use, for a Firestore TTL policy on emailLog (founder enables it).
 */
async function allowed(key, { gapSeconds = 0, perDay }) {
  const ref = admin.firestore().collection('emailLog').doc(key.replace(/\//g, '_').slice(0, 400));
  const today = new Date().toISOString().slice(0, 10);
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const log = snap.exists ? snap.data() : {};
    const now = Date.now();
    if (gapSeconds && log.last && now - log.last < gapSeconds * 1000) return false;
    const count = log.day === today ? log.count || 0 : 0;
    if (count >= perDay) return false;
    // expireAt: lets a Firestore TTL policy remove counters unused for 30 days (refreshed on every use).
    tx.set(ref, { last: now, day: today, count: count + 1, expireAt: admin.firestore.Timestamp.fromMillis(now + 30 * 864e5) });
    return true;
  });
}

async function hasAccount(email) {
  try {
    await admin.auth().getUserByEmail(email);
    return true;
  } catch {
    return false;
  }
}

// Links that return people to the app afterwards; plain links if Firebase hasn't approved rebzlist.com.
async function withContinue(make, email) {
  try {
    return await make(email, { url: APP_URL });
  } catch (error) {
    if (!String(error?.code).includes('unauthorized-continue-uri')) throw error;
    return make(email);
  }
}
const verifyLink = (email) => withContinue((e, s) => admin.auth().generateEmailVerificationLink(e, s), email);
const resetLink = (email) => withContinue((e, s) => admin.auth().generatePasswordResetLink(e, s), email);

// ---------- New account: welcome email with the confirm link ----------

exports.welcomeEmail = functionsV1
  .runWith({ secrets: [RESEND_API_KEY] })
  .auth.user()
  .onCreate(async (user) => {
    if (!user.email) return;
    try {
      const confirmLink = await verifyLink(user.email);
      await send(user.email, emails.welcome({ confirmLink }));
    } catch (error) {
      logger.error('Welcome email not sent', { uid: user.uid, error: String(error) });
    }
  });

// ---------- "Send link" on the Confirm your email banner ----------

exports.sendConfirmEmail = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const user = await admin.auth().getUser(request.auth.uid);
  if (!user.email) throw new HttpsError('failed-precondition', 'This account has no email address.');
  if (user.emailVerified) return { sent: false, alreadyConfirmed: true };
  if (!(await allowed(`confirm_${user.uid}`, { gapSeconds: 60, perDay: 10 }))) {
    throw new HttpsError('resource-exhausted', 'A link was sent a moment ago. Check your email, or try again in a few minutes.');
  }
  const link = await verifyLink(user.email);
  await send(user.email, emails.confirmEmail({ link }));
  return { sent: true };
});

// ---------- Forgot your password? ----------
// Always answers "sent", so nobody can use it to find out which emails have accounts.

exports.sendPasswordReset = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  const email = normalEmail(request.data?.email);
  if (!EMAIL.test(email)) throw new HttpsError('invalid-argument', 'That email address doesn’t look right.');
  if (!(await allowed(`reset_${email}`, { gapSeconds: 60, perDay: 5 }))) return { sent: true };
  let link;
  try {
    link = await resetLink(email);
  } catch (error) {
    if (error?.code === 'auth/user-not-found' || error?.code === 'auth/email-not-found') return { sent: true };
    throw error;
  }
  await send(email, emails.passwordReset({ link }));
  return { sent: true };
});

// ---------- A recipe was sent to someone ----------

exports.recipeSentEmail = onDocumentCreated({ document: 'sharedRecipes/{id}', secrets: [RESEND_API_KEY] }, async (event) => {
  const data = event.data?.data();
  if (!data) return;
  const to = normalEmail(data.toEmail);
  if (!EMAIL.test(to)) return;
  try {
    // Limits per sender and per recipient keep this from being used to send spam.
    // Several recipes sent together: one email, from the batch's lead recipe, listing them all.
    let titles = null;
    if (data.batch) {
      if (data.batch.lead !== true) return;
      const together = await admin.firestore().collection('sharedRecipes')
        .where('batch.id', '==', String(data.batch.id)).limit(30).get();
      titles = together.docs.map((d) => d.data())
        .filter((d) => d.fromUid === data.fromUid && normalEmail(d.toEmail) === to)
        .map((d) => d.recipe?.title || 'A recipe');
    }
    if (!(await allowed(`send_${data.fromUid}`, { perDay: 30 }))) return;
    if (!(await allowed(`to_${to}`, { perDay: 10 }))) return;
    const hasAcct = await hasAccount(to);
    const message = titles && titles.length > 1
      ? emails.recipesSent({ fromName: data.fromName, titles, note: data.note, hasAccount: hasAcct })
      : emails.recipeSent({ fromName: data.fromName, title: data.recipe?.title, note: data.note, hasAccount: hasAcct });
    await send(to, message);
  } catch (error) {
    logger.error('Recipe email not sent', { id: event.params.id, error: String(error) });
  }
});

// ---------- Someone was invited to a family box ----------

exports.familyInviteEmail = onDocumentCreated({ document: 'familyInvites/{id}', secrets: [RESEND_API_KEY] }, async (event) => {
  const data = event.data?.data();
  if (!data) return;
  const to = normalEmail(data.toEmail);
  if (!EMAIL.test(to)) return;
  try {
    if (!(await allowed(`invite_${data.ownerUid}`, { perDay: 20 }))) return;
    if (!(await allowed(`to_${to}`, { perDay: 10 }))) return;
    await send(to, emails.familyInvite({ fromName: data.fromName, hasAccount: await hasAccount(to) }));
  } catch (error) {
    logger.error('Family invite email not sent', { id: event.params.id, error: String(error) });
  }
});

// ---------- First-week emails (M001): opted-in people only; off until config/app.firstWeekEmails = "on" ----------

const firstWeek = require('./firstWeek');
exports.firstWeekEmails = onSchedule({ schedule: 'every day 10:00', timeZone: 'America/New_York', secrets: [RESEND_API_KEY] }, async () => {
  const summary = await firstWeek.runDaily(send);
  logger.info('First-week emails', summary);
});

/** Admin only: sends the three first-week emails, marked [Test], to the admin's own address. */
exports.sendFirstWeekTests = onCall({ secrets: [RESEND_API_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!(await admin.firestore().collection('admins').doc(request.auth.uid).get()).exists) {
    throw new HttpsError('permission-denied', 'Not an admin account.');
  }
  if (!(await allowed(`firstweek_test_${request.auth.uid}`, { perDay: 5 }))) {
    throw new HttpsError('resource-exhausted', 'That’s enough test sends for today.');
  }
  return firstWeek.sendTests(send, request.auth.uid);
});

// ---------- RebzList Plus (plans and Stripe) ----------

const billing = require('./billing');
exports.startTrial = billing.startTrial;
exports.checkPlan = billing.checkPlan;
exports.createCheckout = billing.createCheckout;
exports.createPortal = billing.createPortal;
exports.stripeWebhook = billing.stripeWebhook;
exports.refreshBilling = billing.refreshBilling;

// ---------- Where sign-ups come from (?utm_source= tags) ----------

const signups = require('./signups');
exports.noteSignup = signups.noteSignup;
exports.signupStats = signups.signupStats;
exports.setHouseholdClass = signups.setHouseholdClass;
exports.checkActivation = signups.checkActivation;

// ---------- Fill in a card from a recipe's web link (RebzList Plus in the app) ----------

const { importFromLink, ImportError } = require('./importRecipe');
const consents = require('./consents');

exports.importRecipe = onCall({ timeoutSeconds: 30 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const link = String(request.data?.url ?? '').trim().slice(0, 2000);
  if (!link) throw new HttpsError('invalid-argument', 'Paste a recipe’s web link first.');
  await consents.requireTerms(request.auth.uid);
  if (!(await billing.hasPlus(request.auth.uid))) {
    throw new HttpsError('permission-denied', 'Filling in a card from a web link is part of RebzList Plus.');
  }
  if (!(await allowed(`import_${request.auth.uid}`, { gapSeconds: 2, perDay: 60 }))) {
    throw new HttpsError('resource-exhausted', 'That’s a lot of imports for one day. Try again tomorrow.');
  }
  try {
    return await importFromLink(link);
  } catch (error) {
    if (error instanceof ImportError) {
      throw new HttpsError(error.code === 'bad-link' ? 'invalid-argument' : 'unavailable', error.message);
    }
    logger.error('Recipe import failed', { link, error: String(error) });
    throw new HttpsError('internal', 'Something went wrong reading that page. Try again, or paste the recipe in yourself.');
  }
});

// ---------- Fill in a card from a photo of a recipe card (RebzList Plus in the app) ----------

const { readRecipeCard, CardError } = require('./readCard');

exports.readRecipeCard = onCall({ timeoutSeconds: 90, memory: '512MiB' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  await consents.requireTerms(request.auth.uid);
  if (!(await billing.hasPlus(request.auth.uid))) {
    throw new HttpsError('permission-denied', 'Reading recipe cards is part of RebzList Plus.');
  }
  if (!(await allowed(`card_${request.auth.uid}`, { gapSeconds: 3, perDay: 40 }))) {
    throw new HttpsError('resource-exhausted', 'That’s a lot of recipe cards for one day. Try again tomorrow.');
  }
  try {
    return await readRecipeCard(request.data?.images, logger);
  } catch (error) {
    if (error instanceof CardError) {
      const code = { 'bad-photo': 'invalid-argument', 'not-a-recipe': 'not-found', setup: 'failed-precondition', busy: 'resource-exhausted' }[error.code] || 'unavailable';
      throw new HttpsError(code, error.message);
    }
    logger.error('Recipe card read failed', { error: String(error) });
    throw new HttpsError('internal', 'The card couldn’t be read just now. Try again in a minute.');
  }
});

// ---------- Terms acceptance and optional email preferences (A008) ----------

exports.recordConsents = consents.recordConsents;
exports.setEmailPreference = consents.setEmailPreference;
exports.myConsents = consents.myConsents;
exports.unsubscribe = consents.unsubscribe;
exports.unsubscribeOneClick = consents.unsubscribeOneClick;
exports.marketingList = consents.marketingList;
exports.checkEligibility = consents.checkEligibility;
