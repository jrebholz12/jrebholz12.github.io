// Recipe card page: read a recipe, add it to the menu, print it.

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser } from '../auth.js';
import { getProfile } from '../data/profile.js';
import { sendRecipe, looksLikeEmail, normalEmail } from '../data/sharing.js';
import { getRecipe, safeUrl } from '../data/recipes.js';
import { getMenu, saveMenu } from '../data/menu.js';
import { samplePhotoFor } from '../data/samples.js';
import { parseAmount } from '../lib/quantity.js';
import { unitLabel } from '../lib/units.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const id = new URLSearchParams(location.search).get('id');

let uid = null;
let user = null;
let recipe = null;
let menu = [];

$('[data-sign-in]').addEventListener('click', openSignIn);

onUser(async (signedIn) => {
  user = signedIn;
  uid = user?.uid ?? null;
  $('[data-loading]').hidden = true;
  if (!user) return showMessage('Recipe card', 'Sign in to see this recipe.', true);
  if (!id) return showMessage('No recipe picked', 'Go back to the cookbook and choose a recipe.');
  try {
    [recipe, menu] = await Promise.all([getRecipe(uid, id), getMenu(uid)]);
  } catch (error) {
    console.error(error);
    return showMessage('Couldn’t open this recipe', 'Check your connection and reload the page.');
  }
  if (!recipe) return showMessage('Recipe not found', 'It may have been deleted. Go back to the cookbook to pick another.');
  render();
});

function showMessage(title, text, signIn = false) {
  $('[data-recipe]').hidden = true;
  $('[data-message]').hidden = false;
  $('[data-message-title]').textContent = title;
  $('[data-message-text]').textContent = text;
  $('[data-sign-in]').hidden = !signIn;
}

// ---------- Drawing ----------

function render() {
  $('[data-message]').hidden = true;
  $('[data-recipe]').hidden = false;
  document.title = `${recipe.title} · RebzList`;

  // Photo
  const photo = $('[data-photo]');
  const url = safeUrl(samplePhotoFor(recipe));
  const fallback = () => {
    const div = document.createElement('div');
    div.className = 'photo-fallback';
    div.textContent = recipe.title;
    return div;
  };
  if (url) {
    const img = new Image();
    img.alt = `Photo of ${recipe.title}`;
    img.onerror = () => photo.replaceChildren(fallback());
    img.src = url;
    photo.replaceChildren(img);
  } else {
    photo.replaceChildren(fallback());
  }

  $('[data-recipe-title]').textContent = recipe.title;

  // Meta line: cuisine · serves 4 · from source (linked when there's an original)
  const meta = $('[data-meta]');
  meta.replaceChildren();
  const bits = [];
  if (recipe.cuisine) bits.push(document.createTextNode(recipe.cuisine));
  if (recipe.servings) bits.push(document.createTextNode(`serves ${recipe.servings}`));
  if (recipe.source || recipe.sourceUrl) {
    const from = document.createElement('span');
    from.append('from ');
    const link = safeUrl(recipe.sourceUrl);
    if (link) {
      const a = document.createElement('a');
      a.href = link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = recipe.source || 'the original';
      from.append(a);
    } else {
      from.append(recipe.source);
    }
    bits.push(from);
  }
  bits.forEach((b, i) => meta.append(...(i ? [' · ', b] : [b])));

  $('[data-edit]').href = `box.html?id=${encodeURIComponent(recipe.id)}`;

  // Notes
  $('[data-notes-wrap]').hidden = !recipe.notes;
  $('[data-notes]').textContent = recipe.notes || '';

  renderAmounts();
  renderMenuControl();
}

function renderAmounts() {
  $('[data-ingredients]').replaceChildren(...(recipe.ingredients || []).map((ing) => {
    const li = document.createElement('li');
    const amt = document.createElement('span');
    amt.className = 'amt';
    // Shown as typed: "1 1/2 cups", "2 cans".
    amt.textContent = [ing.amountText, unitLabel(ing.unit, ing.amount ?? parseAmount(ing.amountText).amount)].filter(Boolean).join(' ');
    const name = document.createElement('span');
    name.textContent = ing.name;
    li.append(amt, name);
    return li;
  }));
}

$('[data-print]').addEventListener('click', () => window.print());

