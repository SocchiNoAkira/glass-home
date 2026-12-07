import { createRoot } from 'react-dom/client';
import { App } from '@/src/features/home/App';
import '@/src/styles/global.css';
import '@/src/styles/stage-1.css';
import '@/src/styles/stage-2a.css';
import '@/src/styles/stage-2b-1.css';
import '@/src/styles/stage-3.css';
import '@/src/styles/stage-4.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');

/**
 * Drops the pre-rendered backdrop that `index.html` paints before this bundle
 * has loaded.
 *
 * The application renders its own wallpaper on top of it, so this only frees an
 * extra full-screen layer — but it must not run before the first commit, or the
 * screen would fall back to the bare page background for a frame.
 */
function dropBootBackdrop(): void {
  const boot = document.getElementById('glass-home-boot');
  if (!boot) return;
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    boot.remove();
  };
  // Two frames: the first is the one the application commits into, the second
  // is the first one that is guaranteed to have been presented.
  window.requestAnimationFrame(() => window.requestAnimationFrame(remove));
  // A background tab never runs animation frames; do not keep the layer alive.
  window.setTimeout(remove, 1000);
}

createRoot(root).render(<App />);
dropBootBackdrop();
