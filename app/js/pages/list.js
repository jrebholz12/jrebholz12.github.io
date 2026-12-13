// Grocery List page: built from the current menu, saved to the account, checked off at the store.
//
// Item states: 'need' (default), 'got' (checked off), 'have' (already at home), 'removed' (taken off by hand).

import { initHeader, openSignIn } from '../ui/header.js';
import { onUser } from '../auth.js';
import { listRecipes } from '../data/recipes.js';
import { getMenu } from '../data/menu.js';
import { boxFor } from '../data/family.js';
import { getList, saveList, watchList, getListSettings, saveSectionOverride, setStaple } from '../data/grocery.js';
import { buildItems, mergeWithPrevious, fromLabel, listAsText, ingredientKey } from '../lib/grocery.js';
import { SECTIONS, sectionLabel, sectionFor } from '../lib/sections.js';
import { parseIngredientLine, formatAmount } from '../lib/quantity.js';
import { unitLabel } from '../lib/units.js';
import { openQuickLook } from '../ui/quickLook.js';
import { noteMade } from '../data/made.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const EDIT_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>';
const HOME_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>';

let uid = null;
let list = null;           // { items, recipes, signature }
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

onUser(async (user) => {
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
    const [recipes, menu, saved, settings] = await Promise.all([
      listRecipes(uid), getMenu(uid), getList(uid), getListSettings(uid),
    ]);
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
      list = saved;
    } else {
      list = {
        signature,
        recipes: entries.map((e) => ({ title: e.recipe.title, times: e.times })),
        items: mergeWithPrevious(buildItems(entries, overrides, [...staples]), saved?.items),
      };
      // If saving fails (say, a weak signal), still show the list; the next change saves again.
      saveList(uid, list).catch((error) => {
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
});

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
  list = { signature: remote.signature, recipes: remote.recipes || [], items: remote.items || [] };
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
  if (!hasAnything) return;

  $('[data-for]').textContent = list.recipes.length
    ? `For: ${list.recipes.map((r) => (r.times > 1 ? `${r.title} ×${r.times}` : r.title)).join(' · ')}`
    : '';

  // Sections, in store order, holding items still to buy (or already in the cart).
  const sections = $('[data-sections]');
  sections.replaceChildren(...SECTIONS.map((s) => {
    const items = sortByName(visible.filter((i) => i.section === s.id && i.state !== 'have'));
    if (!items.length) return null;
    const box = document.createElement('section');
    box.className = 'section';
    const h = document.createElement('h3');
    h.textContent = s.label;
    box.append(h, ...items.map((i) => (s.id === 'other' && !i.manual && !i.sectionMoved ? otherItemElement(i) : itemElement(i))));
    return box;
  }).filter(Boolean));
  if (!sections.children.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Nothing left to buy. Everything is in your cart or already at home.';
    sections.append(p);
  }

  // Already have
  const have = sortByName(visible.filter((i) => i.state === 'have'));
  $('[data-have-box]').hidden = !have.length;
  $('[data-have-count]').textContent = `${have.length} item${have.length === 1 ? '' : 's'} · not printed or sent`;
  $('[data-have-list]').replaceChildren(...have.map(haveElement));

  // Pantry check strip
  const checkable = visible.filter((i) => !i.manual);
  const done = checkable.filter((i) => i.reviewed || i.state !== 'need').length;
  $('[data-pantry-strip]').hidden = !checkable.length;
  $('[data-pantry-text]').textContent = done >= checkable.length
    ? 'All checked. You’re ready to shop.'
    : null;
  if (done < checkable.length) {
    // "Need" and "Have" in bold: the two buttons the check asks for.
    const bold = (word) => Object.assign(document.createElement('strong'), { textContent: word });
    $('[data-pantry-text]').replaceChildren(
      'Check the cupboard: tap ', bold('Need'), ' or ', bold('Have'), ` for each item. ${done} of ${checkable.length} done.`,
    );
  }
  $('[data-pantry-start]').textContent = done >= checkable.length ? 'Check again' : done ? 'Keep checking' : 'Start pantry check';
}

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

/** "Tacos, Lasagna ×2" under an item; each name opens its recipe card. */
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

function itemElement(item) {
  const row = document.createElement('div');
  row.className = `item${item.state === 'got' ? ' got' : ''}`;

  // The checkbox marks it in the cart; tapping the words opens the editor (amount, section…).
  const label = document.createElement('label');
  label.className = 'item-box';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = item.state === 'got';
  box.setAttribute('aria-label', `In the cart: ${item.displayName}`);
  box.addEventListener('change', () => update(item, { state: box.checked ? 'got' : 'need' }));
  label.append(box);

  const have = document.createElement('button');
  have.type = 'button';
  have.className = 'pill';
  have.innerHTML = HOME_ICON;
  have.append(' Have it');
  have.setAttribute('aria-label', `Have ${item.displayName} at home`);
  have.addEventListener('click', () => update(item, { state: 'have', reviewed: true }));

  row.append(label, editableText(item), have, moreButton(item));
  return row;
}

/** Tapping an item's words turns them into a text box: type the change, press Enter. */
function editableText(item) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'item-open';
  button.setAttribute('aria-label', `Change ${item.displayName}`);
  button.append(itemText(item));
  button.addEventListener('click', () => startInlineEdit(item, button));
  // The recipe names sit outside the button, so tapping one opens the card instead of editing.
  const main = document.createElement('div');
  main.className = 'item-main';
  main.append(button);
  const from = fromLine(item);
  if (from) main.append(from);
  return main;
}

