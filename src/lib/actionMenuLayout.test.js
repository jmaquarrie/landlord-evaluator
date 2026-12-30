import { expect, it } from 'vitest';
import { actionMenuLayout } from './actionMenuLayout.js';

const viewport = { width: 800, height: 600 };
const button = { left: 300, right: 400, top: 390, bottom: 420 };

it('aligns short menus below the button and flips long menus above', () => {
  expect(actionMenuLayout(button, viewport, { height: 100 })).toMatchObject({ left: 136, top: 425 });
  expect(actionMenuLayout(button, viewport, { height: 250 })).toMatchObject({ left: 136, top: 135 });
  expect(actionMenuLayout(button, viewport, { start: true })).toMatchObject({ left: 300, top: 10, maxHeight: 375 });
});

it('fits the visible phone viewport with an open keyboard', () => {
  const phone = { width: 360, height: 300, offsetLeft: 12, offsetTop: 180 };
  expect(actionMenuLayout(button, phone, { wide: true })).toEqual({ width: 340, top: 190, left: 22, maxHeight: 195 });
});

it('clamps a context menu near the bottom right corner', () => {
  const corner = { left: 798, right: 798, top: 598, bottom: 598 };
  expect(actionMenuLayout(corner, viewport, { start: true, height: 120 })).toMatchObject({ left: 526, top: 470 });
});
