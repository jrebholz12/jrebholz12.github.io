// The account's profile: users/{uid}. Today it holds the family name.

import { db } from '../firebase.js';
import { doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

/** Returns { familyName } for the account. Reads the old site's `lastName` field too. */
/** The store picked for "Ordering pickup or delivery?" search links (per person; null = off). */
export async function getShopStore(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? snap.data().shopStore ?? null : null;
}
export function setShopStore(uid, id) {
  return setDoc(doc(db, 'users', uid), { shopStore: id || null }, { merge: true });
}

export async function getProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  const data = snap.exists() ? snap.data() : {};
  return { familyName: (data.familyName ?? data.lastName ?? '').trim(), theme: data.theme ?? null };
}

/** Saves the family name. Also writes `lastName` so the old site keeps showing it. */
export function saveFamilyName(uid, name) {
  const clean = name.trim().slice(0, 60);
  return setDoc(doc(db, 'users', uid), { familyName: clean, lastName: clean }, { merge: true });
}

/** Saves the chosen theme so it follows the account to other devices. */
export function saveTheme(uid, theme) {
  return setDoc(doc(db, 'users', uid), { theme }, { merge: true });
}

/**
 * In-app notices this person has put away for good (A009), on every device:
 * users/{uid}.notices = { trialEnded: Timestamp, samplePrompt: Timestamp }.
 */
export async function getNotices(uid) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return (snap.exists() && snap.data().notices) || {};
  } catch {
    return {};
  }
}

const NOTICES = new Set(['trialEnded', 'samplePrompt', 'emailPrompt']);

/** "Not now" on the invite prompt: hidden for 7 days the first time, for good the second. */
export function snoozeInvitePrompt(uid, previous) {
  const count = (previous?.count || 0) + 1;
  const until = count >= 2 ? null : new Date(Date.now() + 7 * 864e5);
  return setDoc(doc(db, 'users', uid), { notices: { invitePrompt: { count, until, forGood: count >= 2 } } }, { merge: true });
}
export function dismissNotice(uid, key) {
  if (!NOTICES.has(key)) return Promise.resolve();
  return setDoc(doc(db, 'users', uid), { notices: { [key]: new Date() } }, { merge: true });
}
