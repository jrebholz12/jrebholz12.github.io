// Terms acceptance in the app (A008).
//
// - The two sign-up checkboxes (also used by the acceptance window), as one piece of markup.
// - On every app page, once signed in:
//   * sign-up choices that didn't reach the server yet are sent again;
//   * an account created on or after config/app.consentRequiredFrom with no Terms acceptance on
//     record gets a window it can't close until it accepts (the server refuses Plus checkout,
//     web-link import and Snap a card for such accounts too, see functions/consents.js);
//   * an older account gets a small banner on the Cookbook it can put off for 7 days. It never
//     blocks anything.
// This window is part of the app's interface, not a security boundary: the server checks above
// are what protect those operations.

import { sendPendingChoices, myConsents, acceptTerms, consentRequiredFrom, TERMS_LINK, PRIVACY_LINK, MARKETING_TEXT } from '../data/consents.js';
import { signOutUser } from '../auth.js';

const SNOOZE_KEY = 'rebzlist.termsPromptSnoozed';
const WEEK = 7 * 864e5;

/** The required Terms box and the optional email box. Both start unticked. */
export function consentFields(prefix) {
  return `
    <div class="consent-fields">
      <div class="check-row">
        <input type="checkbox" id="${prefix}-terms" data-consent-terms>
        <label for="${prefix}-terms">I agree to the <a href="${TERMS_LINK}" target="_blank" rel="noopener">Terms of Service</a>
          and acknowledge the <a href="${PRIVACY_LINK}" target="_blank" rel="noopener">Privacy Policy</a>.</label>
      </div>
      <div class="check-row">
        <input type="checkbox" id="${prefix}-marketing" data-consent-marketing>
        <label for="${prefix}-marketing">${MARKETING_TEXT}</label>
      </div>
    </div>`;
}

let dialog;
let checked = false;

function buildDialog() {
  dialog = document.createElement('dialog');
  dialog.className = 'consent-dialog';
  dialog.setAttribute('aria-labelledby', 'consent-title');
  dialog.innerHTML = `
    <div class="dialog-head"><h2 id="consent-title" data-consent-title>Before you start</h2></div>
    <form class="dialog-form" data-consent-form novalidate>
      <p data-consent-intro>Please look over how RebzList works and agree to continue.</p>
      ${consentFields('gate')}
      <p class="message" data-consent-message role="status"></p>
      <button class="btn" type="submit">Continue</button>
      <button class="btn-link" type="button" data-consent-later hidden>Not now</button>
      <button class="btn-link" type="button" data-consent-signout>Sign out</button>
    </form>`;
  document.body.append(dialog);
  const message = dialog.querySelector('[data-consent-message]');
  dialog.querySelector('[data-consent-form]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const terms = dialog.querySelector('[data-consent-terms]');
    if (!terms.checked) {
      message.textContent = 'Please agree to the Terms of Service to continue.';
      message.className = 'message error';
      terms.focus();
      return;
    }
    const button = dialog.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await acceptTerms(dialog.querySelector('[data-consent-marketing]').checked);
      document.querySelector('.consent-banner')?.remove();
      dialog.dataset.locked = '';
      dialog.close();
    } catch {
      message.textContent = 'That didn’t save. Check your connection and try again.';
      message.className = 'message error';
    } finally {
      button.disabled = false;
    }
  });
  // The required window can't be dismissed with Escape.
  dialog.addEventListener('cancel', (event) => { if (dialog.dataset.locked === '1') event.preventDefault(); });
  dialog.querySelector('[data-consent-later]').addEventListener('click', () => {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now())); } catch { /* storage unavailable */ }
    document.querySelector('.consent-banner')?.remove();
    dialog.close();
  });
  dialog.querySelector('[data-consent-signout]').addEventListener('click', async () => {
    dialog.dataset.locked = '';
    dialog.close();
    await signOutUser();
  });
}

function openDialog({ required }) {
  if (!dialog) buildDialog();
  dialog.dataset.locked = required ? '1' : '';
  dialog.querySelector('[data-consent-title]').textContent = required ? 'Before you start' : 'Our Terms and Privacy Policy';
  dialog.querySelector('[data-consent-intro]').textContent = required
    ? 'Please look over how RebzList works and agree to continue.'
    : 'We’ve added our Terms of Service and Privacy Policy to RebzList accounts. Please take a look and agree when you’re ready. Nothing changes about your recipes, menu or lists.';
  dialog.querySelector('[data-consent-later]').hidden = required;
  dialog.querySelector('[data-consent-signout]').hidden = !required;
  dialog.querySelector('[data-consent-message]').textContent = '';
  if (!dialog.open) dialog.showModal();
}

function showBanner() {
  if (document.querySelector('.consent-banner')) return;
  try {
    const snoozed = Number(localStorage.getItem(SNOOZE_KEY) || 0);
    if (Date.now() - snoozed < WEEK) return;
  } catch { /* storage unavailable: show it */ }
  const banner = document.createElement('section');
  banner.className = 'consent-banner';
  banner.setAttribute('aria-label', 'Terms of Service and Privacy Policy');
  banner.innerHTML = `
    <p>We’ve added our Terms of Service and Privacy Policy to RebzList accounts. Please take a look.</p>
    <div class="consent-banner-actions">
      <button class="btn consent-review" type="button" data-review>Review</button>
      <button class="btn-link" type="button" data-later>Not now</button>
    </div>`;
  banner.querySelector('[data-review]').addEventListener('click', () => openDialog({ required: false }));
  banner.querySelector('[data-later]').addEventListener('click', () => {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now())); } catch { /* storage unavailable */ }
    banner.remove();
  });
  // Right under the header, so it shows whatever state the page is in (empty cookbook, menu…).
  const header = document.getElementById('site-header');
  if (header) header.after(banner);
  else document.body.prepend(banner);
}

/**
 * Runs once per page after sign-in. `page` is the header's page id ('cookbook' shows the banner).
 * If the server can't be reached, it does nothing: it never blocks on a guess.
 */
export async function checkConsent(user, page) {
  if (!user || checked) return;
  checked = true;
  try {
    await sendPendingChoices(user);
    const state = await myConsents();
    if (!state || state.termsCurrent) return;
    const from = await consentRequiredFrom();
    const created = Date.parse(user.metadata?.creationTime || '');
    if (from && created >= from && !state.terms) openDialog({ required: true });
    else if (page === 'cookbook' && !location.pathname.endsWith('recipe.html')) showBanner();
  } catch (error) {
    console.warn('Terms check skipped', error);
  }
}

/** For the Account screen: let the next sign-in check again. */
export function resetConsentCheck() {
  checked = false;
}
