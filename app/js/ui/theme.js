// Themes change only colors and fonts (see css/themes.css). The choice is kept in this browser
// for a fast start, and in the account so it follows you to other devices.

export const THEMES = [
  { id: 'grandma', label: 'Grandma’s Kitchen', blurb: 'Cozy, vintage recipe cards', colors: ['#EFE5CF', '#FFFDF6', '#B5462F', '#2E4A7A'], paper: '#EFE5CF' },
  { id: 'pink', label: 'Sweet Pink', blurb: 'Bright, fun and a little glam', colors: ['#FFF0F5', '#FAD3E3', '#D63A84', '#3B2233'], paper: '#FFF0F5' },
  { id: 'chef', label: 'Chef’s Table', blurb: 'Dark, moody and high-end', colors: ['#16181B', '#22252A', '#B8945B', '#ECE6DA'], paper: '#16181B' },
  { id: 'country', label: 'Country Kitchen', blurb: 'Leather, denim and kraft paper', colors: ['#F3E7D3', '#D9C3A0', '#8B3E22', '#2F4B6E'], paper: '#F3E7D3' },
  { id: 'clean', label: 'Simply Clean', blurb: 'Light, airy and minimal', colors: ['#F7F7F4', '#FFFFFF', '#3E5B47', '#1F2421'], paper: '#F7F7F4' },
];

// Each theme's fonts, loaded only when that theme is picked. The default's fonts are in every page.
export const THEME_FONTS = {
  pink: 'family=Playfair+Display:ital,wght@0,600;0,700;1,600&family=Nunito:ital,wght@0,400;0,600;0,700;1,400',
  chef: 'family=Cormorant+Garamond:ital,wght@0,600;0,700;1,500&family=Lora:ital,wght@0,400;0,600;1,400&family=Jost:wght@400;500',
  country: 'family=Rye&family=Bitter:ital,wght@0,400;0,600;0,700;1,400&family=Courier+Prime:wght@400;700',
  clean: 'family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,600;0,9..40,700;1,9..40,400',
};

const KEY = 'rebzlist.theme';

export function currentTheme() {
  const id = document.documentElement.dataset.theme;
  return THEMES.some((t) => t.id === id) ? id : 'grandma';
}

/** Switches the whole app to a theme right away and remembers it in this browser. */
export function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  const root = document.documentElement;
  if (theme.id === 'grandma') delete root.dataset.theme;
  else root.dataset.theme = theme.id;

  let link = document.getElementById('theme-fonts');
  const fonts = THEME_FONTS[theme.id];
  if (fonts) {
    if (!link) {
      link = document.createElement('link');
      link.id = 'theme-fonts';
      link.rel = 'stylesheet';
      document.head.append(link);
    }
    const href = `https://fonts.googleapis.com/css2?${fonts}&display=swap`;
    if (link.href !== href) link.href = href;
  } else {
    link?.remove();
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.paper);
  try { localStorage.setItem(KEY, theme.id); } catch { /* ignore */ }
}
