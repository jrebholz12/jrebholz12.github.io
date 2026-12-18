// RebzList's emails: words and layout. Each builder returns { subject, html, text }.
// Anything a person typed (names, titles, notes) is escaped before it goes into the HTML.

const APP_URL = 'https://rebzlist.com/app/';
const SITE_URL = 'https://rebzlist.com/';

const COLORS = {
  paper: '#EFE5CF', card: '#FFFDF7', ink: '#2B2522', soft: '#6B5E55', accent: '#B5462F', line: '#E3D6BC',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** One line, trimmed and capped, for subjects and names. */
function oneLine(value, max = 80) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** The shared look: a recipe card on a cream table, a big button, and the sign-off. */
function layout({ preheader, heading, paragraphs, button, after = [], footnote, signoff = null }) {
  const p = (html) => `<p style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${COLORS.ink};">${html}</p>`;
  const btn = button
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 24px;"><tr><td style="border-radius:999px;background:${COLORS.accent};">
         <a href="${escapeHtml(button.url)}" style="display:inline-block;padding:14px 28px;font-family:Georgia,'Times New Roman',serif;font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(button.label)}</a>
       </td></tr></table>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:${COLORS.paper};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${COLORS.paper};"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;font-family:Georgia,'Times New Roman',serif;">
    <tr><td style="padding:0 4px 14px;font-size:14px;letter-spacing:2px;text-transform:uppercase;color:${COLORS.soft};">RebzList</td></tr>
    <tr><td style="background:${COLORS.card};border-top:4px solid ${COLORS.accent};border-radius:8px;padding:32px 32px 24px;">
      <h1 style="margin:0 0 20px;font-size:28px;line-height:1.25;color:${COLORS.ink};font-weight:bold;">${escapeHtml(heading)}</h1>
      ${paragraphs.map(p).join('\n')}
      ${btn}
      ${after.map(p).join('\n')}
      <p style="margin:24px 0 0;font-size:17px;line-height:1.5;color:${COLORS.ink};">${signoff ?? 'Happy cooking,<br><em>The RebzList Team</em>'}</p>
    </td></tr>
    <tr><td style="padding:16px 8px;font-size:13px;line-height:1.5;color:${COLORS.soft};">
      ${footnote ? `${footnote}<br>` : ''}
      RebzList: your family recipe box, menu and grocery list. <a href="${SITE_URL}" style="color:${COLORS.soft};">rebzlist.com</a>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** The plain-text twin of each email, for mail apps that don't show HTML. */
function plain(lines, signoff = 'Happy cooking,\nThe RebzList Team') {
  return `${lines.filter((l) => l !== null).join('\n\n')}\n\n${signoff}\nrebzlist.com\n`;
}

// ---------- The emails ----------

function welcome({ confirmLink }) {
  return {
    subject: 'Welcome to RebzList! Your recipe box is ready',
    html: layout({
      preheader: 'Pull up a chair. Your recipe box is set up and waiting.',
      heading: 'Welcome to the family table!',
      paragraphs: [
        'We’re so glad you’re here. Your RebzList recipe box is set up and waiting for its first recipe card.',
        'Here’s how to get cooking:',
        '<strong>1.</strong> Add a few favorites. Snap a photo of Grandma’s handwritten card while you’re at it.<br><strong>2.</strong> Pick this week’s dinners for your menu.<br><strong>3.</strong> Let RebzList write your grocery list, sorted by store aisle.',
        '<strong>One quick thing:</strong> confirm your email so family and friends can send you their best recipes.',
      ],
      button: { label: 'Confirm my email', url: confirmLink },
      footnote: 'Didn’t sign up for RebzList? No worries. Just ignore this email.',
    }),
    text: plain([
      'Welcome to the family table!',
      'We’re so glad you’re here. Your RebzList recipe box is set up and waiting for its first recipe card.',
      'Here’s how to get cooking:\n1. Add a few favorites. Snap a photo of Grandma’s handwritten card while you’re at it.\n2. Pick this week’s dinners for your menu.\n3. Let RebzList write your grocery list, sorted by store aisle.',
      `One quick thing: confirm your email so family and friends can send you their best recipes:\n${confirmLink}`,
      'Didn’t sign up for RebzList? No worries. Just ignore this email.',
    ]),
  };
}

function confirmEmail({ link }) {
  return {
    subject: 'One quick click and your recipe box is ready',
    html: layout({
      preheader: 'Confirm your email so family can send you recipes.',
      heading: 'Something good is cooking',
      paragraphs: [
        'Click below to confirm this is your email, so family and friends can send their favorite recipes straight to your RebzList box.',
      ],
      button: { label: 'Confirm my email', url: link },
      footnote: 'Didn’t sign up for RebzList? No worries. Just ignore this email and nothing will happen.',
    }),
    text: plain([
      'Something good is cooking!',
      `Click the link below to confirm this is your email, so family and friends can send their favorite recipes straight to your RebzList box:\n${link}`,
      'Didn’t sign up for RebzList? No worries. Just ignore this email and nothing will happen.',
    ]),
  };
}

function passwordReset({ link }) {
  return {
    subject: 'Reset your RebzList password',
    html: layout({
      preheader: 'Let’s get you back in the kitchen.',
      heading: 'Let’s get you back in the kitchen',
      paragraphs: [
        'Forgot your password? It happens to the best of us, usually right when the oven timer goes off.',
        'Tap below to choose a new one. The link works for one hour.',
      ],
      button: { label: 'Choose a new password', url: link },
      footnote: 'Didn’t ask to reset your password? Ignore this email and your password stays the same.',
    }),
    text: plain([
      'Let’s get you back in the kitchen.',
      'Forgot your password? It happens to the best of us, usually right when the oven timer goes off.',
      `Choose a new one here (the link works for one hour):\n${link}`,
      'Didn’t ask to reset your password? Ignore this email and your password stays the same.',
    ]),
  };
}

function recipeSent({ fromName, title, note, hasAccount }) {
  const from = oneLine(fromName, 60) || 'Someone';
  const dish = oneLine(title, 100) || 'a recipe';
  const noteText = oneLine(note, 300);
  const where = hasAccount
    ? 'It’s waiting in your Cookbook under “Sent to you.” Have a look, then save a copy to your own recipe box.'
    : 'To see it, create a free RebzList account with this email address. The recipe will be waiting for you in your new Cookbook.';
  return {
    subject: `${from} sent you a recipe: ${dish}`,
    html: layout({
      preheader: `${from} thought you’d love ${dish}.`,
      heading: 'A recipe just for you',
      paragraphs: [
        `<strong>${escapeHtml(from)}</strong> sent you their recipe for <strong><em>${escapeHtml(dish)}</em></strong>.`,
        ...(noteText ? [`<span style="display:block;padding:12px 16px;border-left:3px solid ${COLORS.accent};background:${COLORS.paper};font-style:italic;">“${escapeHtml(noteText)}”</span>`] : []),
        where,
      ],
      button: { label: hasAccount ? 'Open my Cookbook' : 'Get the recipe', url: hasAccount ? APP_URL : `${APP_URL}?signup` },
      footnote: 'You’re getting this because someone entered your email address on RebzList to share a recipe.',
    }),
    text: plain([
      `${from} sent you their recipe for ${dish}.`,
      noteText ? `“${noteText}”` : null,
      where,
      hasAccount ? APP_URL : `${APP_URL}?signup`,
      'You’re getting this because someone entered your email address on RebzList to share a recipe.',
    ]),
  };
}

function recipesSent({ fromName, titles, note, hasAccount }) {
  const from = oneLine(fromName, 60) || 'Someone';
  const names = (titles || []).map((t) => oneLine(t, 100) || 'A recipe').slice(0, 30);
  const count = names.length;
  const noteText = oneLine(note, 300);
  const where = hasAccount
    ? 'They’re waiting in your Cookbook under “Sent to you.” Have a look, then save the ones you want to your own recipe box.'
    : 'To see them, create a free RebzList account with this email address. The recipes will be waiting for you in your new Cookbook.';
  // Long sends list the first few names, then how many more.
  const SHOW = 8;
  const shown = count > SHOW + 1 ? names.slice(0, SHOW) : names;
  const more = count - shown.length;
  const list = `<span style="display:block;margin:0;padding:0 0 0 18px;">${shown.map((n) => `&bull; <em>${escapeHtml(n)}</em>`).join('<br>')}${more ? `<br>…and ${more} more` : ''}</span>`;
  return {
    subject: `${from} sent you ${count} recipes`,
    html: layout({
      preheader: `${from} shared ${count} recipes with you.`,
      heading: 'Recipes just for you',
      paragraphs: [
        `<strong>${escapeHtml(from)}</strong> sent you ${count} recipes:`,
        list,
        ...(noteText ? [`<span style="display:block;padding:12px 16px;border-left:3px solid ${COLORS.accent};background:${COLORS.paper};font-style:italic;">“${escapeHtml(noteText)}”</span>`] : []),
        where,
      ],
      button: { label: hasAccount ? 'Open my Cookbook' : 'Get the recipes', url: hasAccount ? APP_URL : `${APP_URL}?signup` },
      footnote: 'You’re getting this because someone entered your email address on RebzList to share recipes.',
    }),
    text: plain([
      `${from} sent you ${count} recipes:`,
      shown.map((n) => `- ${n}`).join('\n') + (more ? `\n…and ${more} more` : ''),
      noteText ? `“${noteText}”` : null,
      where,
      hasAccount ? APP_URL : `${APP_URL}?signup`,
      'You’re getting this because someone entered your email address on RebzList to share recipes.',
    ]),
  };
}

function familyInvite({ fromName, hasAccount }) {
  const from = oneLine(fromName, 60) || 'A family';
  const next = hasAccount
    ? 'Open RebzList and you’ll find the invitation at the top of your Cookbook. You can even bring your own recipes along.'
    : 'Create a free RebzList account with this email address, and the invitation will be waiting at the top of your Cookbook.';
  return {
    subject: `${from} invited you to share their recipe box`,
    html: layout({
      preheader: 'One recipe box, one menu, one grocery list for the whole family.',
      heading: 'Pull up a chair!',
      paragraphs: [
        `<strong>${escapeHtml(from)}</strong> invited you to share their RebzList family box: the same recipes, the same weekly menu, and one grocery list that checks off on everyone’s phone at the store.`,
        next,
      ],
      button: { label: hasAccount ? 'See the invitation' : 'Join the family box', url: hasAccount ? APP_URL : `${APP_URL}?signup` },
      footnote: 'You’re getting this because someone entered your email address on RebzList to invite you.',
    }),
    text: plain([
      `${from} invited you to share their RebzList family box: the same recipes, the same weekly menu, and one grocery list that checks off on everyone’s phone at the store.`,
      next,
      hasAccount ? APP_URL : `${APP_URL}?signup`,
      'You’re getting this because someone entered your email address on RebzList to invite you.',
    ]),
  };
}

// ---------- First-week emails (M001; opted-in people only). Copy: M001-decisions-and-email-copy.md ----------

const greet = (firstName) => `Hi ${oneLine(firstName, 40) || 'there'},`;
// Postal address required in marketing email (CAN-SPAM). Not chosen yet: until it is, the daily
// job sends nothing (see firstWeek.js) and test copies show a placeholder.
const POSTAL = '1121 Worthington Woods Blvd, PMB 6324, Columbus, OH 43085';
const postalLine = () => POSTAL ? `RebzList LLC, ${POSTAL}` : '[Postal address goes here]';
const why = (unsubUrl) => `You’re getting this because you asked for RebzList tips. <a href="${escapeHtml(unsubUrl)}" style="color:${COLORS.soft};">Unsubscribe</a><br>${escapeHtml(postalLine())}`;
const whyText = (unsubUrl) => `You’re getting this because you asked for RebzList tips. Unsubscribe: ${unsubUrl}\n${postalLine()}`;
const SIGN_JUSTIN = '— Justin';

function firstListEmail({ firstName, unsubUrl }) {
  return {
    subject: 'Your first grocery list takes about a minute',
    html: layout({
      preheader: 'Two recipes in, one list out.',
      heading: 'Your first grocery list takes about a minute',
      paragraphs: [
        escapeHtml(greet(firstName)),
        'Welcome to the family table. Here’s the fastest way to see what RebzList does:',
        '1. Open your Cookbook and tap <strong>Try 3 sample recipes</strong> (or add one of your own).<br>2. Tap <strong>+ Menu</strong> on two of them.<br>3. Tap <strong>Make my grocery list</strong>.',
        'Your list comes out sorted by store section, with shared ingredients added up. If two recipes both need onions, you get one line with the right total, so nothing gets written down once and bought short.',
      ],
      button: { label: 'Make my first list', url: APP_URL },
      signoff: `${SIGN_JUSTIN}<br><span style="font-size:15px;color:${COLORS.soft};">(I built RebzList at our kitchen table because we kept coming home missing things.)</span>`,
      footnote: why(unsubUrl),
    }),
    text: plain([
      greet(firstName),
      'Welcome to the family table. Here’s the fastest way to see what RebzList does:',
      '1. Open your Cookbook and tap Try 3 sample recipes (or add one of your own).\n2. Tap + Menu on two of them.\n3. Tap Make my grocery list.',
      'Your list comes out sorted by store section, with shared ingredients added up. If two recipes both need onions, you get one line with the right total, so nothing gets written down once and bought short.',
      `Make my first list: ${APP_URL}`,
    ], `${SIGN_JUSTIN}\n(I built RebzList at our kitchen table because we kept coming home missing things.)\n\n${whyText(unsubUrl)}`),
  };
}

function inviteEmail({ firstName, unsubUrl }) {
  return {
    subject: 'Who do you shop with?',
    html: layout({
      preheader: 'Same list, both phones.',
      heading: 'Who do you shop with?',
      paragraphs: [
        escapeHtml(greet(firstName)),
        'You’ve made a list. Nice. Now put the person you shop with on it.',
        'With a family box, everyone shares one recipe box, one menu and one grocery list, for up to 6 people. When one of you checks something off in the store, it’s checked off on the other phone too. No more texting separate lists.',
        'To invite them, go to <strong>Account → Family box</strong> and enter their email. The family box is part of Plus, and it’s included in your free trial.',
      ],
      button: { label: 'Invite someone', url: APP_URL },
      signoff: SIGN_JUSTIN,
      footnote: why(unsubUrl),
    }),
    text: plain([
      greet(firstName),
      'You’ve made a list. Nice. Now put the person you shop with on it.',
      'With a family box, everyone shares one recipe box, one menu and one grocery list, for up to 6 people. When one of you checks something off in the store, it’s checked off on the other phone too. No more texting separate lists.',
      'To invite them, go to Account → Family box and enter their email. The family box is part of Plus, and it’s included in your free trial.',
      `Invite someone: ${APP_URL}`,
    ], `${SIGN_JUSTIN}\n\n${whyText(unsubUrl)}`),
  };
}

function trialEndingEmail({ firstName, endDate, unsubUrl }) {
  const date = oneLine(endDate, 40);
  return {
    subject: 'Your Plus trial ends in 3 days (nothing will be charged)',
    html: layout({
      preheader: 'Here’s exactly what happens next.',
      heading: 'Your Plus trial ends in 3 days',
      paragraphs: [
        escapeHtml(greet(firstName)),
        `Your 14-day Plus trial ends on ${escapeHtml(date)}. You don’t need to do anything:`,
        '&bull; <strong>Nothing is charged.</strong> We never asked for a card.<br>&bull; <strong>Your account moves to Free automatically.</strong> Your recipes and photos stay.<br>&bull; <strong>Free includes</strong> up to 25 recipe cards, the menu, the grocery list with pantry check, star ratings, and sharing recipes.',
        'If you’d like to keep Plus (unlimited cards, snap a recipe card, fill in a card from a link, the family box and all six themes), it’s <strong>$29 a year or $3.99 a month, plus applicable tax</strong>, one price for the whole family.',
      ],
      button: { label: 'See Plus plans', url: APP_URL },
      signoff: `Thanks for trying it with us.<br>${SIGN_JUSTIN}`,
      footnote: why(unsubUrl),
    }),
    text: plain([
      greet(firstName),
      `Your 14-day Plus trial ends on ${date}. You don’t need to do anything:`,
      '- Nothing is charged. We never asked for a card.\n- Your account moves to Free automatically. Your recipes and photos stay.\n- Free includes up to 25 recipe cards, the menu, the grocery list with pantry check, star ratings, and sharing recipes.',
      'If you’d like to keep Plus (unlimited cards, snap a recipe card, fill in a card from a link, the family box and all six themes), it’s $29 a year or $3.99 a month, plus applicable tax, one price for the whole family.',
      `See Plus plans: ${APP_URL}`,
    ], `Thanks for trying it with us.\n${SIGN_JUSTIN}\n\n${whyText(unsubUrl)}`),
  };
}

module.exports = { welcome, confirmEmail, passwordReset, recipeSent, recipesSent, familyInvite, firstListEmail, inviteEmail, trialEndingEmail, hasPostalAddress: () => !!POSTAL, escapeHtml, oneLine };
