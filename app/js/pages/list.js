// Grocery List page: built from the current menu, saved to the account, checked off at the store.
//
// Item states: 'need' (default), 'got' (checked off), 'have' (already at home), 'removed' (taken off by hand).

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser } from '../auth.js';
import { listRecipes } from '../data/recipes.js';
import { getMenu } from '../data/menu.js';
import { boxFor } from '../data/family.js';
import { getList, saveList, mergeLists, watchList, getListSettings, saveSectionOverride, setStaple } from '../data/grocery.js';
import { buildItems, mergeWithPrevious, fromLabel, listAsText, ingredientKey } from '../lib/grocery.js';
import { SECTIONS, sectionLabel, sectionFor } from '../lib/sections.js';
import { parseIngredientLine, formatAmount } from '../lib/quantity.js';
import { unitLabel } from '../lib/units.js';
import { openQuickLook } from '../ui/quickLook.js';
import { noteMade } from '../data/made.js';
import { reachMilestone, noteListGenerated, listIsPersonal, markOnce, noteSharedAction, noteInvitePrompt, noteGuide } from '../data/milestones.js';
import { planFor } from '../data/plan.js';
import { getNotices, snoozeInvitePrompt, getShopStore, setShopStore } from '../data/profile.js';
import { STORES, storeById, storeSearchUrl } from '../lib/stores.js';
import { requirePlus } from '../ui/upgrade.js';
import { openFamilyDialog } from '../ui/familyDialog.js';
import { showTip, tipSeen, markTipSeen, markVisitMessage, visitHasMessage } from '../ui/spotlight.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const HOUSE_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>';
const EDIT_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>';

let uid = null;
let list = null;           // { items, recipes, signature }
let base = null;           // the list as this phone last saw it saved (to merge with other phones)
let builtAt = 0;           // when this page built a new list from a changed menu
const plain = (l) => l && structuredClone({ signature: l.signature, recipes: l.recipes || [], items: l.items || [] });

/**
 * Takes a merged list in while keeping each item the same object, so an open item menu or the
 * pantry check, which hold on to items, keep working on the list that's showing.
 */
function adopt(merged) {
  const mine = new Map(list.items.map((i) => [i.id, i]));
  list.signature = merged.signature;
  list.recipes = merged.recipes || [];
  list.items = merged.items.map((m) => {
    const item = mine.get(m.id);
    if (!item) return m;
    for (const key of Object.keys(item)) if (!(key in m)) delete item[key];
    return Object.assign(item, m);
  });
}
let recipeIds = new Map(); // recipe title → card id, so the names under items open the card
let recipesById = new Map();
let staples = new Set();
let overrides = {};

// Section pickers
for (const select of [$('#add-section'), $('#edit-section')]) {
  for (const s of SECTIONS) select.append(new Option(s.label, s.id));
}
$('#add-section').prepend(new Option('Sort it for me', ''));
$('#add-section').value = '';

$('[data-sign-in]').addEventListener('click', openSignIn);
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// ---------- Loading and building ----------

let currentUserForTips = null;
onUser(async (user) => {
  currentUserForTips = user;
  uid = user?.uid ?? null;
  $('[data-loading]').hidden = true;
  $('[data-signed-out]').hidden = !!user;
  if (!user) {
    $('[data-sheet]').hidden = true;
    $('[data-empty]').hidden = true;
    return;
  }
  uid = (await boxFor(user)).boxUid; // in a family box, the shared list
  try {
    const [recipes, savedMenu, saved, settings] = await Promise.all([
      listRecipes(uid), getMenu(uid), getList(uid), getListSettings(uid),
    ]);
    const menu = handedOverMenu(uid) || savedMenu;
    overrides = settings.overrides;
    recipeIds = new Map(recipes.map((r) => [r.title, r.id]));
    recipesById = new Map(recipes.map((r) => [r.id, r]));
    staples = new Set(settings.staples);

    const entries = menu
      .map((m) => ({ recipe: recipes.find((r) => r.id === m.recipeId), times: m.times }))
      .filter((e) => e.recipe);
    // When the menu or one of its recipes changes, the list is rebuilt, keeping what was already done.
    const signature = JSON.stringify(entries.map((e) => [e.recipe.id, e.times, e.recipe.updatedAt?.toMillis?.() ?? 0]));

    if (saved && saved.signature === signature) {
      list = plain(saved);
      base = plain(saved);
    } else {
      builtAt = Date.now();
      const fresh = isFinished(saved);
      // Still planning or shopping: keep check marks, "have it" marks and your own items.
      // The last list was finished: this is a new trip, so marks start over, your own items you
      // bought drop off and the ones you haven't bought yet carry over.
      const previous = fresh ? (saved?.items || []).filter((i) => i.manual && i.state !== 'got') : saved?.items;
      let items = mergeWithPrevious(buildItems(entries, overrides, [...staples]), previous);
      // V2 (A009): does at least one ingredient on this list come from a personal (non-sample)
      // recipe? Decided now, with the same parsing the list uses, and kept with this list.
      const personal = buildItems(entries.filter((e) => !e.recipe.sample), overrides, []).length > 0;
      if (fresh) items = items.map((i) => ({ ...i, state: i.manual ? 'need' : (staples.has(i.key) ? 'have' : 'need'), reviewed: false }));
      list = {
        signature,
        recipes: entries.map((e) => ({ title: e.recipe.title, times: e.times })),
        items,
      };
      if (saved?.items?.length) {
        const kept = items.filter((i) => i.manual).length;
        rebuiltNote = ['Updated for your new menu', fresh ? 'fresh list for a new shop' : '', kept ? `kept ${kept} item${kept === 1 ? '' : 's'} you added` : '']
          .filter(Boolean).join(' · ');
      }
      // If saving fails (say, a weak signal), still show the list; the next change saves again.
      saveList(uid, list).then((savedNow) => {
        base = plain(savedNow);
        if (list.items.length) {
          reachMilestone(uid, 'list'); // a household's first grocery list
          noteListGenerated(uid, list.signature, personal); // V2 and V4 (A009)
        }
      }).catch((error) => {
        console.error(error);
        $('[data-save-status]').textContent = 'Not saved yet. Check your connection; it will save with your next change.';
      });
      // A new list counts as making these recipes (for "Most made" in the Cookbook); once per few days.
      noteMade(uid, entries.map((e) => e.recipe.id)).catch((error) => console.error('Made counts not saved', error));
    }
  } catch (error) {
    console.error(error);
    $('[data-empty]').hidden = false;
    $('[data-empty] p').textContent = 'Your grocery list couldn’t be loaded. Check your connection and reload.';
    return;
  }
  render();
  watchForChanges();
  if (rebuiltNote) toast(`${rebuiltNote}.`);
  finishGuide();
  loadShopStore();
  await setUpInvitePrompt(user);
  listTips(user).catch((error) => console.warn('Tip skipped', error));
});

