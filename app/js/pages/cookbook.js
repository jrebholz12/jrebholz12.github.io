// Cookbook page: browse recipe cards by photo, search and filter, and build the current menu.

import { initHeader, openSignIn, openSignUp } from '../ui/header.js';
import { onUser, refreshVerified, sendVerification } from '../auth.js';
import { listIncoming, acceptIncoming, declineIncoming } from '../data/sharing.js';
import { planFor, refreshPlan, canAddRecipe, FREE_RECIPE_LIMIT } from '../data/plan.js';
import { openUpgrade } from '../ui/upgrade.js';
import { boxFor, myInvites, joinFamily, compareRecipes, bringRecipes, finishJoin, declineInvite, FamilyError } from '../data/family.js';
import { unitLabel } from '../lib/units.js';
import { listRecipes, safeUrl, copyLegacyRecipesOnce, addSampleRecipes } from '../data/recipes.js';
import { getMenu, saveMenu, watchMenu } from '../data/menu.js';
import { canInstall, install, onInstallChange } from '../ui/install.js';
import { samplePhotoFor } from '../data/samples.js';
import { openQuickLook, quickLookRecipe, refreshQuickLook } from '../ui/quickLook.js';
import { getMade } from '../data/made.js';
import { getRatings, ratingFor, starLabel } from '../data/ratings.js';
import { notePurchase, noteSamplePrompt, hasMadeList, noteGuide } from '../data/milestones.js';
import { myConsents, setEmailPreference } from '../data/consents.js';
import { markVisitMessage } from '../ui/spotlight.js';
import { getNotices, dismissNotice } from '../data/profile.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const SORT_KEY = 'rebzlist.cookbookSort';
const VIEW_KEY = 'rebzlist.cookbookView';

let uid = null;
let recipes = [];
let made = {};          // recipe id → { n, last }: how often it's been on a grocery list
let ratings = {};       // recipe id → { uid: 1-5 }: everyone's stars
let menu = [];            // [{ recipeId, times }]
let shuffleOrder = new Map(); // recipe id → random rank, fixed until the next shuffle
let cuisine = '';         // '' means all
let openedFromLink = false;

// ---------- Start ----------

document.querySelectorAll('[data-sign-in]').forEach((b) => b.addEventListener('click', openSignIn));
document.querySelectorAll('[data-sign-up]').forEach((b) => b.addEventListener('click', openSignUp));

try {
  const saved = localStorage.getItem(SORT_KEY);
  if (saved) $('#sort').value = saved;
} catch { /* storage can be unavailable; shuffle is fine */ }

onUser(async (user) => {
  uid = user?.uid ?? null;
  $('[data-loading]').hidden = true;
  $('[data-signed-out]').hidden = !!user;
  $('[data-getting-started]').hidden = true;
  // Arriving from the website's "Sign in" or "Get started": open that window straight away.
  if (!user && !openedFromLink) {
    openedFromLink = true;
    const params = new URLSearchParams(location.search);
    if (params.has('signup')) openSignUp();
    else if (params.has('signin')) openSignIn();
  }
  document.body.classList.toggle('signed-out', !user);
  document.querySelectorAll('[data-signed-in]').forEach((el) => { el.hidden = !user; });
  if (!user) {
    // Nothing about the last account stays on screen after signing out.
    inbox = [];
    renderInbox();
    $('[data-verify]').hidden = true;
    $('[data-family-invites]').hidden = true;
    return;
  }
  uid = (await boxFor(user)).boxUid; // in a family box, the shared box

  try {
    await copyLegacyRecipesOnce(user.uid);
  } catch (error) {
    console.error('Copying old recipes failed', error);
  }
  try { sessionStorage.removeItem('rebzlist.menuChanged'); } catch { /* ignore */ }
  await loadCookbook();
  takeMenuHandoff();
  loadInbox(user);
  showPlanBanner(user);
  showLifecycleCards(user);
});

async function loadCookbook() {
  try {
    [recipes, menu, made, ratings] = await Promise.all([listRecipes(uid), getMenu(uid), getMade(uid).catch(() => ({})), getRatings(uid).catch(() => ({}))]);
  } catch (error) {
    console.error(error);
    $('[data-grid-note]').textContent = 'Your recipes couldn’t be loaded. Check your connection and reload.';
    $('[data-menu-loading]').hidden = true;
    return;
  }
  // Drop menu entries for recipes that have since been deleted.
  const ids = new Set(recipes.map((r) => r.id));
  menu = menu.filter((m) => ids.has(m.recipeId));
  // A brand-new account: show the getting-started card instead of an empty cookbook.
  const empty = recipes.length === 0;
  $('[data-getting-started]').hidden = !empty;
  document.querySelectorAll('[data-signed-in]').forEach((el) => { el.hidden = empty; });
  reshuffle();
  renderCuisines();
  renderMenu();
  renderGrid();
  watchMenuChanges();
}

// ---------- The menu stays current: changes made on a recipe card, another phone or by family ----------

let stopMenuWatch = null;
function watchMenuChanges() {
  stopMenuWatch?.();
  stopMenuWatch = watchMenu(uid, (latest, pending) => {
    // This phone's own change still on its way: the screen already shows it.
    if (pending && savesInFlight) return;
    applyMenu(latest);
  });
}

let savesInFlight = 0;
let lastSave = Promise.resolve();
async function saveMenuNow(items) {
  savesInFlight += 1;
  handOffMenu(items);
  const save = saveMenu(uid, items);
  lastSave = save.catch(() => {});
  try {
    await save;
  } finally {
    savesInFlight -= 1;
  }
}

// The grocery list page reads the menu when it opens. Right after a change here the save may
// still be on its way, so the menu is also handed over directly for the next few minutes.
const MENU_HANDOFF = 'rebzlist.menuHandoff';
function handOffMenu(items) {
  try {
    sessionStorage.setItem(MENU_HANDOFF, JSON.stringify({ uid, at: Date.now(), items: items.map((m) => ({ recipeId: m.recipeId, times: m.times })) }));
  } catch { /* ignore */ }
}

// Going to the grocery list waits (briefly) for a menu save that's still on its way.
document.addEventListener('click', async (event) => {
  const a = event.target.closest('a[href]');
  if (!a || !savesInFlight || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!new URL(a.href, location.href).pathname.endsWith('/list.html')) return;
  event.preventDefault();
  await Promise.race([lastSave, new Promise((resolve) => setTimeout(resolve, 4000))]);
  location.href = a.href;
});

function applyMenu(latest) {
  const ids = new Set(recipes.map((r) => r.id));
  const next = latest.filter((m) => ids.has(m.recipeId));
  const same = (a, b) => a.length === b.length && a.every((m, i) => m.recipeId === b[i].recipeId && m.times === b[i].times);
  if (same(next, menu)) return;
  const changed = new Set([...menu, ...next].map((m) => m.recipeId));
  menu = next;
  renderMenu();
  changed.forEach((id) => refreshMenuViews(id));
}

