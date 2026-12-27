import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { applyAppearance, followDevice, savedAppearance } from './lib/appearance.js';
import { startAppLog } from './os/appLog.js';

startAppLog();
applyAppearance(savedAppearance()); // before the first paint, so the colours don't change under you
followDevice();

// Josh wants no pinch zoom on a phone. Safari on an iPhone ignores the page's own setting, so its pinch is stopped here.
// A map still zooms inside its own box, with its own touch handling.
if (window.matchMedia('(pointer: coarse)').matches) {
  document.addEventListener('gesturestart', (event) => event.preventDefault(), { passive: false });
}

// After a new deploy, an open tab may ask for a hashed JS chunk that no longer exists.
// Reload once (with a 30s cooldown so a real network outage can never loop).
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'nectar:chunk-reload';
    const last = Number(sessionStorage.getItem(key) || 0);
    if (Date.now() - last > 30000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
