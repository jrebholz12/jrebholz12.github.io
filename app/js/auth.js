// Sign in, sign up, sign out and password reset. No page code talks to Firebase Auth directly.

import { auth } from './firebase.js';
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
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

export function signUp(email, password) {
  return createUserWithEmailAndPassword(auth, email.trim(), password);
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
