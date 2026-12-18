// The shared header: family name title, page tabs, and the sign-in and account windows.
// Each page has <header id="site-header" data-page="cookbook|box|list"></header> and calls initHeader().

import { onUser, signIn, signUp, resetPassword, signOutUser, friendlyError } from '../auth.js';
import { getProfile, saveFamilyName, saveTheme } from '../data/profile.js';
import { boxFor } from '../data/family.js';
import { openFamilyDialog } from './familyDialog.js';
import { myName, saveMyName } from '../data/me.js';
import { planFor, openBillingPortal } from '../data/plan.js';
import { openUpgrade } from './upgrade.js';
import { THEMES, applyTheme, currentTheme } from './theme.js';
import { canInstall, install, onInstallChange } from './install.js';
import { openAnalyticsSettings, analyticsSettingsAvailable } from '../../../js/analytics.js';
import { consentFields, checkConsent } from './consentGate.js';
import { myConsents, setEmailPreference } from '../data/consents.js';
import { notePlusUse } from '../data/milestones.js';

const NAME_KEY = 'rebzlist.familyName';

const TABS = [
  { id: 'box', label: 'Recipe Box', href: 'box.html' },
  { id: 'cookbook', label: 'Cookbook', href: './' },
  { id: 'list', label: 'Grocery List', href: 'list.html' },
];

const CLOSE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

// Static markup only: anything a person typed is set with textContent, never as HTML.
const TEMPLATE = `
  <div class="brand-top">
    <a class="eyebrow eyebrow-logo" href="../" aria-label="RebzList home page"><img class="logo-light" src="../media/rebzlist-wordmark.png" alt="" width="79" height="24"><img class="logo-dark" src="../media/rebzlist-wordmark-reversed.png" alt="" width="79" height="24"></a>
    <button type="button" class="account-button" data-account></button>
  </div>
  <div class="brand">
    <h1 class="site-title" data-title>Your Family Cookbook</h1>
  </div>
  <nav class="tabs" aria-label="Main" data-tabs></nav>

  <dialog data-auth-dialog aria-labelledby="auth-title">
    <div class="dialog-head">
      <h2 id="auth-title" data-auth-title>Sign in</h2>
      <button type="button" class="close-x" data-close aria-label="Close">${CLOSE_ICON}</button>
    </div>
    <form class="dialog-form" data-auth-form novalidate>
      <div class="stack">
        <label class="label" for="auth-email">Email</label>
        <input class="field" id="auth-email" type="email" autocomplete="email" required>
      </div>
      <div class="stack">
        <label class="label" for="auth-password">Password</label>
        <input class="field" id="auth-password" type="password" autocomplete="current-password" required>
      </div>
      <div class="stack" data-signup-only hidden>
        <label class="label" for="auth-password2">Password again</label>
        <input class="field" id="auth-password2" type="password" autocomplete="new-password">
      </div>
      <div data-signup-only hidden>${consentFields('signup')}</div>
      <p class="message" data-auth-message role="status"></p>
      <button class="btn" type="submit" data-auth-submit>Sign in</button>
      <button class="btn-link" type="button" data-forgot>Forgot your password?</button>
      <p class="message muted" data-switch-text>New here? <button class="btn-link" type="button" data-switch>Create an account</button></p>
    </form>
  </dialog>

  <dialog data-account-dialog aria-labelledby="account-title">
    <div class="dialog-head">
      <h2 id="account-title">Your account</h2>
      <button type="button" class="close-x" data-close aria-label="Close">${CLOSE_ICON}</button>
    </div>
    <form class="dialog-form" data-account-form>
      <p class="message muted" data-account-email></p>
      <div class="plan-box" data-plan-box hidden></div>
      <div class="stack">
        <label class="label" for="family-name">Family name, shown as “The ___ Family Cookbook”</label>
        <input class="field" id="family-name" maxlength="60" autocomplete="family-name">
      </div>
      <div class="stack">
        <label class="label" for="my-name">Your name, shown as “Added by ___” in a family box</label>
        <input class="field" id="my-name" maxlength="40" autocomplete="given-name" placeholder="Mom, Dad, Jane…">
      </div>
      <p class="message" data-account-message role="status"></p>
      <button class="btn" type="submit">Save</button>
      <button class="btn btn-outline" type="button" data-family-open>Family box: share with family</button>
      <fieldset class="theme-picker" data-theme-picker>
        <legend class="label">Theme: colors and fonts</legend>
      </fieldset>
      <button class="btn btn-outline" type="button" data-install-account hidden>Add RebzList to your Home Screen</button>
      <fieldset class="email-prefs" data-email-prefs hidden>
        <legend class="label">Email preferences</legend>
        <div class="check-row">
          <input type="checkbox" id="email-optin" data-email-optin>
          <label for="email-optin">Yes, email me tips for my first week, a heads-up before my trial ends, and occasional updates and offers. Unsubscribe anytime.</label>
        </div>
        <p class="muted small">Account, security and billing emails are always sent.</p>
        <p class="message" data-email-message role="status"></p>
      </fieldset>
      <button class="btn btn-quiet" type="button" data-analytics-settings hidden>Analytics settings</button>
      <button class="btn btn-quiet" type="button" data-signout>Sign out</button>
    </form>
  </dialog>
`;