function startInlineEdit(item, button) {
  const original = [item.amountLabel, item.displayName].filter(Boolean).join(' ');
  const input = document.createElement('input');
  input.className = 'field inline-edit';
  input.value = original;
  input.setAttribute('aria-label', `Change ${item.displayName}. Press Enter to save, Escape to cancel.`);
  button.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    const text = input.value.trim();
    if (save && text && text !== original) {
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
      queueSave();
    }
    render();
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    if (event.key === 'Escape') { event.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

/** The "more" button: store section, always on hand, take it off the list. */
function moreButton(item) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'edit-btn';
  b.innerHTML = EDIT_ICON;
  b.setAttribute('aria-label', `More options for ${item.displayName}`);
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
  const text = editableText(item);
  if (item.staple) {
    const tag = document.createElement('span');
    tag.className = 'staple-tag';
    tag.textContent = 'Always on hand';
    const words = text.querySelector('.item-text');
    words.insertBefore(tag, words.querySelector('.item-from'));
  }
  const need = document.createElement('button');
  need.type = 'button';
  need.className = 'pill';
  need.textContent = 'Need it';
  need.setAttribute('aria-label', `Need ${item.displayName} after all`);
  need.addEventListener('click', () => update(item, { state: 'need' }));
  row.append(text, need, moreButton(item));
  return row;
}

// ---------- Changes ----------

function update(item, changes) {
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
  render();
  queueSave();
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
const PAGE_HEIGHT = 10 * 96; // 11in page minus 0.5in margins top and bottom, in CSS pixels
window.addEventListener('beforeprint', () => {
  const sheet = $('[data-sheet]');
  document.documentElement.classList.add('print-layout');
  sheet.style.zoom = '';
  const height = sheet.getBoundingClientRect().height;
  if (height > PAGE_HEIGHT) sheet.style.zoom = String(Math.max(0.7, (PAGE_HEIGHT - 8) / height));
});
window.addEventListener('afterprint', () => {
  document.documentElement.classList.remove('print-layout');
  $('[data-sheet]').style.zoom = '';
});

$('[data-start-over]').addEventListener('click', () => {
  if (!confirm('Start the list over? Checkmarks, “have it” marks and items you added by hand will be cleared.')) return;
  list.items = list.items
    .filter((i) => !i.manual)
    .map((i) => ({ ...i, state: staples.has(i.key) ? 'have' : 'need', reviewed: false }));
  render();
  queueSave();
});

// ---------- Edit dialog ----------

let editing = null;

function openEdit(item) {
  editing = item;
  $('[data-edit-title]').textContent = capitalize(item.displayName);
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
  if ($('#edit-section').value !== item.section) await moveItem(item, $('#edit-section').value);
  if (!item.manual) {
    const want = $('#edit-staple').checked;
    if (want !== staples.has(item.key)) await toggleStaple(item, want);
  }
  render();
  queueSave();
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
function queueSave() {
  $('[data-save-status]').textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await saveList(uid, list);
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
function toast(text) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 4000);
}
