// Recipe card page: read a recipe, add it to the menu, print it.

import { initHeader, openSignIn, openSignUp } from '../ui/header.js';
import { onUser } from '../auth.js';
import { getProfile } from '../data/profile.js';
import { boxFor } from '../data/family.js';
import { canAddRecipe } from '../data/plan.js';
import { openUpgrade } from '../ui/upgrade.js';
import { sendRecipe, looksLikeEmail, normalEmail } from '../data/sharing.js';
import { shareRecipe, unshareRecipe, shareLink, getSharedRecipe, saveSharedRecipe, removeSharedPage } from '../data/publicRecipes.js';
import { getMade, madeLabel } from '../data/made.js';
import { getRatings, setRating, ratingFor } from '../data/ratings.js';
import { getRecipe, safeUrl, deleteRecipe } from '../data/recipes.js';
import { getMenu, saveMenu } from '../data/menu.js';
import { samplePhotoFor } from '../data/samples.js';
import { parseAmount } from '../lib/quantity.js';
import { unitLabel } from '../lib/units.js';

initHeader();

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);

// Opened from a recipe name on the grocery list (or the Recipe Box): the back link returns there.
const backTo = { list: ['list.html', '← Back to the grocery list'], box: ['box.html', '← Back to the recipe box'] }[params.get('from')];
if (backTo) {
  const back = document.querySelector('[data-back]');
  back.textContent = backTo[1];
  back.href = backTo[0];
  back.addEventListener('click', (event) => {
    // Going back keeps the list exactly where it was scrolled.
    if (document.referrer && new URL(document.referrer).pathname.endsWith(`/${backTo[0]}`) && history.length > 1) {
      event.preventDefault();
      history.back();
    }
  });
}
const id = params.get('id');
const shareId = params.get('share'); // opened from a share link: anyone can view, signed in or not

let uid = null;
let user = null;
let recipe = null;
let menu = [];
let inFamily = false;     // several people share this box: show who added the card
let made = {};             // how often each recipe has been made (on a grocery list)
let ratings = {};          // everyone's stars: { recipeId: { uid: 1-5 } }
let sharedPage = null;     // the shared copy, when opened from a link
let saveAfterSignIn = false;

$('[data-sign-in]').addEventListener('click', openSignIn);