// Before printing (the Print button or Ctrl+P): switch to the compact print layout and,
// if the card is taller than one letter page, shrink it to fit.
const PAGE_HEIGHT = 10 * 96; // 11in page minus 0.5in margins top and bottom, in CSS pixels
window.addEventListener('beforeprint', () => {
  const sheet = $('[data-recipe]');
  document.documentElement.classList.add('print-layout');
  sheet.style.zoom = '';
  const height = sheet.getBoundingClientRect().height;
  if (height > PAGE_HEIGHT) sheet.style.zoom = String(Math.max(0.7, (PAGE_HEIGHT - 8) / height));
});
window.addEventListener('afterprint', () => {
  document.documentElement.classList.remove('print-layout');
  $('[data-recipe]').style.zoom = '';
});

// ---------- Menu ----------

function renderMenuControl() {
  const box = $('[data-menu-control]');
  const entry = menu.find((m) => m.recipeId === recipe.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-btn';
  button.setAttribute('aria-pressed', String(!!entry));
  button.textContent = entry ? (entry.times > 1 ? `On the menu ×${entry.times}` : 'On the menu') : 'Add to menu';
  button.setAttribute('aria-label', entry ? `Remove ${recipe.title} from the menu` : `Add ${recipe.title} to the menu`);
  button.addEventListener('click', () => setTimes(entry ? 0 : 1));
  box.replaceChildren(button);

}

async function setTimes(times) {
  const before = menu.map((m) => ({ ...m }));
  const entry = menu.find((m) => m.recipeId === recipe.id);
  if (times <= 0) menu = menu.filter((m) => m.recipeId !== recipe.id);
  else if (entry) entry.times = times;
  else menu.push({ recipeId: recipe.id, times });
  renderMenuControl();
  try {
    await saveMenu(uid, menu);
  } catch (error) {
    console.error(error);
    menu = before;
    renderMenuControl();
    return;
  }
  // Added? Go straight back to the cookbook to keep picking.
  if (times > 0) backToCookbook();
}

function backToCookbook() {
  // Coming from the cookbook, going "back" keeps your place, search and filters there.
  const from = document.referrer ? new URL(document.referrer) : null;
  const fromCookbook = from && from.origin === location.origin && /\/app\/(index\.html)?$/.test(from.pathname);
  if (fromCookbook && history.length > 1) history.back();
  else location.href = './';
}

// ---------- Send to someone ----------

const RECENT_KEY = 'rebzlist.sendRecent';
const FROM_KEY = 'rebzlist.sendFrom';
const sendDialog = $('[data-send]');
const sendForm = $('[data-send-form]');
const remember = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

$('[data-send-open]').addEventListener('click', async () => {
  if (!recipe || !user) return;
  $('[data-send-what]').textContent = recipe.title;
  $('#send-recent').replaceChildren(...remember(RECENT_KEY, []).map((e) => new Option(e)));
  $('#send-note').value = '';
  sendMessage('');
  showSendForm(true);
  let from = remember(FROM_KEY, '');
  if (!from) {
    const { familyName } = await getProfile(uid).catch(() => ({}));
    from = familyName ? `The ${familyName} family` : '';
  }
  $('#send-from').value = from;
  sendDialog.showModal();
  $('#send-to').focus();
});

sendDialog.querySelectorAll('[data-send-close]').forEach((b) => b.addEventListener('click', () => sendDialog.close()));
$('[data-send-again]').addEventListener('click', () => {
  $('#send-to').value = '';
  showSendForm(true);
  $('#send-to').focus();
});

sendForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const to = normalEmail($('#send-to').value);
  const fromName = $('#send-from').value.trim();
  if (!looksLikeEmail(to)) return sendMessage('Enter their email address, like sue@example.com.', 'error', '#send-to');
  if (to === normalEmail(user.email)) return sendMessage('That’s your own email. Enter the address of the person you’re sending to.', 'error', '#send-to');
  if (!fromName) return sendMessage('Add who it’s from, so they know.', 'error', '#send-from');
  const button = $('[data-send-submit]');
  button.disabled = true;
  sendMessage('Sending…');
  try {
    await sendRecipe(user, recipe, { toEmail: to, fromName, note: $('#send-note').value });
    store(FROM_KEY, fromName);
    store(RECENT_KEY, [to, ...remember(RECENT_KEY, []).filter((e) => e !== to)].slice(0, 8));
    $('[data-send-done-text]').textContent = `Sent “${recipe.title}” to ${to}.`;
    showSendForm(false);
  } catch (error) {
    console.error(error);
    sendMessage('It couldn’t be sent just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});

function showSendForm(show) {
  sendForm.hidden = !show;
  $('[data-send-done]').hidden = show;
  if (show) sendMessage('');
}

function sendMessage(text, kind = '', focus = '') {
  const el = $('[data-send-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
  if (focus) $(focus).focus();
}