// Coming back to the Cookbook (for example after "Add to menu" on a recipe card), the browser may show
// the page as it was left; read the menu again so it's up to date.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted || !uid) return;
  // The menu or a rating was changed on a recipe card: this frozen copy may not know, so load the page fresh.
  let changed = false;
  try {
    changed = !!(sessionStorage.getItem('rebzlist.menuChanged') || sessionStorage.getItem('rebzlist.ratingChanged'));
    sessionStorage.removeItem('rebzlist.menuChanged');
    sessionStorage.removeItem('rebzlist.ratingChanged');
  } catch { /* ignore */ }
  if (changed) return location.reload();
  watchMenuChanges();
  takeMenuHandoff();
});

// "Add to menu" on a recipe card leaves a note for the Cookbook, which adds it here, instantly.
function takeMenuHandoff() {
  let note = null;
  try {
    note = JSON.parse(sessionStorage.getItem('rebzlist.menuAdd') || 'null');
    sessionStorage.removeItem('rebzlist.menuAdd');
  } catch { /* storage unavailable */ }
  if (!note || note.uid !== uid || Date.now() - note.at > 10 * 60 * 1000) return;
  if (!recipes.some((r) => r.id === note.recipeId)) return;
  if (menu.some((m) => m.recipeId === note.recipeId)) return; // already there
  setTimes(note.recipeId, 1);
}

// New accounts can load three example cards to try things out.
$('[data-load-samples]').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'Adding samples…';
  try {
    await addSampleRecipes(uid);
    samplesJustAdded = true; // let them explore first; "Now make it your own" waits for a later visit
    await loadCookbook();
    startGuide();
  } catch (error) {
    console.error(error);
    button.disabled = false;
    button.textContent = 'Try 3 sample recipes';
    document.querySelector('.starter-note').textContent = 'Couldn’t add the samples just now. Check your connection and try again.';
  }
});

// ---------- Cards or compact list (remembered in this browser) ----------