// ---------- Spotlight tips on the list (M001): one per visit, only before anything is checked off ----------
async function listTips(user) {
  if (visitHasMessage() || !$('[data-invite-prompt]').hidden || !$('[data-all-done]').hidden) return;
  const items = (list?.items || []).filter((i) => i.state !== 'removed');
  if (!items.length || items.some((i) => i.state === 'got') || checkedHere) return;
  if (!(await tipSeen(user.uid, 'checkoff'))) {
    // First time on a list (people who came through the guide got this in its last note).
    const first = document.querySelector('.sections .item:not(.got) .item-check');
    await showTip({ id: 'checkoff', uid: user.uid, box: uid, target: first,
      text: 'Tap an item to check it off. Anyone you share this list with sees it too.' });
    return;
  }
  // A later visit, about to shop: the pantry check (while it hasn't been started).
  const start = $('[data-pantry-start]');
  if ($('[data-pantry-strip]').hidden || start.textContent !== 'Start') return;
  await showTip({ id: 'pantry', uid: user.uid, box: uid, target: start,
    text: 'Before you shop, tap Start and choose “Have it” for anything already in your cupboard.' });
}

// Guided first list (M001): the last step lands here.
function finishGuide() {
  let on = false;
  try { on = sessionStorage.getItem('rebzlist.guide') === 'on'; sessionStorage.removeItem('rebzlist.guide'); } catch { /* private mode */ }
  if (!on || !list?.items?.length) return;
  $('[data-guide-done]').hidden = false;
  invite.guide = true; // the invite card waits for the next visit
  markVisitMessage();
  noteGuide(uid, 'list').catch(() => {});
  // Its note includes the check-off tip, so that one counts as seen.
  if (currentUserForTips) markTipSeen(currentUserForTips.uid, 'checkoff').catch(() => {});
}
$('[data-guide-done-close]').addEventListener('click', () => { $('[data-guide-done]').hidden = true; });

let rebuiltNote = '';

/**
 * A list where every recipe item to buy was checked off: the shop it was for is done. (Items you
 * added yourself don't count, so one you didn't get to doesn't keep it open forever.)
 */
function isFinished(saved) {
  const toBuy = (saved?.items || []).filter((i) => !i.manual && (i.state === 'need' || i.state === 'got'));
  return toBuy.length > 0 && toBuy.every((i) => i.state === 'got');
}

/**
 * The menu as the Cookbook had it a moment ago (see handOffMenu in cookbook.js), so a list made
 * right after changing the menu uses the new menu even if its save hasn't landed yet.
 */
function handedOverMenu(boxUid) {
  try {
    const raw = sessionStorage.getItem('rebzlist.menuHandoff');
    sessionStorage.removeItem('rebzlist.menuHandoff');
    const hand = raw && JSON.parse(raw);
    if (!hand || hand.uid !== boxUid || Date.now() - hand.at > 3 * 60 * 1000 || !Array.isArray(hand.items)) return null;
    return hand.items.filter((m) => m && typeof m.recipeId === 'string' && m.times > 0);
  } catch {
    return null;
  }
}

// ---------- Live updates: changes from other phones and family members ----------

let stopWatching = null;
let waitingChange = null; // arrived while someone was typing here

function watchForChanges() {
  stopWatching?.();
  stopWatching = watchList(uid, (remote) => {
    if (busyEditing()) {
      waitingChange = remote;
      return;
    }
    applyRemote(remote);
  });
}

