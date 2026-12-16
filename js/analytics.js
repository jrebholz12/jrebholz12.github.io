// Google Analytics (GA4), only for visitors who choose to share optional usage statistics.
//
// Loaded by every website page (js/site.js) and every app page (app/js/ui/header.js).
// Nothing is loaded from Google and nothing is sent until the visitor taps Allow.
// - COLLECTING below is the switch for the whole site. It stays false until the privacy page
//   says so and the GA settings are done (see claude/analytics-plan-AN-001.md); while it's false
//   no bar shows and track() does nothing.
// - Browsers that send Global Privacy Control are never measured and never asked.
// - rebzlist.com/?analytics=off turns it off for good on that device (founder and family devices);
//   ?analytics=on undoes that. ?analytics=debug sends to GA's DebugView for this visit.
// - What's sent is cleaned first: the page address keeps only its path and checked campaign tags,
//   the title is a fixed name per page, the referrer is only the other site's name. Events carry
//   only fixed words and amounts: never names, emails, recipe or list text, account ids or
//   Stripe ids. Google signals and every advertising setting are off.

const COLLECTING = false;
const MEASUREMENT_ID = 'G-48186NQYRC';
const HOSTS = new Set(['rebzlist.com', 'www.rebzlist.com']);
const CHOICE_KEY = 'rebzlist.analytics';         // 'granted' | 'denied'
const DEVICE_KEY = 'rebzlist.analytics.device';  // 'off': never on this device

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

// Tests can turn the switch and the host check on: window.__rebzlistAnalyticsTest = true.
const testing = typeof window !== 'undefined' && window.__rebzlistAnalyticsTest === true;

// ---------- Cleaning what's sent ----------

const TITLES = {
  '/': 'Home', '/index.html': 'Home', '/how-it-works.html': 'How it works', '/pricing.html': 'Pricing',
  '/faq.html': 'FAQ', '/about.html': 'About', '/terms.html': 'Terms', '/privacy.html': 'Privacy',
  '/app/': 'Cookbook', '/app/index.html': 'Cookbook', '/app/box.html': 'Recipe Box',
  '/app/recipe.html': 'Recipe', '/app/list.html': 'Grocery list', '/r.html': 'Shared recipe',
};

const NAME_LIKE = /^[A-Za-z0-9 ._+-]{1,100}$/;          // source, medium and the like
const TEXT_LIKE = /^[A-Za-z0-9 ._+|:,()/-]{1,150}$/;     // campaign, content, term
const CLICK_ID = /^[A-Za-z0-9_-]{1,512}$/;              // Google Ads click ids
const CAMPAIGN = {
  utm_source: NAME_LIKE, utm_medium: NAME_LIKE, utm_source_platform: NAME_LIKE,
  utm_creative_format: NAME_LIKE, utm_marketing_tactic: NAME_LIKE,
  utm_campaign: TEXT_LIKE, utm_content: TEXT_LIKE, utm_term: TEXT_LIKE,
  utm_id: /^[A-Za-z0-9._-]{1,100}$/,
  gclid: CLICK_ID, gbraid: CLICK_ID, wbraid: CLICK_ID,
};

/** True if a value looks like an email address or a phone number (with spaces, dashes or +). */
function looksPersonal(value) {
  if (value.includes('@')) return true;
  const phone = value.match(/\+?\d[\d\s().-]{6,}\d/g) || [];
  return phone.some((m) => /[\s().+-]/.test(m) && m.replace(/\D/g, '').length >= 7);
}

/** Only the campaign tags GA uses, each checked for its kind of value. */
function cleanCampaign(search) {
  const out = new URLSearchParams();
  let params;
  try { params = new URLSearchParams(search); } catch { return out; }
  for (const [key, test] of Object.entries(CAMPAIGN)) {
    const value = (params.get(key) || '').trim();
    if (!value || !test.test(value)) continue;
    if (!key.endsWith('clid') && !key.endsWith('braid') && looksPersonal(value)) continue;
    out.set(key, value);
  }
  return out;
}

/** The page's address: path and checked campaign tags only. No ids, no #. */
export function cleanLocation(href = location.href) {
  try {
    const url = new URL(href);
    const query = cleanCampaign(url.search).toString();
    return `${url.origin}${url.pathname}${query ? `?${query}` : ''}`;
  } catch {
    return '';
  }
}

