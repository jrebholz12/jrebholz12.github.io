// The shared header: family name title, page tabs, and the sign-in and account windows.
// Each page has <header id="site-header" data-page="cookbook|box|list"></header> and calls initHeader().

import { onUser, signIn, signUp, resetPassword, signOutUser, friendlyError } from '../auth.js';
import { getProfile, saveFamilyName, saveTheme } from '../data/profile.js';
import { boxFor } from '../data/family.js';
import { openFamilyDialog } from './familyDialog.js';
import { myName, saveMyName } from '../data/me.js';
import { THEMES, applyTheme, currentTheme } from './theme.js';
import { canInstall, install, onInstallChange } from './install.js';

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
    <a class="eyebrow" href="./">REBZLIST</a>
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
    $('[data-signup-only]').hidden = !signup;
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
    const submit = $('[data-auth-submit]');
    submit.disabled = true;
    try {
      if (mode === 'signup') await signUp(email.value, password.value);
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
      applyTheme(theme.id);
      if (user) {
        try { await saveTheme(user.uid, theme.id); } catch { /* still applied in this browser */ }
      }
    });
  }
  const syncPicker = () => {
    picker.querySelectorAll('input').forEach((r) => { r.checked = r.value === currentTheme(); });
  };
  syncPicker();
  accountBtn.addEventListener('click', syncPicker);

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

  $('[data-signout]').addEventListener('click', async () => {
    await signOutUser();
    accountDialog.close();
  });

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
      // A theme picked on another device comes along to this one.
      if (theme && theme !== currentTheme()) {
        applyTheme(theme);
        syncPicker();
      }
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