function applyRemote(remote) {
  waitingChange = null;
  // A list for a different menu that's older than the one just built here is this browser's
  // saved copy of the old list (it arrives first), not a change from another phone: skip it.
  const remoteTime = remote.updatedAt?.toMillis?.() ?? 0;
  if (remote.signature !== list.signature && builtAt && remoteTime < builtAt) return;
  // Keep anything changed here that hasn't saved yet; take everything else from the other phone.
  adopt(base ? mergeLists(base, list, remote) : plain(remote));
  base = plain(remote);
  render();
}

// Don't redraw under someone's fingers: an open window or a box being typed in waits a moment.
function busyEditing() {
  const active = document.activeElement;
  return !!document.querySelector('dialog[open]') || !!(active && active.matches('input, textarea, select'));
}
document.addEventListener('focusout', () => setTimeout(() => {
  if (waitingChange && !busyEditing()) applyRemote(waitingChange);
}, 50));
document.addEventListener('close', () => {
  if (waitingChange && !busyEditing()) applyRemote(waitingChange);
}, true);

// ---------- Drawing the list ----------

function render() {
  const visible = list.items.filter((i) => i.state !== 'removed');
  const hasAnything = visible.length > 0 || list.recipes.length > 0;
  $('[data-empty]').hidden = hasAnything;
  $('[data-sheet]').hidden = !hasAnything;
  if (!hasAnything) return keepAwake(false);

  // "For 4 recipes", which opens to the names.
  const names = list.recipes.map((r) => (r.times > 1 ? `${r.title} ×${r.times}` : r.title));
  $('[data-for-box]').hidden = !names.length;
  $('[data-for-summary]').textContent = names.length === 1 ? `For ${names[0]}` : `For ${names.length} recipes`;
  $('[data-for-box]').classList.toggle('single', names.length === 1);
  $('[data-for]').textContent = names.join(' · ');

  // Sections, in store order: what's left to grab on top, what's in the cart below it.
  const sections = $('[data-sections]');
  sections.replaceChildren(...SECTIONS.map((s) => {
    const inSection = visible.filter((i) => i.section === s.id && i.state !== 'have');
    if (!inSection.length) return null;
    const items = [...sortByName(inSection.filter((i) => i.state !== 'got')), ...sortByName(inSection.filter((i) => i.state === 'got'))];
    const box = document.createElement('section');
    box.className = 'section';
    const h = document.createElement('h3');
    h.textContent = s.label;
    box.append(h, ...items.map((i) => (s.id === 'other' && !i.manual && !i.sectionMoved && i.state !== 'got' ? otherItemElement(i) : itemElement(i))));
    return box;
  }).filter(Boolean));

  // How much is left
  const { toBuy, left } = updateProgress();

  // The finish line
  const allDone = toBuy.length > 0 && left === 0 && !doneDismissed;
  $('[data-all-done]').hidden = !allDone;
  // Checking off the last item here scrolls up to "All done!".
  if (allDone && checkedHere && wasLeft > 0) {
    requestAnimationFrame(() => $('[data-all-done]').scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
  wasLeft = left;
  checkedHere = false;
  $('[data-all-done-text]').textContent = `${toBuy.length} item${toBuy.length === 1 ? '' : 's'}${names.length ? ` for ${names.length === 1 ? names[0] : `${names.length} recipes`}` : ''}. Happy cooking!`;
  if (!toBuy.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Nothing to buy. Everything is already at home.';
    sections.append(p);
  }

  // Already have
  const have = sortByName(visible.filter((i) => i.state === 'have'));
  $('[data-have-box]').hidden = !have.length;
  $('[data-have-count]').textContent = `${have.length} item${have.length === 1 ? '' : 's'} · not printed or sent`;
  $('[data-have-list]').replaceChildren(...have.map(haveElement));

  // Before you shop: one slim line
  const checkable = visible.filter((i) => !i.manual);
  const done = checkable.filter((i) => i.reviewed || i.state !== 'need').length;
  const strip = $('[data-pantry-strip]');
  strip.hidden = !checkable.length || allDone;
  strip.classList.toggle('is-done', done >= checkable.length);
  const text = $('[data-pantry-text]');
  const start = $('[data-pantry-start]');
  if (done >= checkable.length) {
    text.textContent = have.length ? `✓ Pantry checked · ${have.length} already at home` : '✓ Pantry checked';
    start.textContent = have.length ? 'See them' : 'Check again';
    start.dataset.action = have.length ? 'see' : 'check';
  } else if (done) {
    text.textContent = `Pantry check: ${done} of ${checkable.length} done`;
    start.textContent = 'Keep going';
    start.dataset.action = 'check';
  } else {
    text.replaceChildren(Object.assign(document.createElement('strong'), { textContent: 'Before you shop:' }), ' check what’s already at home');
    start.textContent = 'Start';
    start.dataset.action = 'check';
  }

  keepAwake(left > 0);
}

/** The "3 of 16 left" line and its bar. Updates on each tap, before the rows move. */
function updateProgress() {
  const toBuy = list.items.filter((i) => i.state === 'need' || i.state === 'got');
  const left = toBuy.filter((i) => i.state === 'need').length;
  $('[data-progress]').hidden = !toBuy.length;
  $('[data-progress-words]').textContent = left ? `${left} of ${toBuy.length} left to get` : `All ${toBuy.length} in the cart`;
  $('[data-progress-bar]').style.width = `${toBuy.length ? ((toBuy.length - left) / toBuy.length) * 100 : 0}%`;
  $('[data-next-item]').hidden = !left;
  return { toBuy, left };
}

let doneDismissed = false;
let resortTimer = 0;
let glideUntil = 0;       // taps on the list are ignored until the rows stop moving
const SETTLE_MS = 1500;   // checked items wait this long after the last tap before they move

// While rows glide, a tap could land on whichever row slides under the finger, so let it pass.
document.addEventListener('click', (e) => {
  if (Date.now() < glideUntil && e.target.closest?.('.sections')) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

/** Redraws the list with items gliding from where they were to where they now belong. */
function glideRender() {
  const before = new Map([...document.querySelectorAll('.sections .swipe-slot[data-id]')]
    .map((el) => [el.dataset.id, el.getBoundingClientRect().top]));
  render();
  for (const el of document.querySelectorAll('.sections .swipe-slot[data-id]')) {
    const was = before.get(el.dataset.id);
    if (was == null) continue;
    const dy = was - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    glideUntil = Date.now() + 400;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = 'transform .35s cubic-bezier(.2, .8, .2, 1)';
      el.style.transform = '';
    }));
    el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
  }
}
let wasLeft = 0;          // how many were left at the last redraw
let checkedHere = false;  // the redraw comes from a check-off on this phone

// "Next item ↓": the first thing still to get, in store order, just below the progress line.
$('[data-next-item]').addEventListener('click', () => {
  // Items checked a moment ago haven't moved yet, so skip them (and count ones just unchecked).
  const next = document.querySelector('.sections .item:not(.got):not(.checking), .sections .item.unchecking');
  if (!next) return;
  // Unchecked items sit at the top of their section, so show the aisle's name with it.
  (next.closest('.section')?.querySelector('h3') || next).scrollIntoView({ behavior: 'smooth', block: 'start' });
  const slot = next.closest('.swipe-slot') || next;
  slot.classList.remove('next-glow');
  void slot.offsetWidth; // restart the glow
  slot.classList.add('next-glow');
});
$('[data-all-done-keep]').addEventListener('click', () => { doneDismissed = true; render(); });

// "+ Add an item" opens the little form; it stays open for adding several.
$('[data-add-open]').addEventListener('click', () => {
  const form = $('[data-add]');
  form.hidden = !form.hidden;
  $('[data-add-open]').setAttribute('aria-expanded', String(!form.hidden));
  if (!form.hidden) $('#add-item').focus();
});

// ---------- Keeping the screen on while shopping ----------
// Phones dim and lock mid-aisle; while there's something left to get, ask the browser to keep the
// screen on. Browsers that can't simply ignore this.

let wakeLock = null;
let wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  if (!('wakeLock' in navigator)) return;
  try {
    if (on && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* not allowed right now (low battery, say); the screen just dims as usual */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wantAwake) keepAwake(true); });

