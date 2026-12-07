/**
 * Site icons, resolved through the browser's own favicon store.
 *
 * `chrome-extension://<id>/_favicon/?pageUrl=…` is served by Chromium from the
 * icons the browser already cached while the user browsed. That is deliberate:
 *
 * - fetching `https://site/favicon.ico` ourselves would need `<all_urls>` host
 *   permission and would ping every site on every new tab, which this project
 *   does not do;
 * - the alternative of an `<img src="https://site/favicon.ico">` still makes a
 *   network request per shortcut and cannot be validated or cached;
 * - this route adds exactly one narrow permission (`favicon`), makes **no**
 *   network requests, and reads nothing about the user's history beyond the
 *   per-URL icon the browser is asked for.
 *
 * Unknown sites do not fail: Chromium answers with a generic globe. Returning
 * that would replace every unmatched shortcut's initial with the same grey
 * circle, so the generic icon is fingerprinted once per session and treated as
 * "no icon". The shortcut then keeps its letter until the site has been opened
 * once, after which the real icon exists in the store.
 */

/**
 * Pixels requested from the store.
 *
 * 32 is what the favicon database actually holds for a 16px/32px site favicon;
 * asking for 64 makes Chromium answer with the generic globe when it has no
 * bitmap that large, which would hide real icons. 32 is displayed at ~37px
 * (66% of a 56px tile), so the upscale stays mild.
 */
const ICON_SIZE = 32;

/** Page URL whose icon can never exist, used to fingerprint the generic icon. */
const IMPOSSIBLE_PAGE = 'https://glass-home.invalid/no-icon';

const results = new Map<string, Promise<Uint8Array | undefined>>();
let genericIcon: Promise<Uint8Array | undefined> | undefined;

/**
 * Resolved icons, keyed by page URL, plus the listeners that render them.
 *
 * A grid of twenty shortcuts used to give every tile its own `useState` and its
 * own effect, so twenty independent promise chains each scheduled their own
 * render pass when they landed. Reading from one store instead means a tile only
 * re-renders when its own icon changes, and the notification below coalesces
 * the batch into a single pass.
 *
 * `undefined` is a real stored value ("resolved to no icon"), which is what
 * stops a shortcut whose icon does not exist from being looked up again on
 * every render.
 */
const resolvedIcons = new Map<string, string | undefined>();
const pendingIcons = new Set<string>();
const listeners = new Set<() => void>();
let notifyScheduled = false;

function notify(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  // Twenty lookups finish within the same few milliseconds; notifying once keeps
  // that to one render pass instead of one per tile.
  queueMicrotask(() => {
    notifyScheduled = false;
    for (const listener of listeners) listener();
  });
}

/** Subscribes a tile to icon resolutions; returns the unsubscribe function. */
export function subscribeSiteIcons(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Icon URL already resolved for a page URL, or `undefined` while pending. */
export function siteIconFor(url: string): string | undefined {
  return resolvedIcons.get(url);
}

/** Forgets a resolved icon, so a broken image falls back to the letter. */
export function dismissSiteIcon(url: string): void {
  if (resolvedIcons.has(url) && resolvedIcons.get(url) === undefined) return;
  resolvedIcons.set(url, undefined);
  notify();
}

/**
 * Page URLs to ask about, most specific first.
 *
 * The store is keyed by page URL, not by host: visiting `site.com/` does not
 * give `site.com/app` an icon. Asking for the exact URL first keeps per-page
 * icons (docs sites, apps) working, and the origin is the practical fallback
 * for everything else.
 */
export function faviconCandidates(url: string): string[] {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [];
    const exact = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    const origin = `${parsed.origin}/`;
    return exact === origin ? [origin] : [exact, origin];
  } catch {
    return [];
  }
}

/** `chrome-extension://<id>` of this extension, or `undefined` outside one. */
function extensionOrigin(): string | undefined {
  const runtime = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime;
  if (runtime?.id) return `chrome-extension://${runtime.id}`;
  // Test pages and the sandbox have no `chrome.runtime`; the page URL still
  // identifies the extension when it is our own new-tab page.
  if (location.protocol === 'chrome-extension:') return `chrome-extension://${location.host}`;
  return undefined;
}

function faviconUrl(origin: string, pageUrl: string): string {
  return `${origin}/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${ICON_SIZE}`;
}

async function bytesOf(url: string): Promise<Uint8Array | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) return undefined;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return undefined;
  }
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function genericIconBytes(origin: string): Promise<Uint8Array | undefined> {
  genericIcon ??= bytesOf(faviconUrl(origin, IMPOSSIBLE_PAGE));
  return genericIcon;
}

/**
 * Starts resolving the icon for one page URL, at most once per URL.
 *
 * Fire-and-forget on purpose: tiles render their letter immediately and pick the
 * icon up from the store when it lands. Safe to call on every mount — a URL that
 * is already resolved or in flight is ignored.
 */
export function requestSiteIcon(url: string): void {
  if (resolvedIcons.has(url) || pendingIcons.has(url)) return;

  const origin = extensionOrigin();
  const candidates = origin ? faviconCandidates(url) : [];
  if (!origin || candidates.length === 0) {
    resolvedIcons.set(url, undefined);
    return;
  }

  pendingIcons.add(url);
  void (async () => {
    const generic = await genericIconBytes(origin);
    for (const candidate of candidates) {
      const src = faviconUrl(origin, candidate);
      let pending = results.get(src);
      if (!pending) {
        pending = bytesOf(src);
        results.set(src, pending);
      }
      const bytes = await pending;
      if (!bytes) continue;
      if (generic && sameBytes(bytes, generic)) continue;
      resolvedIcons.set(url, src);
      notify();
      return;
    }
    resolvedIcons.set(url, undefined);
    notify();
  })().catch(() => {
    resolvedIcons.set(url, undefined);
    notify();
  }).finally(() => {
    pendingIcons.delete(url);
  });
}
