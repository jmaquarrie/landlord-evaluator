import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { applyAppearance, followDevice, savedAppearance } from './lib/appearance.js';
import { startAppLog } from './os/appLog.js';

startAppLog();
applyAppearance(savedAppearance()); // before the first paint, so the colours don't change under you
followDevice();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