/** Where the visit came from: another site's name only, or our own page without its query. */
export function cleanReferrer(ref = document.referrer) {
  try {
    if (!ref) return '';
    const url = new URL(ref);
    if (url.origin === location.origin) return `${url.origin}${url.pathname}`;
    return `${url.protocol}//${url.hostname}/`;
  } catch {
    return '';
  }
}

export const cleanTitle = (path = location.pathname) => TITLES[path] || 'Other page';

// ---------- Whether we may measure ----------

function gpc() {
  try { return navigator.globalPrivacyControl === true; } catch { return false; }
}

function deviceFlag() {
  // ?analytics=off / on / debug (on this device, from any page)
  try {
    const flag = new URLSearchParams(location.search).get('analytics');
    if (flag === 'off') store.set(DEVICE_KEY, 'off');
    if (flag === 'on') store.remove(DEVICE_KEY);
    if (flag === 'debug') sessionStorage.setItem('rebzlist.analytics.debug', '1');
  } catch { /* old browser */ }
}

/** Could this page ever measure (switch on, real site, not a test browser, not opted out here)? */
function possible() {
  if (!(COLLECTING || testing)) return false;
  if (!testing && !HOSTS.has(location.hostname)) return false;
  if (!testing && navigator.webdriver) return false;
  if (gpc()) return false;
  return store.get(DEVICE_KEY) !== 'off';
}

const choice = () => store.get(CHOICE_KEY);
const allowed = () => possible() && choice() === 'granted';

// ---------- The Google tag (only after Allow) ----------

let loaded = false;
const queue = [];

function gtag() {
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
}

