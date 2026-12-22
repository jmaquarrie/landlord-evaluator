// Phone alerts on this browser: what it can do, and switching them on and off.
import { api } from './api.js';

const DEVICE_KEY = 'nectaros:alert-device';
const stored = () => { try { return localStorage.getItem(DEVICE_KEY); } catch { return null; } };
const store = (id) => { try { if (id) localStorage.setItem(DEVICE_KEY, id); else localStorage.removeItem(DEVICE_KEY); } catch { /* storage blocked */ } };

const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Why alerts can't be switched on here, or null when they can. */
export function pushProblem() {
  if (!window.isSecureContext) return 'https';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return window.Notification.permission === 'denied' ? 'blocked' : null;
  return ios() ? 'home-screen' : 'browser';
}

export function deviceName(ua = navigator.userAgent) {
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || ios() ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows computer' : /CrOS/.test(ua) ? 'Chromebook' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [device, browser].filter(Boolean).join(', ');
}

const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (sub, key) => { const k = sub.options?.applicationServerKey; return !k || String(new Uint8Array(k)) === String(key); };

async function subscription() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg?.pushManager ? reg.pushManager.getSubscription() : null;
}

/** The id of this browser in the list of devices, if alerts are on here. */
export async function thisDevice() {
  const id = stored();
  return id && await subscription().catch(() => null) ? id : null;
}

/** Asks for permission and joins. Must run from a press: phones ignore it otherwise. */
export async function turnOn(publicKey) {
  if (await window.Notification.requestPermission() !== 'granted') throw new Error('Alerts were not allowed. You can allow them for NectarOS in your phone or browser settings.');
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const device = await api.post('/api/push/devices', { subscription: sub.toJSON(), label: deviceName() });
  store(device.id);
  return device;
}

/** Stops alerts on this browser. The server is told first, while the person is still signed in. */
export async function turnOff() {
  const id = stored();
  const sub = await subscription().catch(() => null);
  if (!id && !sub) return;
  try { if (id) await api.del(`/api/push/devices/${encodeURIComponent(id)}`); } catch (err) { if (err.status !== 404 && err.status !== 401) throw err; } finally {
    // With no address left, nothing can arrive even if the server could not be told.
    await sub?.unsubscribe().catch(() => {});
    store(null);
  }
}

/** Opens the page an alert is about when the app is already open. */
export function listenForAlerts() {
  if (!('serviceWorker' in navigator)) return () => {};
  const open = (e) => { if (e.data?.type === 'nectar:open' && String(e.data.href).startsWith('#/')) location.hash = e.data.href; };
  navigator.serviceWorker.addEventListener('message', open);
  return () => navigator.serviceWorker.removeEventListener('message', open);
}