export function initHeader() {
  const root = document.getElementById('site-header');
  if (!root) return;
  root.classList.add('site-header');
  root.innerHTML = TEMPLATE;

  const $ = (sel) => root.querySelector(sel);
  const title = $('[data-title]');

  // On a computer the logo opens rebzlist.com in a new tab, so the app stays where it was.
  // (Phones, and the home-screen app, open it in place; "Open my cookbook" leads back.)
  const desktop = matchMedia('(hover: hover) and (pointer: fine) and (min-width: 721px), (min-width: 1000px)');
  const logo = $('.eyebrow-logo');
  const setLogoTarget = () => {
    if (desktop.matches) { logo.target = '_blank'; logo.rel = 'noopener'; } else { logo.removeAttribute('target'); logo.removeAttribute('rel'); }
  };
  setLogoTarget();
  desktop.addEventListener('change', setLogoTarget);
  const accountBtn = $('[data-account]');
  const authDialog = $('[data-auth-dialog]');
  const accountDialog = $('[data-account-dialog]');

  // Tabs
  const page = root.dataset.page;
  const nav = $('[data-tabs]');
  for (const tab of TABS) {
    const a = document.createElement('a');
    a.className = 'tab';
    a.href = tab.href;
    a.textContent = tab.label;
    if (tab.id === page) a.setAttribute('aria-current', 'page');
    nav.append(a);
  }

  root.querySelectorAll('[data-close]').forEach((btn) =>
    btn.addEventListener('click', () => btn.closest('dialog').close())
  );

  // ----- Sign in / create account -----
  let mode = 'signin';
  const form = $('[data-auth-form]');
  const email = $('#auth-email');
  const password = $('#auth-password');
  const password2 = $('#auth-password2');
  const authMessage = $('[data-auth-message]');

  function setMode(next) {
    mode = next;
    const signup = mode === 'signup';
    $('[data-auth-title]').textContent = signup ? 'Create an account' : 'Sign in';
    $('[data-auth-submit]').textContent = signup ? 'Create account' : 'Sign in';
    root.querySelectorAll('[data-signup-only]').forEach((el) => { el.hidden = !signup; });
    $('[data-forgot]').hidden = signup;
    password.autocomplete = signup ? 'new-password' : 'current-password';
    const switchText = $('[data-switch-text]');
    switchText.firstChild.textContent = signup ? 'Already have an account? ' : 'New here? ';
    $('[data-switch]').textContent = signup ? 'Sign in' : 'Create an account';
    showMessage(authMessage, '');
  }

  $('[data-switch]').addEventListener('click', () => setMode(mode === 'signin' ? 'signup' : 'signin'));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!email.value.trim()) return showMessage(authMessage, 'Enter your email address.', 'error');
    if (password.value.length < 6) return showMessage(authMessage, 'Passwords are at least 6 characters.', 'error');
    if (mode === 'signup' && password.value !== password2.value) {
      return showMessage(authMessage, 'The two passwords don’t match.', 'error');
    }
    const termsBox = form.querySelector('[data-consent-terms]');
    if (mode === 'signup' && !termsBox.checked) {
      termsBox.focus();
      return showMessage(authMessage, 'Please agree to the Terms of Service to continue.', 'error');
    }
    const submit = $('[data-auth-submit]');
    submit.disabled = true;
    try {
      if (mode === 'signup') await signUp(email.value, password.value, { marketing: form.querySelector('[data-consent-marketing]').checked });
      else await signIn(email.value, password.value);
      form.reset();
      authDialog.close();
    } catch (error) {
      showMessage(authMessage, friendlyError(error), 'error');
    } finally {
      submit.disabled = false;
    }
  });

  $('[data-forgot]').addEventListener('click', async () => {
    if (!email.value.trim()) return showMessage(authMessage, 'Enter your email above, then tap this again.', 'error');
    try {
      await resetPassword(email.value);
      showMessage(authMessage, 'Check your email for a link to reset your password.', 'success');
    } catch (error) {
      showMessage(authMessage, friendlyError(error), 'error');
    }
  });

  // ----- Account -----
  let user = null;
  let plan = null; // RebzList Plus status for this box
  const familyInput = $('#family-name');
  const accountMessage = $('[data-account-message]');

  accountBtn.addEventListener('click', () => {
    if (user) {
      showMessage(accountMessage, '');
      accountDialog.showModal();
    } else {
      setMode('signin');
      authDialog.showModal();
      email.focus();
    }
  });

  $('[data-account-form]').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const box = await boxFor(user);
      await saveFamilyName(box.boxUid, familyInput.value);
      await saveMyName($('#my-name').value, box.household ? box.boxUid : '');
      setTitle(familyInput.value);
      accountDialog.close();
    } catch {
      showMessage(accountMessage, 'Couldn’t save just now. Please try again.', 'error');
    }
  });

  // ----- Theme picker: changes the look right away and saves it to the account -----
  const picker = $('[data-theme-picker]');
  for (const theme of THEMES) {
    const option = document.createElement('label');
    option.className = 'theme-option';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'theme';
    radio.value = theme.id;
    const swatch = document.createElement('span');
    swatch.className = 'theme-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    for (const color of theme.colors) {
      const chip = document.createElement('span');
      chip.style.background = color;
      swatch.append(chip);
    }
    const name = document.createElement('span');
    name.className = 'theme-name';
    const strong = document.createElement('strong');
    strong.textContent = theme.label;
    const small = document.createElement('small');
    small.textContent = theme.blurb;
    name.append(strong, small);
    option.append(radio, swatch, name);
    picker.append(option);
    radio.addEventListener('change', async () => {
      // Themes other than Classic are part of Plus.
      if (theme.id !== 'classic' && plan && !plan.plus) {
        syncPicker();
        accountDialog.close();
        openUpgrade('themes');
        return;
      }
      applyTheme(theme.id);
      if (user) {
        try {
          await saveTheme(user.uid, theme.id);
          // V5 (A009): a Plus theme chosen (counted for the household)
          if (theme.id !== 'classic') boxFor(user).then((b) => notePlusUse(b.boxUid, 'theme')).catch(() => {});
        } catch { /* still applied in this browser */ }
      }
    });
  }
  const syncPicker = () => {
    picker.querySelectorAll('input').forEach((r) => { r.checked = r.value === currentTheme(); });
  };
  syncPicker();
  accountBtn.addEventListener('click', syncPicker);

  // ----- Email preferences (optional emails only; the server keeps the record and its history) -----
  const prefs = $('[data-email-prefs]');
  const optIn = $('[data-email-optin]');
  const prefsMessage = $('[data-email-message]');
  let prefsBasedOn = null;
  const showPrefs = (state) => {
    if (!state) { prefs.hidden = true; return; }
    prefs.hidden = false;
    optIn.checked = state.marketing?.status === 'opted_in';
    prefsBasedOn = state.marketing?.at ?? null;
  };
  accountBtn.addEventListener('click', async () => {
    if (!user) return;
    showMessage(prefsMessage, '');
    showPrefs(await myConsents());
  });
  optIn.addEventListener('change', async () => {
    optIn.disabled = true;
    try {
      showPrefs(await setEmailPreference(optIn.checked, prefsBasedOn));
      showMessage(prefsMessage, optIn.checked ? 'You’ll get tips, updates and offers. Turn this off anytime.' : 'Done. You won’t get tips, updates or offers.', 'success');
    } catch (error) {
      if (error?.code === 'functions/aborted' && error.details) {
        showPrefs(error.details);
        showMessage(prefsMessage, 'This was changed somewhere else. Here’s the current setting.', 'error');
      } else {
        optIn.checked = !optIn.checked;
        showMessage(prefsMessage, 'That didn’t save. Check your connection and try again.', 'error');
      }
    } finally {
      optIn.disabled = false;
    }
  });

  const installBtn = $('[data-install-account]');
  const refreshInstall = () => { installBtn.hidden = !canInstall(); };
  refreshInstall();
  onInstallChange(refreshInstall);
  installBtn.addEventListener('click', () => {
    accountDialog.close();
    install();
  });

  $('[data-family-open]').addEventListener('click', () => {
    if (!user) return;
    accountDialog.close();
    openFamilyDialog(user);
  });

  // Optional usage statistics: change your mind (only once the site collects them at all).
  const analyticsBtn = $('[data-analytics-settings]');
  analyticsBtn.hidden = !analyticsSettingsAvailable();
  analyticsBtn.addEventListener('click', () => {
    accountDialog.close();
    openAnalyticsSettings();
  });

  $('[data-signout]').addEventListener('click', async () => {
    await signOutUser();
    accountDialog.close();
  });

  // ----- The plan: shown at the top of Account once the paywall is on -----
  const planBox = $('[data-plan-box]');
  function renderPlan() {
    planBox.hidden = !plan || !plan.live || plan.kind === 'unknown';
    if (planBox.hidden) return;
    const date = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    let title = '';
    let text = '';
    let action = null;
    if (plan.kind === 'founding') {
      // Owners and members of a founding family's box alike (A009 customer protection).
      title = 'RebzList Plus · Founding family';
      text = 'You’re one of our founding families. You already have lifetime access to RebzList Plus. There’s no subscription to purchase. Thank you for being part of our story.';
    } else if (!plan.isOwner) {
      title = plan.plus ? 'RebzList Plus' : 'Free plan';
      text = plan.plus ? 'Your family box has Plus, so you get every feature.' : 'Your family box is on the Free plan. The box’s owner can upgrade it to Plus for everyone.';
    } else if (plan.kind === 'paid') {
      title = `RebzList Plus · ${plan.interval === 'month' ? '$3.99 a month' : '$29 a year'}`;
      const end = plan.until ? date(new Date(plan.until.getTime() - 3 * 86400000)) : '';
      text = plan.cancelAtPeriodEnd ? `Cancelled. Plus stays on until ${end}.` : `Renews ${end}.`;
      action = { note: 'Opens Link, Stripe’s secure billing page. Close it when you’re done to come back here.', label: 'Manage subscription', run: () => openBillingPortal().catch((e) => { console.error(e); showMessage(accountMessage, 'The subscription page couldn’t open just now. Try again.', 'error'); }) };
    } else if (plan.kind === 'trial') {
      title = 'RebzList Plus · Free trial';
      text = `${plan.daysLeft} day${plan.daysLeft === 1 ? '' : 's'} left of your free trial. No payment details are required for your free trial. You won’t be charged unless you choose a subscription. Keep Plus for $29 a year or $3.99 a month, plus applicable tax.`;
      action = { label: 'Choose a plan', run: () => { accountDialog.close(); openUpgrade('plan'); } };
    } else {
      title = 'Free plan';
      text = 'Up to 25 recipe cards, the menu and grocery list. Plus adds unlimited cards, adding photos, Snap a card, importing from websites, inviting family to a family box and all six themes. Your recipes and photos stay either way.';
      action = { label: 'Upgrade to Plus', run: () => { accountDialog.close(); openUpgrade('plan'); } };
    }
    const name = Object.assign(document.createElement('p'), { className: 'plan-name', textContent: title });
    const p = Object.assign(document.createElement('p'), { textContent: text });
    planBox.replaceChildren(name, p);
    if (action) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-outline', textContent: action.label });
      b.addEventListener('click', action.run);
      planBox.append(b);
      if (action.note) planBox.append(Object.assign(document.createElement('p'), { className: 'plan-note', textContent: action.note }));
    }
    // Themes other than Classic carry a small "Plus" tag on the Free plan.
    picker.querySelectorAll('.theme-option').forEach((option) => {
      const id = option.querySelector('input').value;
      option.querySelector('.plus-tag')?.remove();
      if (!plan.plus && id !== 'classic') {
        option.querySelector('.theme-name strong').append(Object.assign(document.createElement('span'), { className: 'plus-tag', textContent: 'Plus' }));
      }
    });
  }

  function setTitle(name, remember = true) {
    const clean = (name || '').trim();
    title.textContent = clean ? `The ${clean} Family Cookbook` : 'Your Family Cookbook';
    title.style.visibility = '';
    // Pages with their own tab title (a recipe card) keep it.
    if (!('keepTitle' in root.dataset)) document.title = `${clean ? `${clean} ` : ''}Cookbook · RebzList`;
    if (remember) {
      try { localStorage.setItem(NAME_KEY, clean); } catch { /* storage can be unavailable */ }
    }
  }

  // Show the family name from the last visit right away, so "Your Family Cookbook"
  // doesn't flash while the account loads. First visit: keep the title hidden until it's known.
  let cachedName = null;
  try { cachedName = localStorage.getItem(NAME_KEY); } catch { /* ignore */ }
  if (cachedName !== null) setTitle(cachedName, false);
  else title.style.visibility = 'hidden';

  onUser(async (next) => {
    user = next;
    accountBtn.textContent = user ? 'Account' : 'Sign in';
    // Lets the website show "Open my cookbook" right away for returning visitors.
    try { localStorage.setItem('rebzlist.signedIn', user ? '1' : '0'); } catch { /* ignore */ }
    if (!user) return setTitle('');
    $('[data-account-email]').textContent = `Signed in as ${user.email}`;
    checkConsent(user, page); // Terms acceptance (A008): never blocks on a guess
    try {
      // The family name belongs to the box (shared in a family box); the theme is each person's own.
      const box = await boxFor(user);
      const [{ theme }, { familyName }] = await Promise.all([
        getProfile(user.uid),
        box.boxUid === user.uid ? getProfile(user.uid) : getProfile(box.boxUid),
      ]);
      familyInput.value = familyName;
      $('#my-name').value = await myName();
      setTitle(familyName);
      plan = await planFor(user);
      // A theme picked on another device comes along to this one (Classic without Plus).
      const wanted = plan.plus ? theme : 'classic';
      if (wanted && wanted !== currentTheme()) {
        applyTheme(wanted);
        syncPicker();
      } else if (!plan.plus && currentTheme() !== 'classic') {
        applyTheme('classic');
        syncPicker();
      }
      renderPlan();
    } catch {
      setTitle('');
    }
  });
}

/** Lets a page open the sign-in window, e.g. from a "Sign in" button in its content. */
export function openSignIn() {
  document.querySelector('#site-header [data-account]')?.click();
}

/** Opens the window straight to "Create an account". */
export function openSignUp() {
  openSignIn();
  const switchLink = document.querySelector('#site-header [data-switch]');
  if (switchLink?.textContent === 'Create an account') switchLink.click();
  document.querySelector('#auth-email')?.focus();
}

function showMessage(el, text, kind = '') {
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}
