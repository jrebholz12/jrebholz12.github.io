// "Add to Home Screen": lets people put RebzList on their phone so it opens full-screen like an app.
//
// Android and desktop Chrome/Edge offer a real install prompt, which we hold on to until the person asks.
// iPhone and iPad have no prompt, so we show the two taps it takes in Safari instead.

let installPrompt = null;
const listeners = new Set();

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault(); // keep it for our own button instead of the browser's default bar
  installPrompt = event;
  listeners.forEach((fn) => fn());
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  listeners.forEach((fn) => fn());
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { scope: new URL('../../', import.meta.url).pathname })
    .catch(() => { /* installing still works on iPhone without it */ });
}

export function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIOS() {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

/** True when this browser can add RebzList to the home screen and it isn't there yet. */
export function canInstall() {
  return !isInstalled() && (!!installPrompt || isIOS());
}

/** Calls back whenever canInstall() may have changed. */
export function onInstallChange(fn) {
  listeners.add(fn);
}

/** Starts the install: the browser's prompt where there is one, the iPhone steps otherwise. */
export async function install() {
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
    await prompt.userChoice.catch(() => null);
    listeners.forEach((fn) => fn());
    return;
  }
  showIOSSteps();
}

const SHARE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-4px"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const PLUS_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" style="vertical-align:-4px"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';

function showIOSSteps() {
  let dialog = document.querySelector('[data-ios-install]');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.dataset.iosInstall = '';
    dialog.setAttribute('aria-labelledby', 'ios-install-title');
    dialog.innerHTML = `
      <div class="dialog-head">
        <h2 id="ios-install-title">Add to your Home Screen</h2>
        <button type="button" class="close-x" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
      <ol class="install-steps">
        <li>In Safari, tap the <strong>Share</strong> button ${SHARE_ICON} at the bottom of the screen (at the top on an iPad).</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong> ${PLUS_ICON}.</li>
        <li>Tap <strong>Add</strong>. RebzList will open from your Home Screen like an app.</li>
      </ol>
      <p class="muted install-note">These steps are for Safari. In other iPhone browsers, look for Add to Home Screen in the Share menu.</p>
      <button class="btn" type="button" data-ios-done>Got it</button>`;
    document.body.append(dialog);
    dialog.querySelector('.close-x').addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-ios-done]').addEventListener('click', () => dialog.close());
  }
  dialog.showModal();
}
