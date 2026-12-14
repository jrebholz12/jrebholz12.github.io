// The Family box window (opened from Account): who shares this box, invite people, remove or leave.

import {
  boxFor, refreshBox, inviteToFamily, cancelInvite, removeMember, leaveFamily, recipesIAdded, tidyPending, MAX_FAMILY, FamilyError,
} from '../data/family.js';
import { getProfile } from '../data/profile.js';
import { looksLikeEmail, normalEmail } from '../data/sharing.js';
import { myName } from '../data/me.js';
import { requirePlus } from './upgrade.js';

const CLOSE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

let dialog = null;
let user = null;

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'family-dialog';
  dialog.setAttribute('aria-labelledby', 'family-title');
  dialog.innerHTML = `
    <div class="dialog-head">
      <h2 id="family-title">Family box</h2>
      <button type="button" class="close-x" data-family-close aria-label="Close">${CLOSE_ICON}</button>
    </div>
    <div class="family-body">
      <p class="family-intro" data-family-intro></p>
      <ul class="family-list" data-family-list></ul>
      <form class="dialog-form family-invite" data-family-form novalidate hidden>
        <div class="stack">
          <label class="label" for="family-email">Invite by email</label>
          <input class="field" id="family-email" type="email" inputmode="email" autocomplete="off" placeholder="name@example.com">
        </div>
        <p class="family-hint">It shows up in their Cookbook. They’ll need a RebzList account with this email (free to make) and to confirm their email once.</p>
        <button class="btn" type="submit" data-family-invite>Send invitation</button>
      </form>
      <button class="btn btn-quiet" type="button" data-family-leave hidden>Leave this family box</button>
      <p class="message" data-family-message role="status"></p>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('[data-family-close]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-family-form]').addEventListener('submit', onInvite);
  dialog.querySelector('[data-family-leave]').addEventListener('click', onLeave);
}

const $ = (sel) => dialog.querySelector(sel);

export async function openFamilyDialog(signedIn) {
  user = signedIn;
  if (!dialog) build();
  message('');
  $('[data-family-list]').replaceChildren();
  $('[data-family-intro]').textContent = 'Loading…';
  $('[data-family-form]').hidden = true;
  $('[data-family-leave]').hidden = true;
  dialog.showModal();
  await render();
}

async function render() {
  refreshBox();
  const box = await boxFor(user);
  const household = box.household;
  const members = household?.members || [user.uid];
  const info = household?.memberInfo || { [user.uid]: { email: normalEmail(user.email) } };
  const pending = box.role === 'owner' && household ? await tidyPending(user, household).catch(() => []) : [];
  const { familyName } = await getProfile(box.boxUid).catch(() => ({ familyName: '' }));
  const boxName = familyName ? `the ${familyName} family box` : 'this family box';

  if (box.role === 'member') {
    $('[data-family-intro]').textContent = `You’re sharing ${boxName}: its recipes, menu and grocery list. Your own recipes are kept safe and come back if you leave.`;
  } else if (members.length > 1 || pending.length) {
    $('[data-family-intro]').textContent = 'Everyone here shares this recipe box, menu and grocery list, and sees changes right away.';
  } else {
    $('[data-family-intro]').textContent = `Share this recipe box, menu and grocery list with up to ${MAX_FAMILY - 1} other people, like your spouse or kids. Everyone sees changes right away.`;
  }

  const rows = members.map((uid) => {
    const li = document.createElement('li');
    li.className = 'family-row';
    const who = document.createElement('span');
    who.className = 'family-who';
    // Their name if they've added one in Account, with the email to tell people apart.
    who.textContent = info[uid]?.name ? `${info[uid].name} · ${info[uid].email || ''}` : info[uid]?.email || 'Family member';
    const tags = [];
    if (uid === user.uid) tags.push('you');
    if (uid === box.boxUid) tags.push('owner');
    if (tags.length) {
      const tag = document.createElement('small');
      tag.textContent = ` (${tags.join(', ')})`;
      who.append(tag);
    }
    li.append(who);
    if (box.role === 'owner' && uid !== user.uid) {
      li.append(rowButton('Remove', async () => {
        if (!confirm(`Remove ${info[uid]?.email || 'this person'} from your family box? They go back to their own recipes.`)) return;
        await act(() => removeMember(user, uid), 'Removed.');
      }));
    }
    return li;
  });
  const waiting = pending.map((email) => {
    const li = document.createElement('li');
    li.className = 'family-row pending';
    const who = document.createElement('span');
    who.className = 'family-who';
    who.textContent = email;
    const tag = document.createElement('small');
    tag.textContent = ' (invited)';
    who.append(tag);
    li.append(who, rowButton('Cancel', () => act(() => cancelInvite(user, email), 'Invitation cancelled.')));
    return li;
  });
  $('[data-family-list]').replaceChildren(...rows, ...waiting);
  // A nudge to add a name, so cards can say who added them.
  if ((members.length > 1 || pending.length) && !(await myName())) {
    const tip = document.createElement('li');
    tip.className = 'family-tip';
    tip.textContent = 'Tip: add your name in Account so cards show who added them.';
    $('[data-family-list]').append(tip);
  }
  $('[data-family-list]').hidden = members.length < 2 && !pending.length;
  $('[data-family-form]').hidden = box.role !== 'owner' || members.length + pending.length >= MAX_FAMILY;
  $('[data-family-leave]').hidden = box.role !== 'member';
}

function rowButton(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn-link';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

async function onInvite(event) {
  event.preventDefault();
  // The family box is part of Plus.
  if (!(await requirePlus('family'))) return dialog.close();
  const email = normalEmail($('#family-email').value);
  if (!looksLikeEmail(email)) return message('Enter their email address, like sam@example.com.', 'error');
  if (email === normalEmail(user.email)) return message('That’s your own email. Enter the address of the person you’re inviting.', 'error');
  const box = await boxFor(user);
  const { familyName } = await getProfile(box.boxUid).catch(() => ({ familyName: '' }));
  const from = familyName ? `The ${familyName} family` : normalEmail(user.email);
  const ok = await act(() => inviteToFamily(user, email, from), `Invitation sent to ${email}. Let them know to open RebzList.`);
  if (ok) $('#family-email').value = '';
}

async function onLeave() {
  const added = await recipesIAdded(user).catch(() => []);
  const choice = await askLeave(added.length);
  if (!choice) return;
  let copied = 0;
  const ok = await act(async () => { copied = await leaveFamily(user, { keepCopies: choice.keep }); }, 'You’ve left the family box.');
  if (ok && copied) message(`You’ve left the family box. ${copied} recipe${copied === 1 ? '' : 's'} you added ${copied === 1 ? 'is' : 'are'} now in your own box too.`, 'success');
  if (ok) setTimeout(() => location.reload(), copied ? 1800 : 900);
}

/** "Leave this family box?" with the choice to keep copies of the recipes they added. */
function askLeave(count) {
  return new Promise((resolve) => {
    const ask = document.createElement('dialog');
    ask.className = 'leave-dialog';
    ask.setAttribute('aria-labelledby', 'leave-title');
    ask.innerHTML = `
      <h2 id="leave-title">Leave this family box?</h2>
      <p>You’ll go back to your own recipes, menu and grocery list. The family keeps its recipes.</p>
      ${count ? `<label class="check-row"><input type="checkbox" data-leave-keep checked>
        <span>Keep a copy of the ${count} recipe${count === 1 ? '' : 's'} you added (they stay in the family box too)</span></label>` : ''}
      <div class="dialog-actions">
        <button class="btn btn-outline" type="button" data-leave-no>Stay</button>
        <button class="btn" type="button" data-leave-yes>Leave family box</button>
      </div>`;
    document.body.append(ask);
    const done = (value) => { ask.close(); ask.remove(); resolve(value); };
    ask.querySelector('[data-leave-no]').addEventListener('click', () => done(null));
    ask.querySelector('[data-leave-yes]').addEventListener('click', () => done({ keep: !!ask.querySelector('[data-leave-keep]')?.checked }));
    ask.addEventListener('cancel', (event) => { event.preventDefault(); done(null); });
    ask.showModal();
  });
}

async function act(fn, done) {
  dialog.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  message('');
  try {
    await fn();
    await render();
    message(done, 'success');
    return true;
  } catch (error) {
    console.error(error);
    message(error instanceof FamilyError ? error.message : 'That didn’t work just now. Check your connection and try again.', 'error');
    return false;
  } finally {
    dialog.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
}

function message(text, kind = '') {
  const el = $('[data-family-message]');
  el.textContent = text;
  el.className = `message ${kind}`.trim();
}
