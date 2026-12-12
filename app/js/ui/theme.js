// Themes change only colors and fonts (see css/themes.css). The choice is kept in this browser
// for a fast start, and in the account so it follows you to other devices.

export const THEMES = [
  { id: 'classic', label: 'Classic', blurb: 'Kraft paper and brick red: the original look', colors: ['#EFE5CF', '#FFFDF6', '#B5462F', '#2E4A7A'], paper: '#EFE5CF' },
  { id: 'cottage', label: 'Cottage Core', blurb: 'Vintage lavender florals and teapots', colors: ['#F2EEE6', '#E4DCEE', '#6A5689', '#9DB38F'], paper: '#F2EEE6' },
  { id: 'pink', label: 'Sweet Pink', blurb: 'Hot pink and black, bold and fun', colors: ['#FFE6F0', '#FFFFFF', '#D1006F', '#1F0A17'], paper: '#FFE6F0' },
  { id: 'chef', label: 'Chef’s Table', blurb: 'Dark, moody and high-end', colors: ['#16181B', '#22252A', '#B8945B', '#ECE6DA'], paper: '#16181B' },
  { id: 'country', label: 'Country Kitchen', blurb: 'Cast iron, barbed wire and saddle tan', colors: ['#EBDAC0', '#C9A57A', '#3A2F28', '#5E7040'], paper: '#EBDAC0' },
  { id: 'clean', label: 'Fresh Bamboo', blurb: 'Light, airy and refreshing', colors: ['#FAFCF7', '#E7F2DF', '#2F8552', '#C9B98A'], paper: '#FAFCF7' },
];

// Each theme's fonts, loaded only when that theme is picked. Classic's fonts are in every page.
export const THEME_FONTS = {
  cottage: 'family=Fraunces:ital,opsz,wght@1,9..144,600',
  pink: 'family=Playfair+Display:ital,wght@0,700;0,800;1,700&family=Nunito:ital,wght@0,400;0,600;0,700;0,800;1,400',
  chef: 'family=Cormorant+Garamond:ital,wght@0,600;0,700;1,500&family=Lora:ital,wght@0,400;0,600;1,400&family=Jost:wght@400;500',
  country: 'family=Rye&family=Bitter:ital,wght@0,400;0,600;0,700;1,400&family=Courier+Prime:wght@400;700',
  clean: 'family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,600;0,9..40,700;1,9..40,400',
};

const KEY = 'rebzlist.theme';

export function currentTheme() {
  const id = document.documentElement.dataset.theme;
  return THEMES.some((t) => t.id === id) ? id : 'classic';
}

/** Switches the whole app to a theme right away and remembers it in this browser.
 *  An unknown name (like "grandma", the first name of the original look) means Classic. */
export function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  const root = document.documentElement;
  if (theme.id === 'classic') delete root.dataset.theme;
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
