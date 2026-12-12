# RebzList

The family recipe box at rebzlist.com, on GitHub Pages with Firebase (sign-in and Firestore).

- **The website** (top of the repo): `index.html` (landing page), `how-it-works.html`, `faq.html`, `about.html`,
  styled by `css/base.css` + `css/site.css`, with the shared header and footer in `js/site.js`.
- **The app** (`app/`): the Cookbook, Recipe Box, Grocery List and recipe card pages. It uses the same `css/base.css`.
- `old/` is the previous version of the site, kept as a fallback at rebzlist.com/old.
- `v2/`, `box.html`, `list.html`, `recipe.html`, `add-recipe.html`, `browse-recipes.html` and `final-screen.html`
  only forward old links to the right page in `app/`.

The app's files, below, are inside `app/`.

## Files

| File | Job |
| --- | --- |
| `index.html`, `box.html`, `list.html`, `recipe.html` | Cookbook, Recipe Box, Grocery List and recipe card pages |
| `css/base.css` | Colors, fonts, header, buttons, cards and dialogs |
| `js/firebase.js` | Connects to Firebase, in one place |
| `js/auth.js` | Sign in, sign up, sign out, password reset |
| `js/data/profile.js` | The family name (`users/{uid}`) |
| `js/data/legacy.js` | Reads the old site's recipes; never writes |
| `js/data/recipes.js` | Recipe cards (`users/{uid}/recipes`), and the one-time copy from the old site |
| `js/lib/units.js` | The master list of units, their spellings and conversions |
| `js/lib/quantity.js` | Reads and writes amounts and whole ingredient lines |
| `js/pages/box.js`, `css/box.css` | The Recipe Box page |
| `js/data/menu.js` | The current menu (`users/{uid}/menu/current`) |
| `js/pages/cookbook.js`, `css/cookbook.css` | The Cookbook page (`index.html`) |
| `js/lib/words.js` | Singular and plural forms |
| `js/lib/sections.js` | Store sections and the built-in ingredient guide |
| `js/lib/grocery.js` | Builds the list: scaling, merging, unit conversion |
| `js/data/grocery.js` | The saved list, section corrections, and always-on-hand staples |
| `js/pages/list.js`, `css/list.css` | The Grocery List page, including the pantry check |
| `recipe.html`, `js/pages/recipe.js`, `css/recipe.css` | The recipe card: reading, servings scaling, printing |
| `js/ui/header.js` | Shared header, tabs, sign-in and account windows |

Pages only call the `data/` files to read or write Firestore.

## Progress

- [x] Phase 1: foundation (header, look, Firebase, sign-in)
- [x] Phase 2: Recipe Box (photo uploads later)
- [x] Phase 3: Cookbook
- [x] Phase 4: Grocery list
- [x] Phase 5: Recipe card
- [ ] Phase 6: polish and switch over

## Publishing an update

Each page loads its stylesheets and script with `?v=<number>`. Change that number in every
HTML file (the website pages and the four app pages) whenever you publish, so phones and browsers fetch the new files instead of an old saved copy.
