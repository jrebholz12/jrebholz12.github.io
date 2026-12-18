// Where a visitor came from, so new sign-ups can be counted by platform.
// A link like rebzlist.com/?utm_source=instagram is remembered on this device (first visit wins,
// for 30 days). With no tag, another website that sent them (google.com, say) is used instead, and with
// neither, Facebook's or Instagram's in-app browser is recognized by its browser signature.
// Nothing is sent anywhere until the visitor creates an account.

const KEY = 'rebzlist.source';
const DAYS = 30;

function clean(value) {
  return String(value || '').toLowerCase().trim().replace(/[^a-z0-9._-]/g, '').slice(0, 40);
}

function fromReferrer() {
  try {
    if (!document.referrer) return '';
    const host = new URL(document.referrer).hostname.replace(/^(www|m|l|lm|out)\./, '');
    if (!host || host === location.hostname || host.endsWith('rebzlist.com')) return '';
    return clean(host);
  } catch {
    return '';
  }
}

function read() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && saved.source && Date.now() - saved.at < DAYS * 864e5) return saved;
  } catch { /* storage unavailable */ }
  return null;
}

// Facebook's and Instagram's in-app browsers usually send no referrer; their browser signature says which app it is.
function fromInAppBrowser() {
  const ua = navigator.userAgent || '';
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS|\[FB/.test(ua)) return 'facebook';
  return '';
}

/** Call on every page load: remembers a tag or referring site if this device has none yet. */
export function noteSource() {
  if (read()) return;
  let source = '';
  try { source = clean(new URLSearchParams(location.search).get('utm_source')); } catch { /* old browser */ }
  source ||= fromReferrer() || fromInAppBrowser();
  if (!source) return;
  try { localStorage.setItem(KEY, JSON.stringify({ source, at: Date.now() })); } catch { /* storage unavailable */ }
}

/** The source to save with a new account: the remembered one, or "direct". */
export function signupSource() {
  return read()?.source || 'direct';
}

noteSource();
