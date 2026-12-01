import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ITEMS, WEAPONS } from '../src/game/types.ts';
import { packRiderGear, unpackRiderGear } from '../src/net/RiderGear.ts';

test('all weapons and held items fit the original rider snapshot bytes', () => {
  for (const { id: weapon } of WEAPONS) {
    for (let heldCode = 0; heldCode <= ITEMS.length; heldCode++) {
      for (let status = 0; status < 8; status++) {
        const gear = packRiderGear(weapon, heldCode);
        // Keep attack/nitro in the flags byte and three effect bits in the item byte.
        const flags = (gear & 3) | 0x18;
        const itemBits = (gear >> 3) | ((gear & 4) << 5) | (status << 4);
        assert.deepEqual(unpackRiderGear(flags, itemBits), { weapon, heldCode });
        if (weapon < 8) {
          assert.equal(flags, (weapon & 3) | 0x18);
          assert.equal(itemBits, heldCode | ((weapon & 4) << 5) | (status << 4));
        }
      }
    }
  }
});
