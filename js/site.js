// The website's shared header and footer (rebzlist.com, not the app).
// Each page has <header id="site-nav" data-page="home|how|faq|about"></header> and <footer id="site-footer"></footer>.
// Signed-in visitors see "Open my cookbook" instead of "Sign in" / "Get started".

import './source.js'; // remembers ?utm_source= tags for sign-up counts
import { openAnalyticsSettings, analyticsSettingsAvailable } from './analytics.js'; // optional usage statistics

const LINKS = [
  { id: 'how', label: 'How it works', href: 'how-it-works.html' },
  { id: 'pricing', label: 'Pricing', href: 'pricing.html' },
  { id: 'faq', label: 'FAQ', href: 'faq.html' },
  { id: 'about', label: 'About', href: 'about.html' },
];

// RebzList's social accounts: @rebzlist everywhere.
const SOCIAL = [
  { label: 'Pinterest', icon: 'pinterest', href: 'https://www.pinterest.com/rebzlist/' },
  { label: 'Instagram', icon: 'instagram', href: 'https://www.instagram.com/rebzlist/' },
  { label: 'Facebook', icon: 'facebook', href: 'https://www.facebook.com/rebzlist' },
  { label: 'TikTok', icon: 'tiktok', href: 'https://www.tiktok.com/@rebzlist' },
];

const nav = document.getElementById('site-nav');
if (nav) {
  nav.className = 'site-nav';
  nav.innerHTML = `
    <a class="wordmark" href="./"><img src="media/rebzlist-wordmark.png" alt="RebzList" width="99" height="30"></a>
    <nav class="nav-links" aria-label="Website"></nav>
    <div class="nav-actions">
      <a class="nav-signin" href="app/?signin" data-signed-out-only>Sign in</a>
      <a class="btn nav-cta" href="app/?signup" data-cta>Get started</a>
    </div>`;
  const links = nav.querySelector('.nav-links');
  for (const link of LINKS) {
    const a = document.createElement('a');
    a.href = link.href;
    a.textContent = link.label;
    if (nav.dataset.page === link.id) a.setAttribute('aria-current', 'page');
    links.append(a);
  }
}

const footer = document.getElementById('site-footer');
if (footer) {
  footer.className = 'site-footer';
  footer.innerHTML = `
    <nav aria-label="Footer">
      <a href="./">Home</a>
      ${LINKS.map((l) => `<a href="${l.href}">${l.label}</a>`).join('')}
      <a href="app/">Open the app</a>
      <a href="terms.html">Terms</a>
      <a href="privacy.html">Privacy</a>
      ${analyticsSettingsAvailable() ? '<a href="privacy.html#analytics" data-analytics-settings>Analytics settings</a>' : ''}
    </nav>
    <nav class="footer-social" aria-label="RebzList on social media, @rebzlist">
      ${SOCIAL.map((s) => `<a href="${s.href}" target="_blank" rel="noopener" aria-label="RebzList on ${s.label}" title="${s.label}"><img src="media/social/${s.icon}.png" alt="" width="22" height="22"></a>`).join('')}
    </nav>
    <p class="footer-contact">Questions? <a href="mailto:hello@rebzlist.com">hello@rebzlist.com</a></p>
    <p>© ${new Date().getFullYear()} RebzList LLC</p>`;
  footer.querySelector('[data-analytics-settings]')?.addEventListener('click', (event) => {
    event.preventDefault();
    openAnalyticsSettings();
  });
}

// Swap the sign-up buttons for "Open my cookbook" once we know someone is signed in.
// A note left by the app makes this instant for returning visitors; Firebase confirms it.
function showSignedIn(signedIn) {
  document.querySelectorAll('[data-signed-out-only]').forEach((el) => { el.hidden = signedIn; });
  document.querySelectorAll('[data-cta]').forEach((a) => {
    if (!a.dataset.label) a.dataset.label = a.textContent;
    a.textContent = signedIn ? 'Open my cookbook' : a.dataset.label;
    a.href = signedIn ? 'app/' : 'app/?signup';
  });
}

try {
  if (localStorage.getItem('rebzlist.signedIn') === '1') showSignedIn(true);
} catch { /* storage can be unavailable */ }

import('../app/js/auth.js')
  .then(({ onUser }) => onUser((user) => showSignedIn(!!user)))
  .catch(() => { /* offline: the default buttons still work */ });