onUser(async (signedIn) => {
  user = signedIn;
  const box = user ? await boxFor(user) : null;
  uid = box?.boxUid ?? null; // in a family box, the shared box
  inFamily = (box?.household?.members?.length || 0) > 1;
  if (shareId) return openShared();
  $('[data-loading]').hidden = true;
  if (!user) return showMessage('Recipe card', 'Sign in to see this recipe.', true);
  if (!id) return showMessage('No recipe picked', 'Go back to the cookbook and choose a recipe.');
  try {
    [recipe, menu, made, ratings] = await Promise.all([getRecipe(uid, id), getMenu(uid), getMade(uid).catch(() => ({})), getRatings(uid).catch(() => ({}))]);
  } catch (error) {
    console.error(error);
    return showMessage('Couldn’t open this recipe', 'Check your connection and reload the page.');
  }
  if (!recipe) return showMessage('Recipe not found', 'It may have been deleted. Go back to the cookbook to pick another.');
  render();
  // Opened from the Recipe Box's press-and-hold menu: go straight to sharing.
  if (params.get('open') === 'share') $('[data-send-open]').click();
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
    img.referrerPolicy = 'no-referrer'; // some recipe sites block their pictures on other sites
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
  if (inFamily && !sharedPage && recipe.addedBy?.name) bits.push(document.createTextNode(`added by ${recipe.addedBy.name}`));
  const madeText = sharedPage ? '' : madeLabel(made?.[recipe.id]);
  if (madeText) bits.push(document.createTextNode(madeText.replace(/^M/, 'm')));
  bits.forEach((b, i) => meta.append(...(i ? [' · ', b] : [b])));

  if (sharedPage) {
    renderSharedBits();
  } else {
    $('[data-edit]').href = `box.html?id=${encodeURIComponent(recipe.id)}`;
    $('[data-delete-recipe]').hidden = !uid || !recipe.id;
  }

  // Directions, numbered
  const steps = Array.isArray(recipe.directions) ? recipe.directions.filter(Boolean) : [];
  $('[data-directions-wrap]').hidden = !steps.length;
  $('[data-directions]').replaceChildren(...steps.map((step) => {
    const li = document.createElement('li');
    li.textContent = step;
    return li;
  }));
  // A share link of a card filled in from a website: the steps live on the original page.
  const original = safeUrl(recipe.sourceUrl);
  const pointer = $('[data-directions-original]');
  pointer.hidden = !(sharedPage && !steps.length && recipe.importedFrom && original);
  if (!pointer.hidden) {
    $('[data-directions-wrap]').hidden = false;
    const a = pointer.querySelector('a');
    a.href = original;
    a.textContent = `the original recipe on ${recipe.importedFrom}`;
  }

  // Notes
  $('[data-notes-wrap]').hidden = !recipe.notes;
  $('[data-notes]').textContent = recipe.notes || '';

  renderAmounts();
  if (!sharedPage) renderMenuControl();
  renderRating();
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

// ---------- Stars: tap to rate 1 to 5, tap your rating again to clear it ----------

function renderRating() {
  const box = $('[data-rating]');
  box.hidden = !!sharedPage || !user;
  if (box.hidden) return;
  const { avg, count, mine } = ratingFor(ratings, recipe.id, user.uid);
  const stars = document.createElement('div');
  stars.className = 'stars';
  stars.setAttribute('role', 'group');
  stars.setAttribute('aria-label', inFamily ? 'Your rating' : 'Rating');
  for (let n = 1; n <= 5; n += 1) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'star';
    b.textContent = n <= mine ? '★' : '☆';
    b.classList.toggle('on', n <= mine);
    b.setAttribute('aria-pressed', String(n === mine));
    b.setAttribute('aria-label', `${n} star${n === 1 ? '' : 's'}`);
    b.addEventListener('click', () => rate(n === mine ? 0 : n));
    stars.append(b);
  }
  const note = document.createElement('span');
  note.className = 'rating-note';
  if (inFamily && count > (mine ? 1 : 0)) { // someone else in the family has rated it
    const shown = Math.round(avg * 10) / 10;
    note.textContent = `${mine ? 'Your stars' : 'Tap to rate'} · family ${Number.isInteger(shown) ? shown : shown.toFixed(1)}★ from ${count} ${count === 1 ? 'person' : 'people'}`;
  } else {
    note.textContent = mine ? 'Tap your stars again to clear' : 'Tap to rate';
  }
  box.replaceChildren(stars, note);
}

async function rate(stars) {
  const before = ratings[recipe.id]?.[user.uid] || 0;
  ratings = { ...ratings, [recipe.id]: { ...(ratings[recipe.id] || {}), [user.uid]: stars } };
  if (!stars) delete ratings[recipe.id][user.uid];
  renderRating();
  try { sessionStorage.setItem('rebzlist.ratingChanged', '1'); } catch { /* ignore */ } // the Cookbook reloads its stars
  try {
    await setRating(uid, recipe.id, user.uid, stars);
  } catch (error) {
    console.error(error);
    ratings[recipe.id][user.uid] = before;
    if (!before) delete ratings[recipe.id][user.uid];
    renderRating();
  }
}

function renderMenuControl() {
  const box = $('[data-menu-control]');
  const entry = menu.find((m) => m.recipeId === recipe.id);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-btn';
  button.setAttribute('aria-pressed', String(!!entry));
  button.textContent = entry ? (entry.times > 1 ? `✓ On the menu ×${entry.times}` : '✓ On the menu') : 'Add to menu';
  button.setAttribute('aria-label', entry ? `Remove ${recipe.title} from the menu` : `Add ${recipe.title} to the menu`);
  button.addEventListener('click', () => setTimes(entry ? 0 : 1));
  box.replaceChildren(button);
  // A short confirmation under the buttons, with a way back to keep picking.
  const note = $('[data-menu-note]');
  note.hidden = !menuNote;
  if (!menuNote) return;
  const back = Object.assign(document.createElement('a'), { href: './', textContent: 'Back to the cookbook' });
  const text = {
    added: 'Added to your menu. ',
    removed: 'Taken off the menu. ',
    failed: 'The menu couldn’t be updated just now. Check your connection and try again. ',
  }[menuNote];
  note.className = `menu-note${menuNote === 'failed' ? ' error' : ''}`;
  note.replaceChildren(text, ...(menuNote === 'failed' ? [] : [back]));

}

// Adding stays on this card: the button turns into "✓ On the menu" with a note and a way back.
// (Jumping straight back to the Cookbook showed a frozen copy of it on iPhones, without the new item.)
const MENU_CHANGED_KEY = 'rebzlist.menuChanged';
let menuNote = '';
async function setTimes(times) {
  const before = menu.map((m) => ({ ...m }));
  const entry = menu.find((m) => m.recipeId === recipe.id);
  if (times <= 0) menu = menu.filter((m) => m.recipeId !== recipe.id);
  else if (entry) entry.times = times;
  else menu.push({ recipeId: recipe.id, times });
  menuNote = times > 0 ? 'added' : 'removed';
  renderMenuControl();
  try {
    await saveMenu(uid, menu);
    // Tells the Cookbook to show the latest menu when you go back to it.
    try { sessionStorage.setItem(MENU_CHANGED_KEY, String(Date.now())); } catch { /* ignore */ }
  } catch (error) {
    console.error(error);
    menu = before;
    menuNote = 'failed';
    renderMenuControl();
  }
}


// ---------- Send to someone ----------

const RECENT_KEY = 'rebzlist.sendRecent';
const FROM_KEY = 'rebzlist.sendFrom';
const sendDialog = $('[data-send]');
const sendForm = $('[data-send-form]');
const remember = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };

$('[data-send-open]').addEventListener('click', () => {
  if (!recipe || !user) return;
  $('[data-share-what]').textContent = recipe.title;
  showStep('choose');
  sendDialog.showModal();
});

function showStep(step) {
  $('[data-share-choose]').hidden = step !== 'choose';
  $('[data-link-panel]').hidden = step !== 'link';
  sendForm.hidden = step !== 'send';
  $('[data-send-done]').hidden = step !== 'done';
  $('[data-share-heading]').textContent = { choose: 'Share this recipe', link: 'Share a link', send: 'Send to someone', done: 'Sent!' }[step];
}
sendDialog.querySelectorAll('[data-share-back]').forEach((b) => b.addEventListener('click', () => showStep('choose')));
$('[data-choose-send]').addEventListener('click', () => openSendForm());
$('[data-choose-link]').addEventListener('click', () => openLinkPanel());

async function fromNameGuess() {
  let from = remember(FROM_KEY, '');
  if (!from) {
    const { familyName } = await getProfile(uid).catch(() => ({}));
    from = familyName ? `The ${familyName} family` : '';
  }
  return from;
}

// ----- Share a link -----

function openLinkPanel() {
  $('[data-link-what]').textContent = recipe.title;
  linkMessage('');
  renderLinkState();
  showStep('link');
}

function renderLinkState() {
  const on = !!recipe.shareId;
  $('[data-link-off]').hidden = on;
  $('[data-link-on]').hidden = !on;
  if (on) $('[data-link-url]').value = shareLink(recipe.shareId);
  $('[data-link-share]').hidden = !navigator.share;
}

