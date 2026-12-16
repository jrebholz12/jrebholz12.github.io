// Sign in, sign up, sign out and password reset. No page code talks to Firebase Auth directly.

import { app, auth, db } from './firebase.js';
import { signupSource } from '../../js/source.js';
import { track } from '../../js/analytics.js';
import { rememberSignupChoices, forgetSignupChoices, sendPendingChoices } from './data/consents.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  setPersistence,
  browserLocalPersistence,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';

// Stay signed in across visits.
setPersistence(auth, browserLocalPersistence).catch(() => {});

/** Calls back with the signed-in user, or null, now and whenever it changes. */
export function onUser(callback) {
  return onAuthStateChanged(auth, callback);
}

export function currentUser() {
  return auth.currentUser;
}

export function signIn(email, password) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

// RebzList's own emails are sent by its server code (functions/). If that isn't reachable,
// Firebase's built-in emails are used instead, so nobody is ever left without a link.
let callables;
export async function callServer(name, data) {
  callables ||= import('https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js')
    .then(({ getFunctions, httpsCallable }) => ({ fns: getFunctions(app), httpsCallable }));
  const { fns, httpsCallable } = await callables;
  const result = await httpsCallable(fns, name)(data);
  return result.data;
}
// Answers the server gives on purpose; anything else means "server not available, fall back".
const SERVER_ANSWERS = new Set(['functions/resource-exhausted', 'functions/invalid-argument', 'functions/unauthenticated']);

/**
 * New accounts get RebzList's welcome email (with the confirm link) from the server.
 * `marketing`: whether the optional email box was ticked (the Terms box is required by the form).
 */
export async function signUp(email, password, { marketing = false } = {}) {
  // Kept on this device until the server has recorded them (see data/consents.js).
  rememberSignupChoices(email, marketing);
  let result;
  try {
    result = await createUserWithEmailAndPassword(auth, email.trim(), password);
  } catch (error) {
    forgetSignupChoices(); // no new account (e.g. the email already has one): nothing to record
    throw error;
  }
  sendPendingChoices(result?.user);
  // Where they came from (?utm_source=instagram, say), for the sign-ups page. Never blocks signing up.
  callServer('noteSignup', { source: signupSource() }).catch(() => {});
  // Optional usage statistics (only if this visitor allowed them): the new account, then its
  // trial once the server confirms one was set up. Never blocks signing up.
  track('sign_up', { method: 'email' });
  if (result?.user?.uid) noteTrialStarted(result.user.uid);
  return result;
}

async function noteTrialStarted(uid) {
  try {
    await callServer('checkPlan'); // sets the trial up now if the server hasn't yet
    const snap = await getDoc(doc(db, 'entitlements', uid));
    const ent = snap.exists() ? snap.data() : {};
    if (!ent.founding && ent.trialEnds?.toMillis?.() > Date.now()) track('trial_started');
  } catch { /* statistics only */ }
}

/** Emails a link that confirms the address belongs to this person. */
export async function sendVerification() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await callServer('sendConfirmEmail');
    return;
  } catch (error) {
    if (error?.code === 'functions/resource-exhausted') throw Object.assign(new Error(error.message), { code: 'auth/too-many-requests' });
    if (SERVER_ANSWERS.has(error?.code)) throw error;
  }
  try {
    await sendEmailVerification(user, { url: `${location.origin}/app/` });
  } catch (error) {
    if (error?.code !== 'auth/unauthorized-continue-uri') throw error;
    await sendEmailVerification(user); // this address isn't on Firebase's approved list; send a plain link
  }
}

/** Checks whether the email was confirmed since sign-in (clicking the link doesn't tell an open page). */
export async function refreshVerified() {
  const user = auth.currentUser;
  if (!user || user.emailVerified) return !!user?.emailVerified;
  await user.reload();
  if (auth.currentUser.emailVerified) await auth.currentUser.getIdToken(true); // so security rules see it
  return auth.currentUser.emailVerified;
}

export async function resetPassword(email) {
  try {
    await callServer('sendPasswordReset', { email: email.trim() });
  } catch (error) {
    if (error?.code === 'functions/invalid-argument') throw Object.assign(new Error(error.message), { code: 'auth/invalid-email' });
    if (SERVER_ANSWERS.has(error?.code)) throw error;
    await sendPasswordResetEmail(auth, email.trim());
  }
}

export function signOutUser() {
  return signOut(auth);
}

const MESSAGES = {
  'auth/invalid-email': 'That email address doesn’t look right.',
  'auth/missing-email': 'Enter your email address first.',
  'auth/invalid-credential': 'That email and password don’t match. Try again, or reset your password.',
  'auth/invalid-login-credentials': 'That email and password don’t match. Try again, or reset your password.',
  'auth/wrong-password': 'That email and password don’t match. Try again, or reset your password.',
  'auth/user-not-found': 'There’s no account with that email yet. You can create one below.',
  'auth/email-already-in-use': 'There’s already an account with that email. Try signing in.',
  'auth/weak-password': 'Use at least 6 characters for your password.',
  'auth/too-many-requests': 'Too many tries in a row. Wait a few minutes and try again.',
  'auth/network-request-failed': 'Can’t reach the internet right now. Check your connection.',
};

/** Turns a Firebase error into a sentence a person can act on. */
export function friendlyError(error) {
  return MESSAGES[error?.code] || 'Something went wrong. Please try again.';
}