function setView(view) {
  $('[data-grid]').classList.toggle('list-view', view === 'list');
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* ignore */ }
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
try { setView(localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cards'); } catch { setView('cards'); }

// ---------- Finding and sorting ----------

$('#find').addEventListener('input', renderGrid);
$('#sort').addEventListener('change', () => {
  try { localStorage.setItem(SORT_KEY, $('#sort').value); } catch { /* ignore */ }
  if ($('#sort').value === 'shuffle') reshuffle();
  renderGrid();
});

function reshuffle() {
  shuffleOrder = new Map(recipes.map((r) => [r.id, Math.random()]));
}

/** The cuisine drop-down, built from the account's own recipes, with how many of each. */
function renderCuisines() {
  const select = $('#cuisine');
  const counts = new Map();
  for (const r of recipes) {
    if (!r.cuisine) continue;
    const key = r.cuisine.toLowerCase();
    const entry = counts.get(key) ?? { name: r.cuisine, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  const names = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name));
  $('[data-cuisine-wrap]').hidden = names.length < 2;
  if (!names.some((n) => n.name.toLowerCase() === cuisine.toLowerCase())) cuisine = '';
  select.replaceChildren(
    new Option('All cuisines', ''),
    ...names.map((n) => new Option(`${n.name} (${n.count})`, n.name)),
  );
  select.value = cuisine;
}

$('#cuisine').addEventListener('change', () => {
  cuisine = $('#cuisine').value;
  renderGrid();
});

/** Every word typed must appear in the title, cuisine, source or an ingredient. */
function matches(recipe, words) {
  if (cuisine && recipe.cuisine.toLowerCase() !== cuisine.toLowerCase()) return false;
  if (!words.length) return true;
  const haystack = [recipe.title, recipe.cuisine, recipe.source, ...(recipe.ingredients || []).map((i) => i.name)]
    .join(' ')
    .toLowerCase();
  return words.every((w) => haystack.includes(w));
}

function sorted(list) {
  const time = (r) => r.createdAt?.toMillis?.() ?? 0;
  const count = (r) => made[r.id]?.n || 0;
  const lastMade = (r) => made[r.id]?.last?.getTime?.() ?? 0;
  const stars = (r) => ratingFor(ratings, r.id).avg;
  const az = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  const by = {
    shuffle: (a, b) => (shuffleOrder.get(a.id) ?? 0) - (shuffleOrder.get(b.id) ?? 0),
    az: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
    newest: (a, b) => time(b) - time(a),
    oldest: (a, b) => time(a) - time(b),
    // Cuisine A to Z (recipes with no cuisine last), then title A to Z within each.
    // Most made first; ties by most recent, then A to Z.
    most: (a, b) => (count(b) - count(a)) || (lastMade(b) - lastMade(a)) || az(a, b),
    // Longest since it was made first (never-made cards first of all), then A to Z.
    stale: (a, b) => (lastMade(a) - lastMade(b)) || az(a, b),
    // Highest family average first (unrated cards last), then the most ratings, then A to Z.
    rated: (a, b) => (stars(b) - stars(a)) || (ratingFor(ratings, b.id).count - ratingFor(ratings, a.id).count) || az(a, b),
    cuisine: (a, b) =>
      (!a.cuisine - !b.cuisine) ||
      a.cuisine.localeCompare(b.cuisine, undefined, { sensitivity: 'base' }) ||
      a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
  }[$('#sort').value] ?? (() => 0);
  return [...list].sort(by);
}

// ---------- The recipe grid ----------

function renderGrid() {
  const words = $('#find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = sorted(recipes.filter((r) => matches(r, words)));
  const note = $('[data-grid-note]');

  if (!recipes.length) {
    note.replaceChildren('Your cookbook is empty. ', link('Add your first recipe card', 'box.html?new'), '.');
  } else if (!shown.length) {
    note.textContent = 'No recipes match that. Try fewer words or another cuisine.';
  } else {
    note.textContent = shown.length === recipes.length ? '' : `Showing ${shown.length} of ${recipes.length} recipes.`;
  }

  // Sorted by cuisine: a heading starts each cuisine's group.
  const nodes = [];
  let group = null;
  for (const recipe of shown) {
    if ($('#sort').value === 'cuisine' && recipe.cuisine.toLowerCase() !== group) {
      group = recipe.cuisine.toLowerCase();
      const h = document.createElement('h2');
      h.className = 'cuisine-heading';
      h.textContent = recipe.cuisine || 'No cuisine';
      nodes.push(h);
    }
    nodes.push(cardElement(recipe));
  }
  $('[data-grid]').replaceChildren(...nodes);
}

function cardElement(recipe) {
  const card = document.createElement('article');
  card.className = 'recipe-card';
  card.dataset.id = recipe.id;
  const href = `recipe.html?id=${encodeURIComponent(recipe.id)}`;

  const photo = document.createElement('a');
  photo.className = 'recipe-photo';
  photo.href = href;
  photo.tabIndex = -1; // the title link below is the one keyboard users get
  photo.setAttribute('aria-hidden', 'true');
  const url = safeUrl(samplePhotoFor(recipe));
  if (url) {
    const img = new Image();
    img.referrerPolicy = 'no-referrer'; // some recipe sites block their pictures on other sites
    img.alt = '';
    img.loading = 'lazy';
    // Shown only once the whole picture has arrived: on iPhone a half-loaded photo could stay
    // stuck as a grey strip until the page was revisited.
    img.className = 'is-loading';
    img.onload = () => img.classList.remove('is-loading');
    img.onerror = () => img.replaceWith(fallback(recipe.title));
    img.src = url;
    if (img.complete && img.naturalWidth) img.classList.remove('is-loading');
    photo.append(img);
  } else {
    photo.append(fallback(recipe.title));
  }

  const lines = document.createElement('div');
  lines.className = 'recipe-lines';

  const title = link(recipe.title, href);
  title.className = 'recipe-title';

  const meta = document.createElement('p');
  meta.className = 'recipe-meta';
  meta.textContent = [
    starLabel(ratingFor(ratings, recipe.id)),
    recipe.sample ? 'Sample' : '',
    recipe.cuisine,
    recipe.servings ? `serves ${recipe.servings}` : '',
    recipe.source ? `from ${recipe.source}` : '',
  ].filter(Boolean).join(' · ');

  const actions = document.createElement('div');
  actions.className = 'recipe-actions';
  renderCardAction(actions, recipe);

  lines.append(title, meta, actions);
  card.append(photo, lines);
  return card;
}

// ---------- Quick look: tap a card for the basics, without leaving your spot ----------

function quickLook(recipe) {
  openQuickLook(recipe, { extra: (box, r) => renderActions(box, r), stars: starLabel(ratingFor(ratings, recipe.id)) });
}

// A plain tap on a card's photo or title opens the quick look. Ctrl/Cmd-click, a middle click or
// "open in new tab" still go straight to the full card.
$('[data-grid]').addEventListener('click', (event) => {
  const link = event.target.closest('.recipe-photo, .recipe-title');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const recipe = recipes.find((r) => r.id === link.closest('.recipe-card')?.dataset.id);
  if (!recipe) return;
  event.preventDefault();
  quickLook(recipe);
});

function fallback(title) {
  const div = document.createElement('div');
  div.className = 'photo-fallback';
  div.textContent = title;
  div.dataset.initial = (title || '').trim().charAt(0).toUpperCase(); // shown instead of the title in the list view
  return div;
}

/**
 * The control on a card: "+ Menu" adds the recipe once. Once it's on the menu it becomes a small
 * − ×1 + : + makes it twice, − at ×1 takes it off the menu.
 */
function renderCardAction(box, recipe) {
  const entry = menu.find((m) => m.recipeId === recipe.id);
  if (!entry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu-btn small';
    button.setAttribute('aria-pressed', 'false');
    button.textContent = '+ Menu';
    button.setAttribute('aria-label', `Add ${recipe.title} to the menu`);
    button.addEventListener('click', () => setTimes(recipe.id, 1));
    box.replaceChildren(button);
    return;
  }
  const stepper = document.createElement('div');
  stepper.className = 'stepper card-stepper';
  stepper.setAttribute('role', 'group');
  stepper.setAttribute('aria-label', `${recipe.title} is on the menu`);
  const count = document.createElement('output');
  count.textContent = `×${entry.times}`;
  stepper.append(
    stepButton('−', entry.times > 1 ? `One fewer ${recipe.title}` : `Take ${recipe.title} off the menu`, () => setTimes(recipe.id, entry.times - 1)),
    count,
    stepButton('+', `One more ${recipe.title}`, () => setTimes(recipe.id, entry.times + 1)),
  );
  box.replaceChildren(stepper);
}

/** The full menu controls (in the quick look): Add to menu / On the menu, with −/+. */
function renderActions(box, recipe) {
  const entry = menu.find((m) => m.recipeId === recipe.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-btn';
  button.setAttribute('aria-pressed', String(!!entry));
  button.textContent = entry ? 'On the menu' : 'Add to menu';
  button.setAttribute('aria-label', entry ? `Remove ${recipe.title} from the menu` : `Add ${recipe.title} to the menu`);
  button.addEventListener('click', () => setTimes(recipe.id, entry ? 0 : 1));
  box.replaceChildren(button);

  if (!entry) return;
  const stepper = document.createElement('div');
  stepper.className = 'stepper';
  stepper.setAttribute('role', 'group');
  stepper.setAttribute('aria-label', `How many times ${recipe.title} is on the menu`);
  const minus = stepButton('−', `One fewer ${recipe.title}`, () => setTimes(recipe.id, entry.times - 1));
  const count = document.createElement('output');
  count.textContent = `×${entry.times}`;
  const plus = stepButton('+', `One more ${recipe.title}`, () => setTimes(recipe.id, entry.times + 1));
  stepper.append(minus, count, plus);
  box.append(stepper);
}

function stepButton(text, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

// ---------- The current menu ----------

async function setTimes(recipeId, times) {
  const before = menu.map((m) => ({ ...m }));
  const entry = menu.find((m) => m.recipeId === recipeId);
  if (times <= 0) menu = menu.filter((m) => m.recipeId !== recipeId);
  else if (entry) entry.times = Math.min(times, 20);
  else menu.push({ recipeId, times });
  refreshMenuViews(recipeId);
  try {
    await saveMenuNow(menu);
  } catch (error) {
    console.error(error);
    menu = before; // put it back the way it was
    refreshMenuViews(recipeId);
    $('[data-grid-note]').textContent = 'Couldn’t update the menu just now. Check your connection and try again.';
  }
}

function refreshMenuViews(recipeId) {
  renderMenu();
  if (quickLookRecipe()?.id === recipeId) refreshQuickLook();
  // Update just the changed card, so the grid doesn't jump around.
  const recipe = recipes.find((r) => r.id === recipeId);
  const actions = document.querySelector(`.recipe-card[data-id="${CSS.escape(recipeId)}"] .recipe-actions`);
  if (recipe && actions) renderCardAction(actions, recipe);
}

function renderMenu() {
  const items = menu
    .map((m) => ({ ...m, recipe: recipes.find((r) => r.id === m.recipeId) }))
    .filter((m) => m.recipe);
  for (const list of [$('[data-menu-list]'), $('[data-float-list]')]) {
    list.replaceChildren(...items.map(menuLine));
    list.hidden = !items.length;
  }
  // Repeats show as ×2 on their line, so the count is simply how many recipes.
  const count = items.length ? `${items.length} recipe${items.length === 1 ? '' : 's'}` : '';
  $('[data-menu-meta]').textContent = count;
  $('[data-float-count]').textContent = count;
  $('[data-float-badge]').textContent = items.length || '';
  $('[data-menu-loading]').hidden = true; // the menu has loaded
  $('[data-menu-empty]').hidden = !!items.length;
  $('[data-menu-hint]').hidden = !!items.length || !recipes.length; // phones: the hint above the recipes
  $('.menu-card').classList.toggle('is-empty', !items.length);
  $('[data-make-list]').hidden = !items.length;
  document.querySelectorAll('[data-clear-menu]').forEach((b) => { b.hidden = !items.length; });
  hasMenu = items.length > 0;
  updateFloat();
  renderGuide();
}

// ---------- Guided first list (M001): after "Try 3 sample recipes", two on the menu, then the list ----------
// Lives in sessionStorage, so it carries over to the grocery list page and never outlasts this visit.
const GUIDE_KEY = 'rebzlist.guide';
const guideOn = () => { try { return sessionStorage.getItem(GUIDE_KEY) === 'on'; } catch { return false; } };
function setGuide(on) {
  try { on ? sessionStorage.setItem(GUIDE_KEY, 'on') : sessionStorage.removeItem(GUIDE_KEY); } catch { /* private mode */ }
}

function startGuide() {
  setGuide(true);
  noteGuide(uid, 'start').catch(() => {});
  renderGuide();
  $('[data-guide]').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderGuide() {
  const box = $('[data-guide]');
  const on = guideOn() && !!uid;
  box.hidden = !on;
  if (on) markVisitMessage();
  document.body.classList.toggle('guide-menu', false);
  document.body.classList.toggle('guide-list', false);
  if (!on) return;
  const count = menu.length;
  if (count < 2) {
    $('[data-guide-step]').textContent = 'Step 1 of 3';
    $('[data-guide-text]').innerHTML = count === 1
      ? 'Nice. Tap <strong>+ Menu</strong> on one more recipe.'
      : 'Tap <strong>+ Menu</strong> on two recipes you’d make this week.';
    document.body.classList.add('guide-menu');
  } else {
    $('[data-guide-step]').textContent = 'Step 2 of 3';
    $('[data-guide-text]').innerHTML = 'Now tap <strong>Make my grocery list</strong>. Shared ingredients get added up for you.';
    document.body.classList.add('guide-list');
  }
}

$('[data-guide-skip]').addEventListener('click', () => {
  setGuide(false);
  noteGuide(uid, 'skip').catch(() => {});
  renderGuide();
});

function menuLine({ recipe, times }) {
  const li = document.createElement('li');
  // The name opens the quick look (Ctrl/Cmd-click opens the full card).
  const name = document.createElement('a');
  name.className = 'menu-name';
  name.href = `recipe.html?id=${encodeURIComponent(recipe.id)}`;
  name.textContent = recipe.title;
  name.setAttribute('aria-label', `Quick look at ${recipe.title}`);
  name.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    quickLook(recipe);
  });

  // −/+ right on the menu line; − at ×1 takes it off the menu.
  const controls = document.createElement('span');
  controls.className = 'menu-controls';
  const stepper = document.createElement('span');
  stepper.className = 'stepper small';
  stepper.setAttribute('role', 'group');
  stepper.setAttribute('aria-label', `How many times ${recipe.title} is on the menu`);
  const count = document.createElement('output');
  count.textContent = `×${times}`;
  stepper.append(
    stepButton('−', times > 1 ? `One fewer ${recipe.title}` : `Remove ${recipe.title} from the menu`, () => setTimes(recipe.id, times - 1)),
    count,
    stepButton('+', `One more ${recipe.title}`, () => setTimes(recipe.id, times + 1)),
  );
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'menu-remove';
  remove.textContent = '×';
  remove.title = 'Remove';
  remove.setAttribute('aria-label', `Remove ${recipe.title} from the menu`);
  remove.addEventListener('click', () => setTimes(recipe.id, 0));
  controls.append(stepper, remove);

  li.append(name, controls);
  swipeToRemove(li, recipe.id);
  return li;
}

// ---------- Clearing the whole menu ----------

async function clearMenu() {
  if (!menu.length || !confirm('Clear the whole menu? Your recipes stay in the cookbook.')) return;
  const before = menu;
  menu = [];
  renderMenu();
  before.forEach((m) => refreshMenuViews(m.recipeId));
  try {
    await saveMenuNow(menu);
  } catch (error) {
    console.error(error);
    menu = before;
    renderMenu();
    before.forEach((m) => refreshMenuViews(m.recipeId));
    $('[data-grid-note]').textContent = 'Couldn’t clear the menu just now. Check your connection and try again.';
  }
}
document.querySelectorAll('[data-clear-menu]').forEach((b) => b.addEventListener('click', clearMenu));

// ---------- The menu bar: always at the bottom on phones and tablets ----------
// (Wide screens show the menu as a panel beside the recipes instead.)

let hasMenu = false;
const wide = matchMedia('(min-width: 1000px)');
wide.addEventListener('change', () => updateFloat());

function updateFloat() {
  const show = !!uid && hasMenu && !wide.matches;
  $('[data-menu-float]').hidden = !show;
  if (!show) setPanel(false);
}

// The opened menu slides up from the bar and back down (see .float-panel in cookbook.css).
const panelEl = $('[data-float-panel]');
let closeTimer = 0;
const panelOpen = () => panelEl.classList.contains('open');

function setPanel(open) {
  clearTimeout(closeTimer);
  $('[data-float-toggle]').setAttribute('aria-expanded', String(open));
  $('[data-menu-float]').classList.toggle('is-open', open); // bar and menu join into one sheet; the arrow flips
  panelEl.style.transition = '';
  panelEl.style.transform = ''; // a finger-drag hands over to the slide from where it is
  if (open) {
    if (panelEl.hidden) {
      panelEl.hidden = false;
      panelEl.getBoundingClientRect(); // start from the closed position, so it slides
    }
    panelEl.classList.add('open');
  } else if (!panelEl.hidden) {
    panelEl.classList.remove('open');
    closeTimer = setTimeout(() => { panelEl.hidden = true; }, 280);
  }
}

$('[data-float-toggle]').addEventListener('click', () => setPanel(!panelOpen()));

// Dragging on the opened menu: down (from the top of the list) closes it, following the finger;
// sideways belongs to a recipe line (swipe to remove); up and down otherwise scroll a long list.
// The page behind never moves while a finger is on the menu.
{
  let drag = null;
  panelEl.addEventListener('touchstart', (event) => {
    const t = event.touches[0];
    drag = { x: t.clientX, y: t.clientY, pull: 0, mode: null, atTop: panelEl.scrollTop <= 0 };
  }, { passive: true });
  panelEl.addEventListener('touchmove', (event) => {
    if (!drag) return;
    const t = event.touches[0];
    const dx = t.clientX - drag.x;
    const dy = t.clientY - drag.y;
    if (!drag.mode && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      drag.mode = Math.abs(dx) > Math.abs(dy) ? 'side' : dy > 0 && drag.atTop ? 'down' : 'scroll';
    }
    if (drag.mode === 'side') { event.preventDefault(); return; }
    if (drag.mode === 'down') {
      event.preventDefault();
      drag.pull = Math.max(0, dy);
      panelEl.style.transition = 'none';
      panelEl.style.transform = `translateY(${drag.pull}px)`;
      return;
    }
    // A short menu has nothing to scroll: don't let the page scroll instead.
    if (panelEl.scrollHeight <= panelEl.clientHeight + 1) event.preventDefault();
  }, { passive: false });
  const end = () => {
    if (!drag) return;
    const { mode, pull } = drag;
    drag = null;
    if (mode !== 'down') return;
    if (pull > 70) setPanel(false); // slides the rest of the way down
    else { panelEl.style.transition = ''; panelEl.style.transform = ''; } // springs back
  };
  panelEl.addEventListener('touchend', end);
  panelEl.addEventListener('touchcancel', end);
}

// Swipe up on the handle at the top of the menu bar to open the menu (a tap on it works too).
// Only the handle listens, so the iPhone's swipe up from the bottom edge to leave the app
// doesn't open the menu by accident.
{
  const grab = $('[data-bar-grab]');
  let start = null;
  grab.addEventListener('touchstart', (event) => {
    start = { x: event.touches[0].clientX, y: event.touches[0].clientY, done: false };
  }, { passive: true });
  grab.addEventListener('touchmove', (event) => {
    if (!start) return;
    event.preventDefault(); // the page stays put
    const dy = event.touches[0].clientY - start.y;
    if (!start.done && dy < -20) {
      start.done = true;
      if (!panelOpen()) setPanel(true);
    } else if (!start.done && dy > 20 && panelOpen()) {
      start.done = true;
      setPanel(false);
    }
  }, { passive: false });
  grab.addEventListener('touchend', (event) => {
    if (start && !start.done) { event.preventDefault(); setPanel(!panelOpen()); } // a tap
    start = null;
  });
  grab.addEventListener('click', () => setPanel(!panelOpen())); // mouse
}

/** Swipe a recipe left in the menu to take it off (a short pull springs back). */
function swipeToRemove(li, recipeId) {
  let startX = null;
  let startY = 0;
  let dx = 0;
  let sideways = null; // decided by the first few pixels of movement
  li.addEventListener('touchstart', (event) => {
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    dx = 0;
    sideways = null;
  }, { passive: true });
  li.addEventListener('touchmove', (event) => {
    if (startX == null) return;
    const mx = event.touches[0].clientX - startX;
    const my = event.touches[0].clientY - startY;
    if (sideways == null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) sideways = Math.abs(mx) > Math.abs(my);
    if (!sideways) return;
    event.preventDefault();
    dx = Math.min(0, mx);
    li.style.transition = 'none';
    li.style.transform = `translateX(${dx}px)`;
    li.classList.toggle('swipe-armed', -dx > li.offsetWidth * 0.35);
  }, { passive: false });
  li.addEventListener('touchend', () => {
    if (startX == null) return;
    startX = null;
    li.style.transition = '';
    if (sideways && -dx > li.offsetWidth * 0.35) {
      li.style.transform = 'translateX(-110%)';
      li.style.opacity = '0';
      setTimeout(() => setTimes(recipeId, 0), 180);
    } else {
      li.style.transform = '';
      li.classList.remove('swipe-armed');
    }
  });
}

// A tap outside the opened menu closes it too.
document.addEventListener('click', (event) => {
  if (!panelOpen()) return;
  // The path is recorded as the tap happened, so a −/+ that redraws the menu still counts as inside.
  if (event.composedPath().some((el) => el.matches?.('.menu-float, dialog'))) return;
  setPanel(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setPanel(false);
});

function link(text, href) {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  return a;
}

// ---------- "Add to Home Screen" suggestion (phones, signed in, until dismissed) ----------

const INSTALL_DISMISSED = 'rebzlist.installDismissed';
function refreshInstallBanner() {
  let dismissed = false;
  try { dismissed = localStorage.getItem(INSTALL_DISMISSED) === '1'; } catch { /* ignore */ }
  const phone = window.matchMedia('(pointer: coarse)').matches;
  $('[data-install-banner]').hidden = !uid || dismissed || !phone || !canInstall();
}
onInstallChange(refreshInstallBanner);
onUser(() => refreshInstallBanner());
$('[data-install]').addEventListener('click', async () => {
  await install();
  refreshInstallBanner();
});
$('[data-install-dismiss]').addEventListener('click', () => {
  try { localStorage.setItem(INSTALL_DISMISSED, '1'); } catch { /* ignore */ }
  refreshInstallBanner();
});

// ---------- Sent to you ----------

const VERIFY_DISMISSED = 'rebzlist.verifyDismissed';
let inbox = [];

let currentUserFromInbox = null;
async function loadInbox(user) {
  currentUserFromInbox = user;
  let verified = false;
  try {
    verified = await refreshVerified();
  } catch (error) {
    console.warn('Couldn’t check email confirmation', error);
  }
  let dismissed = false;
  try { dismissed = !!localStorage.getItem(VERIFY_DISMISSED); } catch { /* ignore */ }
  $('[data-verify]').hidden = verified || dismissed;
  if (!verified) return renderInbox();
  try {
    inbox = await listIncoming(user);
  } catch (error) {
    console.error('Couldn’t load recipes sent to you', error);
    inbox = [];
  }
  renderInbox();
  loadFamilyInvites(user);
}

// ---------- Family box invitations ----------

async function loadFamilyInvites(user) {
  let invites = [];
  try {
    const box = await boxFor(user);
    // Someone already in a family box leaves it before joining another.
    if (box.role !== 'member') invites = await myInvites(user);
  } catch (error) {
    console.error('Couldn’t load family invitations', error);
  }
  $('[data-family-invites]').hidden = !invites.length;
  $('[data-family-invite-list]').replaceChildren(...invites.map((inv) => familyInviteItem(user, inv)));
}

function familyInviteItem(user, invite) {
  const li = document.createElement('li');
  li.className = 'inbox-item family-invite-item';
  const text = document.createElement('p');
  text.className = 'family-invite-text';
  const who = document.createElement('strong');
  who.textContent = invite.fromName || 'A family';
  text.append(who, ' invited you to share their recipe box, menu and grocery list. You’ll see their recipes, and changes either of you make show up for everyone.');
  const sub = document.createElement('p');
  sub.className = 'family-invite-sub';
  sub.textContent = 'Your own recipes stay safe and come back if you ever leave.';
  li.append(text, sub);
  const mine = recipes.filter((r) => !r.sample).length;
  let bring = null;
  if (mine) {
    const label = document.createElement('label');
    label.className = 'check-line';
    bring = document.createElement('input');
    bring.type = 'checkbox';
    bring.checked = true;
    label.append(bring, `Bring my ${mine} recipe${mine === 1 ? '' : 's'} into the family box`);
    li.append(label);
  }
  const actions = document.createElement('div');
  actions.className = 'inbox-actions';
  const join = button('Join family box', 'btn', async () => {
    actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    join.textContent = 'Joining…';
    try {
      await joinFamily(user, invite);
      if (bring?.checked) {
        const { fresh, matches } = await compareRecipes(user, invite.ownerUid);
        const keep = matches.length ? await askAboutMatches(matches) : [];
        join.textContent = 'Bringing your recipes…';
        await bringRecipes(invite.ownerUid, [...fresh, ...keep]);
      }
      await finishJoin(user, invite);
      location.reload();
    } catch (error) {
      console.error(error);
      join.textContent = 'Join family box';
      actions.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      alertInline(li, error instanceof FamilyError ? error.message : 'Couldn’t join just now. Check your connection and try again.');
    }
  });
  const no = button('No thanks', 'btn-link', async () => {
    try {
      await declineInvite(invite);
      li.remove();
      if (!$('[data-family-invite-list]').children.length) $('[data-family-invites]').hidden = true;
    } catch (error) {
      console.error(error);
      alertInline(li, 'Couldn’t remove it just now. Try again.');
    }
  });
  actions.append(join, no);
  li.append(actions);
  return li;
}

function renderInbox() {
  $('[data-inbox]').hidden = !inbox.length;
  // Recipes sent together (same batch) appear as one group with "Save all".
  const groups = new Map();
  const rows = [];
  for (const item of inbox) {
    const id = item.batch?.id;
    if (!id) { rows.push(inboxItem(item)); continue; }
    if (!groups.has(id)) { groups.set(id, []); rows.push(id); }
    groups.get(id).push(item);
  }
  $('[data-inbox-list]').replaceChildren(...rows.map((row) => {
    if (typeof row !== 'string') return row;
    const items = groups.get(row);
    return items.length > 1 ? inboxGroup(items) : inboxItem(items[0]);
  }));
}

function inboxGroup(items) {
  const li = document.createElement('li');
  li.className = 'inbox-group';
  const head = document.createElement('div');
  head.className = 'inbox-group-head';
  const text = document.createElement('div');
  text.className = 'inbox-text';
  const from = document.createElement('p');
  from.className = 'inbox-from';
  from.textContent = `From ${items[0].fromName || 'someone'}`;
  const count = document.createElement('p');
  count.className = 'inbox-name';
  count.textContent = `${items.length} recipes`;
  text.append(from, count);
  const note = items.find((i) => i.note)?.note;
  if (note) {
    const p = document.createElement('p');
    p.className = 'inbox-note';
    p.textContent = `“${note}”`;
    text.append(p);
  }
  const actions = document.createElement('div');
  actions.className = 'inbox-actions';
  const all = button('Save all to my box', 'btn', () => saveAllIncoming(li));
  const none = button('No thanks to all', 'btn-link', () => declineAll(li));
  actions.append(all, none);
  head.append(text, actions);
  const list = document.createElement('ul');
  list.className = 'inbox-list inbox-group-list';
  list.append(...items.map((item) => {
    const row = inboxItem(item, { compact: true });
    row._item = item;
    return row;
  }));
  li.append(head, list);
  // Long sends: show the first few, with a link to open the rest.
  const SHOW = 5;
  if (items.length > SHOW + 1) {
    const rows = [...list.children];
    rows.slice(SHOW).forEach((r) => { r.hidden = true; });
    const more = button(`Show all ${items.length}`, 'btn-link inbox-show-all', () => {
      rows.forEach((r) => { r.hidden = false; });
      more.remove();
    });
    li.append(more);
  }
  return li;
}

/** Saves every recipe still waiting in the group, as many as the plan allows. */
async function saveAllIncoming(group) {
  const rows = [...group.querySelectorAll('.inbox-group-list > .inbox-item')].filter((r) => r._item && r.querySelector('.inbox-actions'));
  const buttons = group.querySelectorAll('.inbox-group-head button');
  buttons.forEach((b) => { b.disabled = true; });
  group.querySelector('.inbox-group-head .message')?.remove();
  let saved = 0;
  let stoppedForLimit = false;
  for (const row of rows) {
    if (!(await canAddRecipe(currentUserFromInbox, recipes))) { stoppedForLimit = true; break; }
    row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await acceptIncoming(uid, row._item);
      inbox = inbox.filter((i) => i.id !== row._item.id);
      const done = document.createElement('p');
      done.className = 'inbox-done';
      done.textContent = 'Saved to your box.';
      row.querySelector('.inbox-actions').replaceWith(done);
      recipes = [...recipes, { ...row._item.recipe, sample: false }]; // counts toward the Free limit right away
      saved += 1;
    } catch (error) {
      console.error(error);
      row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      alertInline(row, 'Couldn’t save this one just now. Try it again.');
    }
  }
  const left = rows.length - saved;
  const msg = document.createElement('p');
  msg.className = 'message';
  msg.style.flexBasis = '100%';
  if (stoppedForLimit) {
    msg.append(`Saved ${saved}. Your box is full on the Free plan (${FREE_RECIPE_LIMIT} recipes), so ${left} ${left === 1 ? 'is' : 'are'} still waiting here. `);
    const plus = button('See Plus', 'btn-link', () => openUpgrade('recipes'));
    msg.append(plus);
    buttons.forEach((b) => { b.disabled = false; });
  } else if (left) {
    msg.textContent = `Saved ${saved} of ${rows.length}. The rest are still here to try again.`;
    buttons.forEach((b) => { b.disabled = false; });
  } else {
    msg.textContent = `Saved all ${saved} to your box.`;
    group.querySelector('.inbox-group-head .inbox-actions').remove();
  }
  group.querySelector('.inbox-group-head').append(msg);
  await loadCookbook();
}

async function declineAll(group) {
  const rows = [...group.querySelectorAll('.inbox-group-list > .inbox-item')].filter((r) => r._item && r.querySelector('.inbox-actions'));
  group.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    for (const row of rows) {
      await declineIncoming(row._item);
      inbox = inbox.filter((i) => i.id !== row._item.id);
    }
    renderInbox();
  } catch (error) {
    console.error(error);
    group.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    alertInline(group.querySelector('.inbox-group-head'), 'Couldn’t remove them just now. Try again.');
  }
}

function inboxItem(item, { compact = false } = {}) {
  const li = document.createElement('li');
  li.className = 'inbox-item';
  const photo = safeUrl(item.recipe?.photoUrl);
  const thumb = document.createElement(photo ? 'img' : 'div');
  thumb.className = 'inbox-thumb';
  if (photo) {
    thumb.referrerPolicy = 'no-referrer';
    thumb.src = photo;
    thumb.alt = '';
    thumb.loading = 'lazy';
  }
  const text = document.createElement('div');
  text.className = 'inbox-text';
  const from = document.createElement('p');
  from.className = 'inbox-from';
  from.textContent = `From ${item.fromName || 'someone'}`;
  const name = document.createElement('p');
  name.className = 'inbox-name';
  name.textContent = item.recipe?.title || 'A recipe';
  if (compact) text.append(name);
  else text.append(from, name);
  if (item.note && !compact) {
    const note = document.createElement('p');
    note.className = 'inbox-note';
    note.textContent = `“${item.note}”`;
    text.append(note);
  }
  const actions = document.createElement('div');
  actions.className = 'inbox-actions';
  const save = compact
    ? button('Save', 'btn-link inbox-save-link', () => saveIncoming(item, li))
    : button('Save to my box', 'btn', () => saveIncoming(item, li));
  const look = button('Have a look', 'btn-link', () => preview(item, li));
  const no = button('No thanks', 'btn-link', () => decline(item, li));
  actions.append(save, look, no);
  if (compact && !photo) li.append(text, actions);
  else li.append(thumb, text, actions);
  return li;
}

function button(label, className, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

async function saveIncoming(item, li) {
  if (!(await canAddRecipe(currentUserFromInbox, recipes))) return openUpgrade('recipes');
  li.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    const id = await acceptIncoming(uid, item);
    inbox = inbox.filter((i) => i.id !== item.id);
    const done = document.createElement('p');
    done.className = 'inbox-done';
    done.append(`Saved “${item.recipe?.title || 'the recipe'}” to your box. `);
    const open = document.createElement('a');
    open.href = `recipe.html?id=${encodeURIComponent(id)}`;
    open.textContent = 'Open it';
    done.append(open);
    li.querySelector('.inbox-actions').replaceWith(done);
    await loadCookbook();
  } catch (error) {
    console.error(error);
    li.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    alertInline(li, 'Couldn’t save it just now. Check your connection and try again.');
  }
}

async function decline(item, li) {
  li.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    await declineIncoming(item);
    inbox = inbox.filter((i) => i.id !== item.id);
    renderInbox();
  } catch (error) {
    console.error(error);
    li.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    alertInline(li, 'Couldn’t remove it just now. Try again.');
  }
}

function alertInline(li, text) {
  li.querySelector('.message')?.remove();
  const p = document.createElement('p');
  p.className = 'message error';
  p.style.flexBasis = '100%';
  p.textContent = text;
  li.append(p);
}

const previewDialog = $('[data-inbox-preview]');
let previewing = null;
function preview(item, li) {
  previewing = { item, li };
  const r = item.recipe || {};
  $('[data-preview-title]').textContent = r.title || 'Recipe';
  $('[data-preview-meta]').textContent = [r.cuisine, r.servings ? `Serves ${r.servings}` : '', `From ${item.fromName || 'someone'}`].filter(Boolean).join(' · ');
  $('[data-preview-ingredients]').replaceChildren(...(r.ingredients || []).map((ing) => {
    const line = document.createElement('li');
    const unit = ing.unit ? unitLabel(ing.unit, ing.amount) : '';
    line.textContent = [ing.amountText, unit, ing.name].filter(Boolean).join(' ');
    return line;
  }));
  $('[data-preview-directions]').replaceChildren(...(Array.isArray(r.directions) ? r.directions : []).map((step) => {
    const line = document.createElement('li');
    line.textContent = step;
    return line;
  }));
  $('[data-preview-notes]').textContent = r.notes || '';
  previewDialog.showModal();
}
previewDialog.querySelectorAll('[data-preview-close]').forEach((b) => b.addEventListener('click', () => previewDialog.close()));
$('[data-preview-save]').addEventListener('click', () => {
  previewDialog.close();
  if (previewing) saveIncoming(previewing.item, previewing.li);
});

$('[data-verify-send]').addEventListener('click', async () => {
  const sub = $('[data-verify-sub]');
  $('[data-verify-send]').disabled = true;
  try {
    await sendVerification();
    sub.textContent = 'Check your email for a link from RebzList (look in spam too). After you click it, come back here.';
    $('[data-verify-send]').hidden = true;
  } catch (error) {
    console.error(error);
    sub.textContent = error?.code === 'auth/too-many-requests'
      ? 'A link was sent a moment ago. Check your email, or try again in a few minutes.'
      : 'The link couldn’t be sent just now. Try again later.';
    $('[data-verify-send]').disabled = false;
  }
});
$('[data-verify-dismiss]').addEventListener('click', () => {
  try { localStorage.setItem(VERIFY_DISMISSED, '1'); } catch { /* ignore */ }
  $('[data-verify]').hidden = true;
});

// Coming back to the app after clicking the confirmation link in another tab or the mail app.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && uid && !$('[data-verify]').hidden) {
    import('../auth.js').then(({ currentUser }) => loadInbox(currentUser()));
  }
});