$('[data-link-make]').addEventListener('click', async () => {
  const button = $('[data-link-make]');
  button.disabled = true;
  linkMessage('Making the link…');
  try {
    recipe.shareId = await shareRecipe(uid, recipe, await fromNameGuess());
    linkMessage('');
    renderLinkState();
    $('[data-link-url]').select();
  } catch (error) {
    console.error(error);
    linkMessage('The link couldn’t be made just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});

$('[data-link-copy]').addEventListener('click', async () => {
  const url = $('[data-link-url]').value;
  try {
    await navigator.clipboard.writeText(url);
    linkMessage('Link copied. Paste it into a text or email.', 'success');
  } catch {
    $('[data-link-url]').select();
    linkMessage('Press Ctrl+C (or ⌘C) to copy the selected link.');
  }
});

$('[data-link-share]').addEventListener('click', async () => {
  try {
    await navigator.share({ title: recipe.title, text: `Here’s my recipe for ${recipe.title}`, url: $('[data-link-url]').value });
  } catch { /* closed the share sheet */ }
});

$('[data-link-stop]').addEventListener('click', async () => {
  try {
    await unshareRecipe(uid, recipe);
    recipe.shareId = '';
    renderLinkState();
    linkMessage('Link turned off. Anyone who opens the old link sees that it isn’t shared anymore.', 'success');
  } catch (error) {
    console.error(error);
    linkMessage('Couldn’t turn the link off just now. Try again.', 'error');
  }
});

function linkMessage(text, kind = '') {
  const el = $('[data-link-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}

// ----- Send to someone -----

async function openSendForm() {
  $('[data-send-what]').textContent = recipe.title;
  $('#send-recent').replaceChildren(...remember(RECENT_KEY, []).map((e) => new Option(e)));
  $('#send-note').value = '';
  sendMessage('');
  showStep('send');
  $('#send-from').value = await fromNameGuess();
  $('#send-to').focus();
}

sendDialog.querySelectorAll('[data-send-close]').forEach((b) => b.addEventListener('click', () => sendDialog.close()));
$('[data-send-again]').addEventListener('click', () => {
  $('#send-to').value = '';
  showStep('send');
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
    await sendRecipe(user, uid, recipe, { toEmail: to, fromName, note: $('#send-note').value });
    store(FROM_KEY, fromName);
    store(RECENT_KEY, [to, ...remember(RECENT_KEY, []).filter((e) => e !== to)].slice(0, 8));
    $('[data-send-done-text]').textContent = `Sent “${recipe.title}” to ${to}.`;
    showStep('done');
  } catch (error) {
    console.error(error);
    sendMessage('It couldn’t be sent just now. Check your connection and try again.', 'error');
  } finally {
    button.disabled = false;
  }
});


function sendMessage(text, kind = '', focus = '') {
  const el = $('[data-send-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
  if (focus) $(focus).focus();
}

// ---------- Opened from a share link ----------

async function openShared() {
  if (!sharedPage) {
    try {
      sharedPage = await getSharedRecipe(shareId);
    } catch (error) {
      console.error(error);
      $('[data-loading]').hidden = true;
      return showMessage('Couldn’t open this recipe', 'Check your connection and reload the page.');
    }
    $('[data-loading]').hidden = true;
    if (!sharedPage) {
      showMessage('This recipe isn’t shared anymore', 'The person who shared it turned the link off. Ask them to send it again.');
      $('[data-back]').textContent = '← About RebzList';
      $('[data-back]').href = '../';
      return;
    }
    recipe = { ...sharedPage.recipe, id: null };
    render();
  } else {
    renderSharedBits();
  }
  if (user && saveAfterSignIn) {
    saveAfterSignIn = false;
    saveShared();
  }
}

function renderSharedBits() {
  const own = user && uid === sharedPage.ownerUid;
  $('[data-edit]').hidden = true;
  $('[data-menu-control]').hidden = true;
  $('[data-send-open]').hidden = true;
  $('[data-shared-save]').hidden = own;
  $('[data-shared-promo]').hidden = !!user;
  const back = $('[data-back]');
  back.textContent = user ? '← Your cookbook' : '← About RebzList';
  back.href = user ? './' : '../';
  const banner = $('[data-shared-banner]');
  banner.hidden = false;
  banner.replaceChildren();
  if (own) {
    banner.append('This is the page people see when you share this recipe’s link.');
  } else {
    banner.append('A recipe shared by ');
    const who = document.createElement('strong');
    who.textContent = sharedPage.fromName || 'a RebzList family';
    banner.append(who, ' from their RebzList recipe box.');
  }
}

$('[data-shared-save]').addEventListener('click', () => {
  if (!user) {
    saveAfterSignIn = true;
    return openSignUp();
  }
  saveShared();
});
$('[data-shared-signup]').addEventListener('click', () => {
  saveAfterSignIn = true;
  openSignUp();
});

async function saveShared() {
  if (!(await canAddRecipe(user))) return openUpgrade('recipes');
  const button = $('[data-shared-save]');
  button.disabled = true;
  try {
    const newId = await saveSharedRecipe(uid, sharedPage);
    const banner = $('[data-shared-banner]');
    banner.replaceChildren();
    banner.classList.add('shared-done');
    banner.append(`Saved “${recipe.title}” to your box. `);
    const open = document.createElement('a');
    open.href = `recipe.html?id=${encodeURIComponent(newId)}`;
    open.textContent = 'Open your copy';
    banner.append(open);
    button.hidden = true;
    banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (error) {
    console.error(error);
    button.disabled = false;
    $('[data-shared-banner]').textContent = 'Couldn’t save it just now. Check your connection and try again.';
  }
}

// ---------- Delete (moves the card to Recently deleted in the Recipe Box) ----------

const confirmBox = $('[data-confirm]');
$('[data-delete-recipe]').addEventListener('click', () => {
  if (!recipe?.id || sharedPage) return;
  $('[data-confirm-text]').textContent = `“${recipe.title || 'This recipe'}” moves to Recently deleted in your Recipe Box, where it can be restored for 30 days.`;
  $('[data-confirm-message]').textContent = '';
  $('[data-confirm-yes]').disabled = false;
  confirmBox.showModal();
});
$('[data-confirm-no]').addEventListener('click', () => confirmBox.close());
$('[data-confirm-yes]').addEventListener('click', async () => {
  const yes = $('[data-confirm-yes]');
  yes.disabled = true;
  try {
    await deleteRecipe(uid, recipe.id);
    // Its share link stops working, as when deleting from the Recipe Box.
    if (recipe.shareId) removeSharedPage(recipe.shareId).catch((error) => console.error('Shared page not removed', error));
    location.href = $('[data-back]').getAttribute('href') || './';
  } catch (error) {
    console.error(error);
    yes.disabled = false;
    $('[data-confirm-message]').textContent = 'Couldn’t delete just now. Try again.';
  }
});