function sortByName(items) {
  return [...items].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function itemText(item) {
  const span = document.createElement('span');
  span.className = 'item-text';
  if (item.amountLabel) {
    const amount = document.createElement('span');
    amount.className = 'item-amount';
    amount.textContent = `${item.amountLabel} `;
    span.append(amount);
  }
  span.append(item.displayName);
  return span;
}

/** "Tacos, Lasagna ×2" under an item; each name opens a quick look at its recipe. */
function fromLine(item) {
  if (!item.from?.length) return null;
  const line = document.createElement('span');
  line.className = 'item-from';
  item.from.forEach((f, i) => {
    if (i) line.append(', ');
    const label = f.times > 1 ? `${f.title} ×${f.times}` : f.title;
    const id = recipeIds.get(f.title);
    if (!id) return line.append(label);
    const a = document.createElement('a');
    a.className = 'from-link';
    a.href = `recipe.html?id=${encodeURIComponent(id)}&from=list`;
    a.textContent = label;
    a.setAttribute('aria-label', `Quick look at the ${f.title} recipe`);
    // A plain tap shows the basics in a window, so the list stays put; Ctrl/Cmd-click opens the full card.
    a.addEventListener('click', (event) => {
      const recipe = recipesById.get(id);
      if (!recipe || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openQuickLook(recipe, { fullCardHref: a.href });
    });
    line.append(a);
  });
  return line;
}

/** One item: tap anywhere on it to put it in the cart (or back on the list). */
function itemElement(item) {
  const row = document.createElement('div');
  row.className = `item${item.state === 'got' ? ' got' : ''}`;
  // The whole line is the checkbox's label, so the words check it off too. The recipe names are
  // links, which a label leaves alone, so they still open their recipe.
  const label = document.createElement('label');
  label.className = 'item-check';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = item.state === 'got';
  // Checking shows on the spot (it fades). Nothing moves while they keep tapping; once they
  // pause, everything checked glides to the bottom together.
  box.addEventListener('change', () => {
    item.state = box.checked ? 'got' : 'need';
    if (box.checked) { checkedHere = true; checkSaved = true; }
    row.classList.toggle('checking', box.checked); // fades now; moves when the list re-sorts
    row.classList.toggle('unchecking', !box.checked);
    queueSave();
    const { left } = updateProgress();
    clearTimeout(resortTimer);
    // The last item needs no wait: there's nothing left to tap, so go straight to "All done".
    resortTimer = setTimeout(glideRender, left ? SETTLE_MS : 320);
  });
  const main = document.createElement('span');
  main.className = 'item-main';
  main.append(itemText(item));
  const from = fromLine(item);
  if (from) main.append(from);
  if (shopStore && item.state !== 'got') main.append(storeLink(item));
  label.append(box, main);
  // Computers get a "Have it" button on each item (phones swipe left instead).
  const have = document.createElement('button');
  have.type = 'button';
  have.className = 'pill have-btn';
  have.innerHTML = HOUSE_ICON;
  have.append(' Have it');
  have.setAttribute('aria-label', `Have ${item.displayName} at home`);
  have.addEventListener('click', () => {
    const before = { state: item.state, reviewed: item.reviewed };
    update(item, { state: 'have', reviewed: true });
    toast(`${capitalize(item.displayName)} moved to Already have.`, { label: 'Undo', run: () => update(item, before) });
  });
  row.append(label, have, moreButton(item));
  return swipeable(row, item, 'have');
}

// ---------- Ordering pickup or delivery: per-item search links for the chosen store (off by default) ----------

let shopStore = null;

function storeLink(item) {
  const a = document.createElement('a');
  a.className = 'store-link no-print';
  a.href = storeSearchUrl(shopStore, item.displayName);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = `Find at ${shopStore.name} ↗`;
  a.setAttribute('aria-label', `Find ${item.displayName} at ${shopStore.name} (opens the store’s site)`);
  return a;
}

async function loadShopStore() {
  if (!currentUserForTips) return;
  shopStore = storeById(await getShopStore(currentUserForTips.uid).catch(() => null));
  $('[data-store-open]').textContent = shopStore ? `Store links: ${shopStore.name}` : 'Ordering pickup or delivery?';
  if (shopStore && list) render();
}

const storeDialog = $('[data-store]');
$('[data-store-open]').addEventListener('click', () => {
  const box = $('[data-store-choices]');
  box.querySelectorAll('label').forEach((l) => l.remove());
  for (const s of STORES) {
    const label = document.createElement('label');
    label.className = 'store-choice';
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'store', value: s.id, checked: shopStore?.id === s.id });
    label.append(input, ` ${s.name}`);
    box.append(label);
  }
  $('[data-store-off]').hidden = !shopStore;
  storeDialog.showModal();
});
$('[data-store-cancel]').addEventListener('click', () => storeDialog.close());
$('[data-store-save]').addEventListener('click', async () => {
  const picked = storeDialog.querySelector('input[name=store]:checked');
  if (!picked) return toast('Choose your store first.');
  await chooseStore(picked.value);
});
$('[data-store-off]').addEventListener('click', () => chooseStore(null));
async function chooseStore(id) {
  storeDialog.close();
  shopStore = storeById(id);
  $('[data-store-open]').textContent = shopStore ? `Store links: ${shopStore.name}` : 'Ordering pickup or delivery?';
  render();
  toast(shopStore ? `Each item now has a link to find it at ${shopStore.name}.` : 'Store links are off.');
  try { await setShopStore(currentUserForTips.uid, id); } catch (error) { console.error('Store not saved', error); }
}