// Recipes with the same name as one already in the family box: skip it or keep both, one by one.
function askAboutMatches(matches) {
  const dialog = $('[data-dupes]');
  $('[data-dupes-intro]').textContent = matches.length === 1
    ? 'The family box already has a recipe with this name. Bring yours too, or skip it? Either way, your own copy stays safe in your own box.'
    : `The family box already has recipes with these ${matches.length} names. For each one, bring yours too or skip it. Either way, your own copies stay safe in your own box.`;
  $('[data-dupes-list]').replaceChildren(...matches.map((r, i) => {
    const li = document.createElement('li');
    li.className = 'dupe-row';
    const name = document.createElement('p');
    name.className = 'dupe-name';
    name.textContent = r.title;
    const choices = document.createElement('div');
    choices.className = 'dupe-choices';
    for (const [value, label] of [['skip', 'Skip mine'], ['keep', 'Keep both']]) {
      const l = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `dupe-${i}`;
      radio.value = value;
      radio.checked = value === 'skip';
      l.append(radio, label);
      choices.append(l);
    }
    li.append(name, choices);
    return li;
  }));
  return new Promise((resolve) => {
    const finish = () => {
      const keep = matches.filter((_, i) => dialog.querySelector(`input[name="dupe-${i}"]:checked`)?.value === 'keep');
      dialog.onclose = null;
      dialog.close();
      resolve(keep);
    };
    $('[data-dupes-go]').onclick = finish;
    dialog.onclose = finish; // Escape: go ahead with what's chosen (skipping by default)
    dialog.showModal();
  });
}

