import type { WeaponType } from '../game/types';

const FIRST_EXTENDED_WEAPON = 8;
const ESCAPE_ITEM_CODE = 11;
const ITEM_CODES_PER_BANK = 16 - ESCAPE_ITEM_CODE;

/**
 * Packs the legacy 3 weapon bits and 4 item bits into one intermediate value.
 * Item codes 11–15 escape to weapons 8–10: the low two weapon bits pick the
 * weapon, while the third picks the item-code bank (0–4 or 5–9). This keeps
 * the 34-byte wire format and all existing weapon/item pairs unchanged.
 */
export function packRiderGear(weapon: WeaponType, heldCode: number): number {
  if (weapon < FIRST_EXTENDED_WEAPON) return (heldCode << 3) | weapon;
  const bank = heldCode >= ITEM_CODES_PER_BANK ? 4 : 0;
  const itemCode = ESCAPE_ITEM_CODE + (heldCode % ITEM_CODES_PER_BANK);
  return (itemCode << 3) | bank | (weapon - FIRST_EXTENDED_WEAPON);
}

export function unpackRiderGear(flags: number, itemBits: number): { weapon: number; heldCode: number } {
  const weaponLow = flags & 3;
  const bank = (itemBits >> 5) & 4;
  const itemCode = itemBits & 15;
  if (itemCode < ESCAPE_ITEM_CODE) return { weapon: weaponLow | bank, heldCode: itemCode };
  return {
    weapon: FIRST_EXTENDED_WEAPON + weaponLow,
    heldCode: itemCode - ESCAPE_ITEM_CODE + (bank ? ITEM_CODES_PER_BANK : 0),
  };
}
