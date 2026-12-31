const MAX_SLUG_LENGTH = 60;

/**
 * Convert an organization name into a lowercase URL-safe slug. Accents are
 * stripped, non-alphanumeric runs collapse to a single hyphen, and an empty
 * result falls back to "organization".
 */
export function slugifyOrganizationName(name: string): string {
  const normalized = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const slug = normalized
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');

  return slug || 'organization';
}

/**
 * Return the base slug when free, otherwise append -2, -3, ... until unique.
 */
export function nextAvailableSlug(base: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  if (!taken.has(base)) {
    return base;
  }

  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}
