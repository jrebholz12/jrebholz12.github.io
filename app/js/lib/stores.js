// Stores for "Ordering pickup or delivery?": each item on the list can get a search link for the
// household's store. It opens the store's own search (often its app on a phone); nothing is sent to
// the store until someone taps a link, and then only that item's name, in the address.

export const STORES = [
  { id: 'walmart', name: 'Walmart', search: (q) => `https://www.walmart.com/search?q=${q}` },
  { id: 'kroger', name: 'Kroger', search: (q) => `https://www.kroger.com/search?query=${q}` },
  { id: 'target', name: 'Target', search: (q) => `https://www.target.com/s?searchTerm=${q}` },
  { id: 'meijer', name: 'Meijer', search: (q) => `https://www.meijer.com/shopping/search.html?text=${q}` },
  { id: 'aldi', name: 'Aldi', search: (q) => `https://www.aldi.us/results?q=${q}` },
  { id: 'costco', name: 'Costco', search: (q) => `https://www.costco.com/s?keyword=${q}` },
  { id: 'amazonfresh', name: 'Amazon Fresh', search: (q) => `https://www.amazon.com/s?k=${q}&i=amazonfresh` },
  { id: 'instacart', name: 'Instacart', search: (q) => `https://www.instacart.com/store/s?k=${q}` },
];

export const storeById = (id) => STORES.find((s) => s.id === id) || null;

/** The store's search address for one item (its name only, without amounts). */
export function storeSearchUrl(store, name) {
  return store.search(encodeURIComponent(String(name || '').trim().slice(0, 80)));
}
