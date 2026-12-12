// Sign in, sign up, sign out and password reset. No page code talks to Firebase Auth directly.

import { auth } from './firebase.js';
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

export async function signUp(email, password) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  sendVerification().catch(() => {}); // so family can send them recipes; not required to use the app
  return cred;
}

/** Emails a link that confirms the address belongs to this person. */
export async function sendVerification() {
  const user = auth.currentUser;
  if (!user) return;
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

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email.trim());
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