// ---------- RebzList Plus: after checkout, and near the end of the trial ----------

const TRIAL_NOTE_KEY = 'rebzlist.trialNoteDay';
async function showPlanBanner(user) {
  const params = new URLSearchParams(location.search);
  const banner = $('[data-plan-banner]');
  const show = (title, sub, go = false) => {
    $('[data-plan-banner-title]').textContent = title;
    $('[data-plan-banner-sub]').textContent = sub;
    $('[data-plan-banner-go]').hidden = !go;
    banner.hidden = false;
    markVisitMessage();
  };
  if (params.has('upgraded')) {
    history.replaceState(null, '', location.pathname);
    show('Thank you! Welcome to RebzList Plus.', 'Finishing up your subscription…');
    // Stripe tells RebzList in a few seconds; check until Plus shows up.
    for (let i = 0; i < 10; i++) {
      refreshPlan();
      const plan = await planFor(user);
      if (plan.kind === 'paid') {
        notePurchase(plan.boxUid || uid, user.uid);
        show('Thank you! Welcome to RebzList Plus.', 'Photos, themes, the family box and unlimited cards are all yours. Manage it anytime from Account.');
        return;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    show('Thank you! Your payment went through.', 'Plus can take a minute to switch on. If it isn’t on soon, reload the page.');
    return;
  }
  if (params.get('upgrade') === 'cancelled') {
    history.replaceState(null, '', location.pathname);
    return;
  }
  const plan = await planFor(user);
  if (!plan?.live || !plan.isOwner || plan.kind !== 'trial' || plan.daysLeft > 3) return;
  const today = new Date().toDateString();
  try { if (localStorage.getItem(TRIAL_NOTE_KEY) === today) return; } catch { /* ignore */ }
  show(
    plan.daysLeft <= 1 ? 'Your Plus trial ends today.' : `Your Plus trial ends in ${plan.daysLeft} days.`,
    'Keep adding unlimited recipes, uploading photos and using automatic recipe imports with Plus. Your existing recipes and photos stay, and you won’t be charged unless you choose a subscription. $29/year or $3.99/month, plus applicable tax.',
    true,
  );
}

// ---------- A009: trial ended, and samples-to-your-own (each put away for good, on every device) ----------

let samplesJustAdded = false;

async function showLifecycleCards(user) {
  const [plan, notices] = await Promise.all([planFor(user).catch(() => null), getNotices(user.uid)]);
  // The trial ran out and the household never paid: say so once, plainly, until they choose.
  const trialCard = $('[data-trial-ended]');
  trialCard.hidden = !(plan?.live && plan.isOwner && plan.kind === 'free' && plan.trialEnded && !plan.everPaid && !notices.trialEnded);
  // Samples but nothing of their own yet: a nudge toward one favorite. Exposure is recorded (E1).
  const prompt = $('[data-sample-prompt]');
  const hasSample = recipes.some((r) => r.sample);
  const hasOwn = recipes.some((r) => !r.sample);
  const showPrompt = hasSample && !hasOwn && !notices.samplePrompt && !samplesJustAdded;
  prompt.hidden = !showPrompt;
  if (showPrompt) noteSamplePrompt(uid, 'shown');
  if (!trialCard.hidden || showPrompt) markVisitMessage(); // one message per visit (M001)
  // After the household's first list: a one-time, optional email opt-in (M001), when no other card is showing.
  const emailCard = $('[data-email-card]');
  emailCard.hidden = true;
  if (!trialCard.hidden || showPrompt || notices.emailPrompt) return;
  if (!(await hasMadeList(uid))) return;
  const consents = await myConsents();
  if (!consents || consents.marketing?.status === 'opted_in') return;
  emailBasedOn = consents.marketing?.at ?? null;
  emailCard.hidden = false;
  markVisitMessage();
}

let emailBasedOn = null;
$('[data-email-card-yes]').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const note = $('[data-email-card-message]');
  button.disabled = true;
  try {
    await setEmailPreference(true, emailBasedOn, 'card');
    $('[data-email-card-actions]').hidden = true;
    $('[data-email-card-text]').hidden = true;
    note.className = 'message success';
    note.textContent = 'Done. You can turn emails off anytime in Account, or from any email.';
    const user = currentUserFromInbox;
    if (user) dismissNotice(user.uid, 'emailPrompt').catch(() => {});
  } catch (error) {
    console.error(error);
    button.disabled = false;
    note.className = 'message error';
    note.textContent = error?.code === 'functions/aborted'
      ? 'Your email setting changed on another device. Check Account to see it.'
      : 'That didn’t save just now. Try again.';
  }
});
$('[data-email-card-no]').addEventListener('click', () => {
  $('[data-email-card]').hidden = true;
  const user = currentUserFromInbox;
  if (user) dismissNotice(user.uid, 'emailPrompt').catch((error) => console.warn('Not saved', error));
});

