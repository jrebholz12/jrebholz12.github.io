// Terms acceptance and optional email preferences (A008). Every record is written by the server
// (functions/consents.js); the browser only asks for changes and reads the account's own state.
//
// Sign-up keeps the person's choices on this device until the server has them, so a dropped
// connection right after "Create account" doesn't lose them: they're sent again on the next page.
// Retrying is safe: the server records each Terms version once, and the sign-up email choice only
// counts if the account has never chosen before.

import { callServer } from '../auth.js';
import { db } from '../firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const PENDING_KEY = 'rebzlist.consentPending';
const WEEK = 7 * 864e5;

const store = {
  get() { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; } },
  set(value) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ } },
  clear() { try { localStorage.removeItem(PENDING_KEY); } catch { /* storage unavailable */ } },
};

/** Called just before creating the account: remembers what was ticked, for this email address. */
export function rememberSignupChoices(email, marketing) {
  store.set({ email: String(email).trim().toLowerCase(), marketing: !!marketing, at: Date.now() });
}

export function forgetSignupChoices() {
  store.clear();
}

let inflight = null;

/** Sends the remembered sign-up choices for this account, if there are any. Never throws. */
export function sendPendingChoices(user) {
  // Sign-up and the page's own check can both ask at once: they share one request.
  inflight ||= sendPending(user).finally(() => { inflight = null; });
  return inflight;
}

async function sendPending(user) {
  const pending = store.get();
  if (!pending || !user?.email) return false;
  if (pending.email !== user.email.toLowerCase() || Date.now() - pending.at > WEEK) {
    if (Date.now() - pending.at > WEEK) store.clear();
    return false;
  }
  try {
    await callServer('recordConsents', { termsAccepted: true, marketing: pending.marketing, source: 'signup' });
    store.clear();
    return true;
  } catch {
    return false; // tried again on the next page
  }
}

/** The account's own record: { terms, privacy, marketing, termsCurrent }, or null if it can't be read now. */
export async function myConsents() {
  try {
    return await callServer('myConsents');
  } catch {
    return null;
  }
}

/** From the acceptance screen or the existing-account prompt. */
export function acceptTerms(marketing) {
  return callServer('recordConsents', { termsAccepted: true, marketing: !!marketing, source: 'prompt' });
}

/**
 * The Account screen's switch. `basedOn` is the time of the setting the screen was showing, so a
 * change made elsewhere in the meantime isn't silently overwritten (the server answers 'aborted').
 */
export function setEmailPreference(optIn, basedOn, source = 'account') {
  return callServer('setEmailPreference', { optIn: !!optIn, basedOn: basedOn ?? null, source });
}

/** Accounts created on or after this moment must accept the Terms before using the app (config/app). */
export async function consentRequiredFrom() {
  try {
    const snap = await getDoc(doc(db, 'config', 'app'));
    const t = snap.exists() ? snap.data().consentRequiredFrom : null;
    return t?.toMillis ? t.toMillis() : null;
  } catch {
    return null;
  }
}

export const TERMS_LINK = '../terms.html';
export const PRIVACY_LINK = '../privacy.html';
// Must match MARKETING_TEXT['mkt-v2'] in functions/consents.js (the server records which wording was shown).
export const MARKETING_TEXT = 'Yes, email me tips for my first week, a heads-up before my trial ends, and occasional updates and offers. Unsubscribe anytime. (Optional)';