/** The ••• button: have it, change it, store section, always on hand, take it off. */
function moreButton(item) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'edit-btn';
  b.innerHTML = EDIT_ICON;
  b.setAttribute('aria-label', `More for ${item.displayName}`);
  b.addEventListener('click', () => openEdit(item));
  return b;
}

/** Items the guide couldn't place get one-tap section buttons. */
function otherItemElement(item) {
  const wrap = document.createElement('div');
  wrap.className = 'item-wrap';
  const row = itemElement(item);
  const chips = document.createElement('div');
  chips.className = 'quick-sections';
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', `Where does ${item.displayName} go?`);
  const ask = document.createElement('span');
  ask.className = 'item-from';
  ask.textContent = 'Where does this go?';
  chips.append(ask);
  for (const s of SECTIONS.filter((x) => x.id !== 'other')) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'sect-chip';
    chip.textContent = s.label;
    chip.addEventListener('click', () => moveItem(item, s.id));
    chips.append(chip);
  }
  wrap.append(row, chips);
  return wrap;
}

function haveElement(item) {
  const row = document.createElement('div');
  row.className = 'item';
  const main = document.createElement('div');
  main.className = 'item-main';
  const words = itemText(item);
  if (item.staple) {
    const tag = document.createElement('span');
    tag.className = 'staple-tag';
    tag.textContent = 'Always on hand';
    words.append(tag);
  }
  main.append(words);
  const from = fromLine(item);
  if (from) main.append(from);
  const need = document.createElement('button');
  need.type = 'button';
  need.className = 'pill';
  need.textContent = 'Need it';
  need.setAttribute('aria-label', `Need ${item.displayName} after all`);
  need.addEventListener('click', () => update(item, { state: 'need' }));
  row.append(main, need, moreButton(item));
  return swipeable(row, item, 'need');
}

/**
 * Swipe an item left: "Have it" (or, under Already have, "Need it") shows behind it on the right,
 * fills in past the halfway point, and letting go there moves the item, with Undo.
 */