$('[data-trial-ended-plans]').addEventListener('click', () => openUpgrade('plan'));
$('[data-trial-ended-free]').addEventListener('click', () => {
  $('[data-trial-ended]').hidden = true;
  const user = currentUserFromInbox;
  if (user) dismissNotice(user.uid, 'trialEnded').catch((error) => console.warn('Not saved', error));
});
$('[data-sample-prompt-add]').addEventListener('click', async (event) => {
  // Recorded before leaving the page (choosing to add is not the same as saving a recipe: V1 is that).
  event.preventDefault();
  const href = event.currentTarget.href;
  await Promise.race([noteSamplePrompt(uid, 'add'), new Promise((r) => setTimeout(r, 1500))]);
  location.href = href;
});
$('[data-sample-prompt-dismiss]').addEventListener('click', () => {
  $('[data-sample-prompt]').hidden = true;
  noteSamplePrompt(uid, 'dismiss');
  const user = currentUserFromInbox;
  if (user) dismissNotice(user.uid, 'samplePrompt').catch((error) => console.warn('Not saved', error));
});
$('[data-plan-banner-go]').addEventListener('click', () => openUpgrade('plan'));
$('[data-plan-banner-dismiss]').addEventListener('click', () => {
  $('[data-plan-banner]').hidden = true;
  try { localStorage.setItem(TRIAL_NOTE_KEY, new Date().toDateString()); } catch { /* ignore */ }
});
