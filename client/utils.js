const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

export function displayName(value, fallback = '') {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) return fallback;
  if (/\p{Lu}/u.test(name)) return name;
  return name.replace(/(^|[\s\-/(])(\p{Ll})/gu, (_, sep, ch) => sep + ch.toUpperCase());
}
