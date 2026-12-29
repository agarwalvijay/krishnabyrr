/** Longest slug the API generates; a longer name is cut at a word boundary. */
const MAX_SLUG = 60;

/**
 * URL slug from a name, the same way the API makes it (api/src/utils/slug.ts;
 * keep the two in step). Used to preview the product link while typing; the
 * API has the final say and adds -2, -3… if the slug is already taken.
 */
export function toSlug(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= MAX_SLUG) return slug;
  const cut = slug.slice(0, MAX_SLUG + 1);
  const lastBreak = cut.lastIndexOf('-');
  return (lastBreak >= 20 ? cut.slice(0, lastBreak) : slug.slice(0, MAX_SLUG)).replace(/-+$/, '');
}

/** True when slug is what the name would give, possibly with the API's -2, -3… suffix. */
export function slugFollowsName(slug: string, name: string): boolean {
  const base = toSlug(name) || 'product';
  return slug === base || new RegExp(`^${base}-\\d+$`).test(slug);
}