function swipeable(row, item, to) {
  const slot = document.createElement('div');
  slot.className = 'swipe-slot';
  slot.dataset.id = item.id;
  const under = document.createElement('div');
  under.className = `swipe-under to-${to}`;
  under.setAttribute('aria-hidden', 'true');
  under.innerHTML = to === 'have' ? `${HOUSE_ICON}<span>Have it</span>` : '<span>Need it</span>';
  slot.append(under, row);

  let start = null;
  let dx = 0;
  let sideways = null;
  let ignoreClicksUntil = 0;
  const armedAt = () => row.offsetWidth * 0.4;
  // The finger lifting at the end of a swipe isn't a tap: it mustn't check the item off.
  row.addEventListener('click', (event) => {
    if (Date.now() < ignoreClicksUntil) { event.preventDefault(); event.stopPropagation(); }
  }, { capture: true });
  row.addEventListener('touchstart', (event) => {
    start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    dx = 0;
    sideways = null;
  }, { passive: true });
  row.addEventListener('touchmove', (event) => {
    if (!start) return;
    const mx = event.touches[0].clientX - start.x;
    const my = event.touches[0].clientY - start.y;
    if (sideways == null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) sideways = Math.abs(mx) > Math.abs(my) * 1.2;
    if (!sideways) return;
    event.preventDefault(); // scrolling waits while an item is being swiped
    dx = Math.min(0, mx);
    row.style.transition = 'none';
    row.style.transform = `translateX(${dx}px)`;
    slot.classList.toggle('armed', -dx > armedAt());
  }, { passive: false });
  const finish = () => {
    if (!start) return;
    start = null;
    if (!sideways) return;
    ignoreClicksUntil = Date.now() + 400;
    row.style.transition = '';
    if (-dx > armedAt()) {
      row.style.transform = 'translateX(-100%)';
      const before = { state: item.state, reviewed: item.reviewed };
      setTimeout(() => {
        update(item, to === 'have' ? { state: 'have', reviewed: true } : { state: 'need' });
        const name = capitalize(item.displayName);
        toast(to === 'have' ? `${name} moved to Already have.` : `${name} moved back to the list.`, {
          label: 'Undo', run: () => update(item, before),
        });
      }, 160);
    } else {
      row.style.transform = '';
      slot.classList.remove('armed');
    }
  };
  row.addEventListener('touchend', finish);
  row.addEventListener('touchcancel', finish);
  return slot;
}

/** Changing an item's words ("2 lb chicken" → "3 lb chicken thighs"). */
function renameItem(item, text) {
  const original = [item.amountLabel, item.displayName].filter(Boolean).join(' ');
  text = text.trim();
  if (!text || text === original) return;
  const parsed = parseIngredientLine(text) || { amountText: '', unit: '', name: text };
  const amountLabel = parsed.amountText
    ? [parsed.amountText, unitLabel(parsed.unit, parsed.amount)].filter(Boolean).join(' ')
    : '';
  const name = parsed.name || text;
  item.amountLabel = amountLabel;
  item.displayName = name;
  if (item.manual) item.name = name;
  else {
    item.amountEdited = amountLabel !== item.computedLabel;
    item.nameEdited = name !== (item.computedName ?? name);
  }
}

// ---------- Changes ----------

function update(item, changes) {
  if (changes.state === 'got') checkedHere = true;
  Object.assign(item, changes);
  render();
  queueSave();
}

async function moveItem(item, section) {
  update(item, { section, sectionMoved: true });
  const key = item.manual ? ingredientKey(item.name).key : item.key;
  if (!key) return;
  overrides[key] = section;
  try {
    await saveSectionOverride(uid, key, section);
    toast(`${capitalize(item.displayName)} will go in ${sectionLabel(section)} from now on.`);
  } catch (error) {
    console.error(error);
  }
}

$('[data-add]').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('#add-item').value.trim();
  if (!text) return;
  const parsed = parseIngredientLine(text) || { name: text, amount: null, amountText: '', unit: '' };
  const name = parsed.name || text;
  const amountLabel = parsed.amount != null
    ? [formatAmount(parsed.amount), unitLabel(parsed.unit, parsed.amount)].filter(Boolean).join(' ')
    : '';
  const id = `m-${Date.now().toString(36)}`;
  list.items.push({
    id, key: id, name, displayName: name, amountLabel, parts: [], from: [],
    section: $('#add-section').value || sectionFor(ingredientKey(name).key, name, overrides),
    state: 'need', manual: true, sectionMoved: true,
  });
  $('#add-item').value = '';
  $('#add-item').focus(); // ready for the next one
  render();
  queueSave();
  toast(`Added to ${sectionLabel(list.items[list.items.length - 1].section)}.`);
});

$('[data-share]').addEventListener('click', async () => {
  const text = listAsText(list.items.filter((i) => i.state !== 'removed'), SECTIONS);
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Grocery List', text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('List copied. Paste it into a text message or a note.');
  } catch (error) {
    if (error?.name !== 'AbortError') toast('Couldn’t share the list from this browser. Try Print instead.');
  }
});

$('[data-print]').addEventListener('click', () => window.print());

