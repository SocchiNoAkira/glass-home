/*
 * First-paint bootstrap for the new-tab page.
 *
 * `newtab.html` ships a pre-rendered backdrop so the screen is never blank
 * while the application bundle is still being parsed. That backdrop has to
 * match the *saved* theme, wallpaper and overlay, otherwise the placeholder
 * would show the default look and then jump to the real one.
 *
 * This runs as a classic (non-module) script in `<head>`: module scripts are
 * deferred, which is too late — the attributes must already be on `<html>`
 * before the first style resolution. It only reads the same localStorage cache
 * the application writes itself, and touches nothing else.
 */
(function () {
  var CACHE_KEY = 'glass-home.workspace.cache.v1';
  var root = document.documentElement;

  var theme = 'system';
  var gradient = 'dawn';
  var overlay = 0;
  var custom = false;

  try {
    var raw = window.localStorage.getItem(CACHE_KEY);
    if (raw) {
      var cached = JSON.parse(raw);
      var settings = cached && cached.settings;
      if (settings && typeof settings === 'object') {
        if (settings.theme === 'light' || settings.theme === 'dark') theme = settings.theme;
        if (settings.wallpaperGradient === 'dusk' || settings.wallpaperGradient === 'sage') {
          gradient = settings.wallpaperGradient;
        }
        var value = Number(settings.wallpaperOverlay);
        if (isFinite(value) && value > 0) overlay = Math.min(100, value);
        custom = Boolean(settings.wallpaperAssetId);
      }
    }
  } catch (error) {
    // A blocked, full or corrupt cache must never stop the page from painting.
    // The application falls back to its own defaults and reconciles from
    // IndexedDB, which stays the source of truth.
  }

  if (theme === 'system') {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    theme = dark ? 'dark' : 'light';
  }

  root.setAttribute('data-boot-theme', theme);
  root.setAttribute('data-boot-gradient', gradient);
  if (custom) root.setAttribute('data-boot-custom', '');
  if (overlay > 0) root.style.setProperty('--boot-overlay', String(overlay / 100));
})();
