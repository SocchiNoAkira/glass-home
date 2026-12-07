import { GRID_BREAKPOINTS } from '@/src/domain/grid/model';
import { WORKSPACE_SCHEMA_VERSION, type Workspace } from '@/src/domain/workspace/model';

/**
 * Synchronous workspace snapshot for the first paint.
 *
 * IndexedDB is asynchronous and can take a perceptible moment on a cold new
 * tab. This cache is small (settings, layouts, shortcut metadata, widget
 * declarations — no images or widget data) and lets the UI render the real
 * saved screen immediately, then reconcile with IndexedDB in the background.
 * It is only a cache: IndexedDB remains the source of truth.
 */

const CACHE_KEY = 'glass-home.workspace.cache.v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Structural check for the optimistic first paint.
 *
 * Deliberately *not* `validateWorkspace`. The full validator runs an O(n²)
 * overlap test over four breakpoints plus a per-field allow-list, and running
 * it synchronously inside the first render delays the very frame this cache
 * exists to make fast. The cache is only ever written from a workspace that has
 * already passed that validator, so a cheap shape check is enough to decide
 * whether it is safe to render; the authoritative validation still happens on
 * the IndexedDB result that replaces it a moment later.
 *
 * A cache that fails this check is dropped rather than rendered, so the page
 * falls back to the loading screen and IndexedDB instead of drawing a workspace
 * whose shape the components cannot handle.
 */
function looksLikeWorkspace(value: unknown): value is Workspace {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== WORKSPACE_SCHEMA_VERSION) return false;
  if (typeof value.revision !== 'number') return false;
  if (!isRecord(value.settings) || !isRecord(value.layouts)) return false;
  for (const breakpoint of GRID_BREAKPOINTS) {
    if (!Array.isArray(value.layouts[breakpoint])) return false;
  }
  return Array.isArray(value.shortcuts)
    && Array.isArray(value.widgets)
    && Array.isArray(value.installedWidgets);
}

export function readCachedWorkspace(): Workspace | undefined {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!looksLikeWorkspace(parsed)) {
      clearCachedWorkspace();
      return undefined;
    }
    return parsed;
  } catch {
    clearCachedWorkspace();
    return undefined;
  }
}

export function writeCachedWorkspace(workspace: Workspace): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(workspace));
  } catch {
    // Storage can be blocked or full. The cache is an optimisation, not state.
  }
}

export function clearCachedWorkspace(): void {
  try {
    window.localStorage.removeItem(CACHE_KEY);
  } catch {
    // Same as above: failing to clear a cache must not break the app.
  }
}