// Before printing (the Print button or Ctrl+P): compact print layout, shrunk to one page if needed.
let printForWasOpen = false;
const PAGE_HEIGHT = 10 * 96; // 11in page minus 0.5in margins top and bottom, in CSS pixels
window.addEventListener('beforeprint', () => {
  // V3b (A009): print started on a personal list (not proof that anything was printed).
  if (uid && list?.signature) listIsPersonal(uid, list.signature).then((yes) => yes && markOnce(uid, 'listPrinted'));
  const sheet = $('[data-sheet]');
  document.documentElement.classList.add('print-layout');
  // Printed lists show which recipes they're for in full.
  printForWasOpen = $('[data-for-box]').open;
  $('[data-for-box]').open = true;
  sheet.style.zoom = '';
  const height = sheet.getBoundingClientRect().height;
  if (height > PAGE_HEIGHT) sheet.style.zoom = String(Math.max(0.7, (PAGE_HEIGHT - 8) / height));
});
window.addEventListener('afterprint', () => {
  document.documentElement.classList.remove('print-layout');
  $('[data-for-box]').open = printForWasOpen;
  $('[data-sheet]').style.zoom = '';
});

$('[data-start-over]').addEventListener('click', () => {
  if (!confirm('Start the list over? Checkmarks, “have it” marks and items you added by hand will be cleared.')) return;
  list.items = list.items
    .filter((i) => !i.manual)
    .map((i) => ({ ...i, state: staples.has(i.key) ? 'have' : 'need', reviewed: false }));
  doneDismissed = false;
  restartSaved = true;
  render();
  queueSave();
});

// ---------- Edit dialog ----------

let editing = null;

function openEdit(item) {
  editing = item;
  $('[data-edit-title]').textContent = capitalize(item.displayName);
  $('[data-edit-have]').textContent = item.state === 'have' ? 'Need it after all' : 'Have it at home';
  $('#edit-text').value = [item.amountLabel, item.displayName].filter(Boolean).join(' ');
  $('#edit-section').value = item.section;
  $('[data-edit-remember]').hidden = item.manual;
  $('[data-edit-staple-wrap]').hidden = item.manual;
  $('#edit-staple').checked = staples.has(item.key);
  $('[data-edit]').showModal();
}

$('[data-edit-form]').addEventListener('submit', async (event) => {
  event.preventDefault();
  const item = editing;
  $('[data-edit]').close();
  renameItem(item, $('#edit-text').value);
  if ($('#edit-section').value !== item.section) await moveItem(item, $('#edit-section').value);
  if (!item.manual) {
    const want = $('#edit-staple').checked;
    if (want !== staples.has(item.key)) await toggleStaple(item, want);
  }
  render();
  queueSave();
});

$('[data-edit-have]').addEventListener('click', () => {
  const item = editing;
  $('[data-edit]').close();
  update(item, item.state === 'have' ? { state: 'need' } : { state: 'have', reviewed: true });
  if (item.state === 'have') toast(`${capitalize(item.displayName)} moved to Already have.`);
});

$('[data-edit-remove]').addEventListener('click', () => {
  const item = editing;
  $('[data-edit]').close();
  if (item.manual) list.items = list.items.filter((i) => i !== item);
  else item.state = 'removed';
  render();
  queueSave();
});

async function toggleStaple(item, on) {
  if (on) staples.add(item.key);
  else staples.delete(item.key);
  item.staple = on;
  if (on) item.state = 'have';
  try {
    await setStaple(uid, item.key, on);
  } catch (error) {
    console.error(error);
  }
}

// ---------- Pantry check ----------

let queue = [];
let step = 0;
let answered = []; // for the Back button

