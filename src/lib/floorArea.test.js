import { expect, it } from 'vitest';
import { pricePerSqFt } from './floorArea.js';

it('works out price per square foot, and only from a real floor area (F-489)', () => {
  expect(pricePerSqFt({ purchasePrice: 107639, floorArea: 100 })).toBeCloseTo(100, 6);
  expect(pricePerSqFt({ askingPrice: 53819.5, floorArea: 50 })).toBeCloseTo(100, 6);
  expect(pricePerSqFt({ askingPrice: 90000 })).toBeNull();
  expect(pricePerSqFt({ floorArea: 80 })).toBeNull();
});
