import { validateWorkspace } from '@/src/domain/workspace/schema';
import type { Workspace } from '@/src/domain/workspace/model';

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

export function readCachedWorkspace(): Workspace | undefined {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return undefined;
    return validateWorkspace(JSON.parse(raw));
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