$('[data-pantry-start]').addEventListener('click', () => {
  if ($('[data-pantry-start]').dataset.action === 'see') {
    $('[data-have-box]').open = true;
    $('[data-have-box]').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  const checkable = list.items.filter((i) => !i.manual && i.state !== 'removed');
  const unchecked = checkable.filter((i) => !i.reviewed && i.state === 'need');
  // "Check again" goes through everything; otherwise just what's left.
  queue = sortForPantry(unchecked.length ? unchecked : checkable);
  step = 0;
  answered = [];
  showStep();
  $('[data-pantry]').showModal();
});

function sortForPantry(items) {
  const order = Object.fromEntries(SECTIONS.map((s, i) => [s.id, i]));
  return [...items].sort((a, b) => order[a.section] - order[b.section] || a.displayName.localeCompare(b.displayName));
}

function showStep() {
  const done = step >= queue.length;
  $('[data-pantry-step]').hidden = done;
  $('[data-pantry-done]').hidden = !done;
  $('[data-pantry-bar]').style.width = `${queue.length ? (step / queue.length) * 100 : 100}%`;
  $('[data-pantry-count]').textContent = done ? 'All done' : `${step + 1} of ${queue.length} to check`;
  $('[data-p-back]').hidden = step === 0;
  if (done) {
    const need = list.items.filter((i) => i.state === 'need' || i.state === 'got').length;
    $('[data-pantry-done-text]').textContent = `Done. ${need} item${need === 1 ? '' : 's'} left to buy.`;
    return;
  }
  const item = queue[step];
  $('[data-p-section]').textContent = sectionLabel(item.section).toUpperCase();
  $('[data-p-name]').textContent = capitalize(item.displayName);
  $('[data-p-amount]').textContent = item.amountLabel;
  $('[data-p-for]').textContent = item.from.length ? `for ${fromLabel(item.from)}` : '';
  $('[data-p-staple]').checked = staples.has(item.key);
}

async function answer(state) {
  const item = queue[step];
  answered.push({ item, state: item.state, reviewed: item.reviewed, staple: staples.has(item.key) });
  const wantStaple = $('[data-p-staple]').checked;
  if (wantStaple !== staples.has(item.key)) await toggleStaple(item, wantStaple);
  Object.assign(item, { state: wantStaple ? 'have' : state, reviewed: true });
  step += 1;
  showStep();
  render();
  queueSave();
}

$('[data-p-need]').addEventListener('click', () => answer('need'));
$('[data-p-have]').addEventListener('click', () => answer('have'));
$('[data-p-back]').addEventListener('click', async () => {
  const last = answered.pop();
  if (!last) return;
  Object.assign(last.item, { state: last.state, reviewed: last.reviewed });
  if (last.staple !== staples.has(last.item.key)) await toggleStaple(last.item, last.staple);
  step -= 1;
  showStep();
  render();
  queueSave();
});
$('[data-pantry-finish]').addEventListener('click', () => $('[data-pantry]').close());

// ---------- Saving ----------

let saveTimer;
// Lifecycle measurement (A009), after a save has gone through: a check-off that was saved (V3a),
// a restart of the list (V4), and a family member's first shared change (V5).
let checkSaved = false;
let restartSaved = false;
function afterSave() {
  if (checkSaved) {
    checkSaved = false;
    listIsPersonal(uid, list.signature).then((yes) => yes && markOnce(uid, 'listChecked'));
    noteSharedAction(uid);
  }
  if (restartSaved) {
    restartSaved = false;
    noteListGenerated(uid, list.signature, null, { restarted: true });
  }
}

function queueSave() {
  $('[data-save-status]').textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const sent = plain(list);
      const savedNow = await saveList(uid, sent, base);
      // The saved list may include check-offs from another phone; keep any change made here since.
      const shown = JSON.stringify(list.items);
      adopt(mergeLists(sent, list, savedNow));
      base = plain(savedNow);
      afterSave();
      // Redraw only if another phone changed something (a redraw would cut short a gliding item).
      if (JSON.stringify(list.items) !== shown && !busyEditing()) render();
      $('[data-save-status]').textContent = 'Saved to your account.';
    } catch (error) {
      console.error(error);
      $('[data-save-status]').textContent = 'Not saved. Check your connection; your changes will save when you’re back online.';
    }
  }, 400);
}

window.addEventListener('beforeunload', (event) => {
  if ($('[data-save-status]').textContent === 'Saving…') event.preventDefault();
});

// ---------- Helpers ----------

function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

let toastTimer;
function toast(text, action = null) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-action';
    b.textContent = action.label;
    b.addEventListener('click', () => { el.remove(); action.run(); });
    el.append(b);
  }
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), action ? 6000 : 4000);
}


// ---------- "Shopping with someone? Put them on this list." (M001) ----------
// For the box owner with a list, nobody else in the box yet and no invitation waiting.

let invite = { show: false, notices: {}, user: null, guide: false };

async function setUpInvitePrompt(user) {
  try {
    const box = await boxFor(user);
    const household = box.household;
    if (box.role !== 'owner' || (household?.members?.length || 1) > 1 || Object.keys(household?.pending || {}).length) return;
    if (!list?.items?.some((i) => i.state !== 'removed')) return;
    if (invite.guide) return; // one thing at a time: just finished the guided first list
    const notices = await getNotices(user.uid);
    const snooze = notices.invitePrompt;
    if (snooze?.forGood) return;
    const until = snooze?.until?.toMillis?.() ?? (snooze?.until ? new Date(snooze.until).getTime() : 0);
    if (until && until > Date.now()) return;
    const plan = await planFor(user).catch(() => null);
    const label = !plan?.live ? '' : plan.kind === 'trial' ? 'Included in your Plus trial.' : plan.kind === 'free' ? 'PLUS' : '';
    document.querySelectorAll('[data-invite-plan]').forEach((el) => {
      el.textContent = label === 'PLUS' ? 'Plus' : label;
      el.className = label === 'PLUS' ? 'plus-tag' : 'invite-plan';
    });
    invite = { show: true, notices, user };
    markVisitMessage();
    showInvitePrompt();
    noteInvitePrompt(uid, 'shown').catch(() => {});
  } catch (error) {
    console.warn('Invite prompt skipped', error);
  }
}

function showInvitePrompt() {
  const allDoneShowing = !$('[data-all-done]').hidden;
  $('[data-invite-prompt]').hidden = !invite.show || allDoneShowing;
  $('[data-all-done-invite]').hidden = !invite.show || !allDoneShowing;
}
// Keep the card and the "All done!" line in step as the list changes.
new MutationObserver(showInvitePrompt).observe($('[data-all-done]'), { attributes: true, attributeFilter: ['hidden'] });

document.querySelectorAll('[data-invite-open]').forEach((b) => b.addEventListener('click', async () => {
  noteInvitePrompt(uid, 'tap').catch(() => {});
  if (!(await requirePlus('family'))) return; // Free: the Plus window explains the family box
  await openFamilyDialog(invite.user);
}));

$('[data-invite-later]').addEventListener('click', async () => {
  invite.show = false;
  showInvitePrompt();
  noteInvitePrompt(uid, 'dismiss').catch(() => {});
  snoozeInvitePrompt(invite.user.uid, invite.notices.invitePrompt).catch((error) => console.error('Not saved', error));
});
