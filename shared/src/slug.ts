/** Longest short address a course may have. */
export const MAX_SLUG_LENGTH = 40;

/**
 * Paths the site already uses (or may), which a course's short address must never shadow:
 * the admin app, the API, uploads, the client's own assets/files and its scout mode.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin', 'api', 'uploads', 'assets', 'scout', 'sw', 'sw-js', 'manifest', 'icon', 'index',
  'favicon', 'robots', 'health', 'login', 'new', 'courses', 'terms', 'privacy', 'about',
  'help', 'account', 'settings', 'register', 'signup', 'logout', 'u', 'c', 'static', 'public',
]);

/** A short address is lowercase a–z/0–9 words joined by single hyphens. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Whether `s` has the shape of a short address, reserved words allowed. For looking up the
 * walk part of `/<username>/<slug>`: reserved words only matter as a first path segment, and
 * walks saved before a word was reserved must stay reachable.
 */
export function isWellFormedSlug(s: string): boolean {
  return s.length >= 2 && s.length <= MAX_SLUG_LENGTH && SLUG_RE.test(s);
}

/** Whether `s` is a usable short address (well-formed, not too long, not reserved). */
export function isValidSlug(s: string): boolean {
  return s.length >= 2 && s.length <= MAX_SLUG_LENGTH && SLUG_RE.test(s) && !RESERVED_SLUGS.has(s);
}

/**
 * A readable short address from a course name: diacritics dropped (å/ä → a, ö → o), lowercase,
 * runs of anything else → one hyphen. A subtitle after a dash or colon is left out
 * ("Trettio spann — allhelgonanatt på Svinö" → "trettio-spann"), and long names are cut at a
 * word boundary. Falls back to "bana" when nothing usable is left (or the result is reserved).
 */
export function slugify(name: string): string {
  const title = name.split(/\s[—–-]\s|:/)[0] ?? name;
  let s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/æ/gi, 'ae')
    .replace(/[øœ]/gi, 'o')
    .replace(/ß/g, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (s.length > MAX_SLUG_LENGTH) {
    s = s.slice(0, MAX_SLUG_LENGTH);
    const cut = s.lastIndexOf('-');
    if (cut >= 2) s = s.slice(0, cut);
  }
  return isValidSlug(s) ? s : 'bana';
}

/** Longest username. */
export const MAX_USERNAME_LENGTH = 30;

/** Names nobody may register: site paths, plus words that would look official. */
const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  ...RESERVED_SLUGS,
  'audioworld', 'support', 'root', 'system', 'moderator', 'mod', 'staff', 'official', 'www',
  'mail', 'null', 'undefined', 'anonymous', 'me', 'you', 'user', 'users',
]);

/** A username is 3–30 lowercase a–z/0–9 words joined by single hyphens, not reserved. */
export function isValidUsername(s: string): boolean {
  return s.length >= 3 && s.length <= MAX_USERNAME_LENGTH && SLUG_RE.test(s) && !RESERVED_USERNAMES.has(s);
}

/** Why a username isn't usable (for the form), or null when it is. */
export function usernameProblem(s: string): string | null {
  if (s.length < 3) return 'At least 3 characters';
  if (s.length > MAX_USERNAME_LENGTH) return `At most ${MAX_USERNAME_LENGTH} characters`;
  if (!SLUG_RE.test(s)) return 'Lowercase letters a–z, digits and single hyphens only';
  if (RESERVED_USERNAMES.has(s)) return 'That name is reserved';
  return null;
}

/** A username suggestion from an email's local part ("anna.berg+x@…" → "anna-berg"). */
export function usernameFromEmail(email: string): string {
  const local = (email.split('@')[0] ?? '').split('+')[0] ?? '';
  const s = local
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_USERNAME_LENGTH)
    .replace(/-+$/, '');
  return isValidUsername(s) ? s : 'author';
}

/**
 * The path a course is shared under: `/<username>/<slug>` when its owner has a username,
 * else the old site-wide `/<legacySlug>`, else null (only reachable from the catalogue).
 */
export function coursePath(c: { slug?: string; ownerUsername?: string | null; legacySlug?: string | null }): string | null {
  if (c.ownerUsername && c.slug) return `/${c.ownerUsername}/${c.slug}`;
  if (c.legacySlug) return `/${c.legacySlug}`;
  return null;
}