function loadTag() {
  if (loaded) return;
  loaded = true;
  window.dataLayer = window.dataLayer || [];
  window[`ga-disable-${MEASUREMENT_ID}`] = false;
  gtag('consent', 'default', {
    analytics_storage: 'granted',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  });
  gtag('set', 'ads_data_redaction', true);
  gtag('js', new Date());
  let debug = false;
  try { debug = sessionStorage.getItem('rebzlist.analytics.debug') === '1'; } catch { /* storage unavailable */ }
  gtag('config', MEASUREMENT_ID, {
    send_page_view: false, // sent below, once, with the cleaned address
    page_location: cleanLocation(),
    page_referrer: cleanReferrer(),
    page_title: cleanTitle(),
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(debug ? { debug_mode: true } : {}),
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
  document.head.append(script);
  gtag('event', 'page_view', {
    page_location: cleanLocation(),
    page_referrer: cleanReferrer(),
    page_title: cleanTitle(),
  });
  queue.splice(0).forEach(([name, params]) => gtag('event', name, params));
}

/** Stops everything and removes GA's cookies from this site. */
function stopTag() {
  window[`ga-disable-${MEASUREMENT_ID}`] = true;
  if (loaded) gtag('consent', 'update', { analytics_storage: 'denied' });
  const host = location.hostname;
  const domains = ['', host, `.${host}`, `.${host.replace(/^www\./, '')}`];
  document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter((n) => /^_ga(_|$)/.test(n)).forEach((name) => {
    domains.forEach((d) => {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${d ? `; domain=${d}` : ''}`;
    });
  });
}

// ---------- Events ----------

const SAFE_VALUE = /^[A-Za-z0-9 ._-]{0,100}$/;
// The only details an event may carry (GA's own names for sign-up method and purchases).
const ALLOWED = new Set(['method', 'value', 'tax', 'currency', 'transaction_id', 'items',
  'item_id', 'item_name', 'price', 'quantity']);

/** Keeps only the allowed details, as plain words and numbers, so nothing personal can slip in. */
function cleanParams(params = {}) {
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'string' && SAFE_VALUE.test(value)) out[key] = value;
    else if (key === 'items' && Array.isArray(value)) out.items = value.slice(0, 5).map((item) => cleanParams(item));
  }
  return out;
}

/** Sends one event, if this visitor allowed statistics. Never throws. */
export function track(name, params) {
  try {
    if (!allowed() || !/^[a-z_]{1,40}$/.test(name)) return false;
    const clean = cleanParams(params);
    if (loaded) gtag('event', name, clean);
    else queue.push([name, clean]);
    return true;
  } catch {
    return false;
  }
}

export const analyticsAllowed = () => { try { return allowed(); } catch { return false; } };

// ---------- The question, and changing your mind ----------

const STYLE = `
.rl-consent{position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;max-width:560px;margin:0 auto;
  background:var(--card,#FFFDF8);color:var(--ink,#2B2118);border:1px solid var(--border,#E3D9C6);border-radius:14px;
  box-shadow:0 8px 28px rgba(0,0,0,.18);padding:14px 16px;font:15px/1.4 var(--font-body,Lora,Georgia,serif)}
.rl-consent p{margin:0 0 10px}
.rl-consent a{color:inherit}
.rl-consent .rl-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.rl-consent button{font:inherit;border-radius:999px;padding:8px 18px;cursor:pointer;border:1px solid var(--ink,#2B2118);
  background:transparent;color:inherit}
.rl-consent button[data-allow]{background:var(--ink,#2B2118);color:var(--paper,#FFFDF8)}
.rl-consent .rl-now{font-size:13px;opacity:.75;margin:0 0 8px}
@media print{.rl-consent{display:none}}`;

function privacyHref() {
  return location.pathname.startsWith('/app/') ? '../privacy.html#analytics' : 'privacy.html#analytics';
}

function ensureStyle() {
  if (document.getElementById('rl-consent-style')) return;
  const style = document.createElement('style');
  style.id = 'rl-consent-style';
  style.textContent = STYLE;
  document.head.append(style);
}

/** Shows the question. `again`: opened from "Analytics settings", so it says what's chosen now. */
function showBar(again = false) {
  if (!possible()) {
    // Can't be turned on here: say why instead of showing buttons that do nothing.
    if (again) {
      return showNote(gpc() ? 'Your browser asks sites not to track you, so RebzList never collects usage statistics here.'
        : 'Usage statistics are off on this device.');
    }
    return null;
  }
  document.querySelector('.rl-consent')?.remove();
  ensureStyle();
  const bar = document.createElement('section');
  bar.className = 'rl-consent';
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-label', 'Optional usage statistics');
  const now = choice() === 'granted' ? 'You’re sharing optional usage statistics.' : choice() === 'denied' ? 'You’re not sharing usage statistics.' : '';
  bar.innerHTML = `${again && now ? `<p class="rl-now">${now}</p>` : ''}
    <p>Help improve RebzList by sharing optional usage statistics? <a href="${privacyHref()}">Privacy</a></p>
    <div class="rl-row"><button type="button" data-allow>Allow</button><button type="button" data-deny>No thanks</button></div>`;
  bar.querySelector('[data-allow]').addEventListener('click', () => { setChoice('granted'); bar.remove(); });
  bar.querySelector('[data-deny]').addEventListener('click', () => { setChoice('denied'); bar.remove(); });
  document.body.append(bar);
  if (again) bar.querySelector('[data-allow]').focus();
  return bar;
}

function showNote(text) {
  document.querySelector('.rl-consent')?.remove();
  ensureStyle();
  const bar = document.createElement('section');
  bar.className = 'rl-consent';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<p></p><div class="rl-row"><button type="button">OK</button></div>`;
  bar.querySelector('p').textContent = text;
  bar.querySelector('button').addEventListener('click', () => bar.remove());
  document.body.append(bar);
  return bar;
}

function setChoice(value) {
  store.set(CHOICE_KEY, value);
  if (value === 'granted') loadTag();
  else stopTag();
}

/** "Analytics settings": shows the question again, with the current choice. */
export function openAnalyticsSettings() {
  return showBar(true);
}

/** Whether to show an "Analytics settings" link at all (hidden while the site switch is off). */
export const analyticsSettingsAvailable = () => COLLECTING || testing;

// ---------- On every page ----------

function start() {
  try {
    deviceFlag();
    if (!possible()) return;
    if (choice() === 'granted') loadTag();
    else if (!choice()) showBar();
  } catch (error) {
    console.warn('Analytics not started', error);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

export const _test = { cleanCampaign, looksPersonal, cleanParams };
