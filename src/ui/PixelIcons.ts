import type { AnimalSpecies } from '../game/AnimalSystem';
import type { ItemType, WeaponType } from '../game/types';
import type { WeatherId } from '../game/WeatherSystem';

export type TacticalIconId =
  | 'ctl_jump'
  | 'ctl_sprint'
  | 'ctl_break'
  | 'ctl_place'
  | 'ctl_interact'
  | 'ctl_dismount'
  | 'ctl_mount'
  | 'ctl_return_track'
  | 'ctl_nitro'
  | 'ctl_brake'
  | 'ctl_wheelie'
  | 'ctl_attack'
  | 'ctl_aim'
  | 'ctl_cam_eye'
  | 'ctl_item_use'
  | 'ctl_stash'
  | 'ctl_weapon_swap'
  | 'ctl_skill_cast'
  | 'ctl_build_mode'
  | 'ctl_mode_swap'
  | 'ctl_clear'
  | 'weapon_wand'
  | 'weapon_feather_duster'
  | 'weapon_soup_ladle'
  | 'weapon_palm_fan'
  | 'ticket'
  | 'target'
  | 'arcade'
  | 'temple'
  | 'compass'
  | 'handshake'
  | 'gear'
  | 'crown'
  | 'meteor'
  | 'vortex'
  | 'gem'
  | 'ice'
  | 'brick'
  | 'trophy'
  | 'sword'
  | 'orb'
  | 'star'
  | 'pushpin'
  | 'emote_wheel'
  | 'emote_dance'
  | 'emote_fold_arms'
  | 'emote_phone'
  | 'emote_sit'
  | 'emote_yes'
  | 'emote_no'
  | 'close'
  | 'emote_roll'
  | 'emote_zombie'
  | 'stance_crouch'
  | 'stance_prone'
  | 'stance_slide';

type LegacyPixelIconId =
  | 'edit'
  | 'soundOn'
  | 'soundOff'
  | 'gyro'
  | 'regroup'
  | 'upload'
  | 'reset'
  | 'skull'
  | 'flame'
  | 'bolt'
  | 'wheelie'
  | 'brake'
  | 'arrowLeft'
  | 'arrowRight'
  | 'flag'
  | 'crate'
  | 'fuel'
  | 'warning'
  | 'truck'
  | 'bike'
  | 'blast'
  | 'globe'
  | 'home'
  | 'lock'
  | 'unlock'
  | 'copy'
  | 'dice'
  | 'door'
  | 'weather_clear'
  | 'weather_sunset'
  | 'weather_storm'
  | 'weather_fog'
  | 'weather_snow'
  | 'item_rpg'
  | 'item_airstrike'
  | 'item_sniper'
  | 'item_police'
  | 'item_turbo'
  | 'item_trap'
  | 'item_magnet'
  | 'item_banana'
  | 'animal_cow'
  | 'animal_sheep'
  | 'animal_dog'
  | 'animal_boar'
  | 'animal_goose'
  | 'weapon_fist'
  | 'weapon_bat'
  | 'weapon_chain'
  | 'weapon_stool'
  | 'weapon_pan'
  | 'weapon_scallion'
  | 'weapon_deliverybox'
  | 'walk'
  | 'cube'
  | 'pickaxe'
  | 'road'
  | 'server'
  | 'user'
  | 'coin'
  | 'shop'
  | 'shield'
  | 'terminal'
  | 'sparkle'
  | 'blueprint'
  | 'bag'
  | 'harvest'
  | 'map'
  | 'pin'
  | 'teleport'
  | 'intruder'
  | 'avatarStudio'
  | 'camera';

export type PixelIconId = LegacyPixelIconId | TacticalIconId;

/**
 * Clean 24x24 PUBG-inspired tactical geometric SVG icons (`shape-rendering="geometricPrecision"`).
 * Designed with `currentColor` for high contrast at 18px-28px on dark translucent slate-navy glass.
 */
const TACTICAL_ICON_BODIES: Readonly<Record<TacticalIconId, string>> = {
  // Authentic PUBG Mobile jump silhouette: airborne leap over ground line (Jump)
  ctl_jump:
    '<circle cx="13.6" cy="4.2" r="2.2" fill="currentColor"/>' +
    '<path d="M12.5 7.6L10.3 12.6" stroke="currentColor" stroke-width="3.1" stroke-linecap="round"/>' +
    '<path d="M12.7 8.4l3.7-1.6 2.2-3.2M11.6 8.6l-3.6-.8-2.3-2.3" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.8 12.5l5.1-1.1-1.1 4.3M10.0 12.7l-2.3 2.5-2.3 2.0" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M4.6 21h14.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" opacity="0.68"/>',

  // Forward-leaning runner + speed streaks (Sprint / Joystick Sprint-Lock)
  ctl_sprint:
    '<circle cx="15.8" cy="4.9" r="2.1" fill="currentColor"/>' +
    '<path d="M14.2 7.8L10.6 13.4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M13.6 9l3.6 1.5 2.4-1.2M12.8 9.2l-3.6-.5-1.8 2.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.8 13.4l4.5 1.4 1.2 4.7M10.5 13.4l-2.9 3.4-2.8 2.4" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.5 8h4.5M2 12h3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>',

  // Bold pickaxe + impact shatter sparks (Break / Primary Mine-Strike)
  ctl_break:
    '<path d="M14.2 9.8L4.6 19.4" stroke="currentColor" stroke-width="2.7" stroke-linecap="round"/>' +
    '<path d="M6.8 4.4C11.7 2.8 16.4 4.3 18.8 8.2c1.6 2.5 2 5.4 1 8.5-2-2.5-4-4.9-6-6.5-2.2-1.8-4.4-3.4-7-5.8Z" fill="currentColor"/>' +
    '<path d="M15.4 8.6l1.7-1.7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
    '<path d="M18.6 18.4l2.2 1.2M16.2 19.6l.8 2M20.6 15.2l1.8.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.8"/>',

  // Isometric voxel cube with crisp + badge (Place Block)
  ctl_place:
    '<polygon points="9.8,3 16.4,6.7 9.8,10.4 3.2,6.7" fill="currentColor" fill-opacity="0.88" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
    '<polygon points="3.2,6.7 9.8,10.4 9.8,17.8 3.2,14.1" fill="currentColor" fill-opacity="0.42" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>' +
    '<path d="M16.4 6.7v4.7M9.8 17.8l2.7-1.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M17.5 13.5v7M14 17h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',

  // Open hand / finger activating target ring (PUBG Interact)
  ctl_interact:
    '<path d="M6.5 8a4.5 4.5 0 0 1 9 0" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" opacity="0.75"/>' +
    '<circle cx="11" cy="5.6" r="1.1" fill="currentColor" opacity="0.65"/>' +
    '<path d="M9.5 15V8.6a1.5 1.5 0 0 1 3 0v4.5m0-1.1a1.4 1.4 0 0 1 2.8 0v1.5m0-.8a1.4 1.4 0 0 1 2.8 0v2.8c0 3.3-2.1 5.6-5.3 5.6h-1.4c-2.1 0-3.8-1-5-2.7l-1.9-2.9a1.4 1.4 0 0 1 2.3-1.6l2.7 2.2" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>',

  // Authentic PUBG Mobile exit-vehicle icon: open portal frame + outward arrow (Exit Bike)
  ctl_dismount:
    '<path d="M12 7.6V5.4a1.6 1.6 0 0 0-1.6-1.6H5.2a1.6 1.6 0 0 0-1.6 1.6v13.2a1.6 1.6 0 0 0 1.6 1.6h5.2a1.6 1.6 0 0 0 1.6-1.6v-2.2" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M9.6 10.4h5.6V7.4l5.8 4.6-5.8 4.6v-3H9.6a1.1 1.1 0 0 1-1.1-1.1v-1a1.1 1.1 0 0 1 1.1-1.1Z" fill="currentColor"/>',

  // Side-view motorcycle + bold downward mount arrow onto seat (Mount / Enter Bike)
  ctl_mount:
    '<path d="M8.7 2.8a1.2 1.2 0 0 1 2.4 0v3.5h2.5L9.9 10.5 6.2 6.3h2.5V2.8Z" fill="currentColor"/>' +
    '<circle cx="5.8" cy="18.1" r="2.65" stroke="currentColor" stroke-width="1.95"/>' +
    '<circle cx="18.2" cy="18.1" r="2.65" stroke="currentColor" stroke-width="1.95"/>' +
    '<path d="M4.2 12.6c1.5 0 2.5.8 4.0.8h2.6c1.1 0 2.1-1.8 3.6-1.8h2.1l-1.5 3.1-1.5 2.7H9.9l-.7-2.7-5-1.1a.5.5 0 0 1 0-1Z" fill="currentColor"/>' +
    '<path d="M14.8 10.6l3.4 7.5M13.6 10.3h2.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',

  // Highway road lane + sharp U-turn arrow (Return to Track)
  ctl_return_track:
    '<path d="M3 20.5L6.2 4.5M12.4 20.5l-1.5-7.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" opacity="0.72"/>' +
    '<path d="M7.6 19.2v-2.4M8.1 14v-2.2M8.6 9V7.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.75"/>' +
    '<path d="M19.2 19.5v-9a4.2 4.2 0 0 0-8.4 0v1.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M8.1 9.6l2.7 2.8 2.8-2.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',

  // Twin-chevron + hollow-core turbo thruster flame (Nitro Boost)
  ctl_nitro:
    '<path d="M6.5 9.2L12 3.8l5.5 5.4" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M7.6 13.6L12 9.2l4.4 4.4" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.78"/>' +
    '<path d="M12 12.2c2.8 2.2 4.5 4.3 4.5 6.4a4.5 4.5 0 0 1-9 0c0-2.1 1.7-4.2 4.5-6.4Zm0 3.7c-1.1.9-1.8 1.9-1.8 2.8a1.8 1.8 0 0 0 3.6 0c0-.9-.7-1.9-1.8-2.8Z" fill="currentColor" fill-rule="evenodd"/>',

  // Brake disc + dual caliper pads + stop bar (Brake / Handbrake)
  ctl_brake:
    '<circle cx="12" cy="10.5" r="5.8" stroke="currentColor" stroke-width="2.1"/>' +
    '<circle cx="12" cy="10.5" r="1.8" fill="currentColor"/>' +
    '<path d="M4.2 6.2a8.9 8.9 0 0 0 0 8.6M19.8 6.2a8.9 8.9 0 0 1 0 8.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M5 20h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',

  // Tilted front-wheel-up bike + upward lift arc (Wheelie / Stunt)
  ctl_wheelie:
    '<circle cx="6.5" cy="18" r="2.6" stroke="currentColor" stroke-width="2"/>' +
    '<circle cx="17.8" cy="11" r="2.4" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M6.5 18l5-3.2 2.2-4.8 4.1 1M8.2 13.4l3.8-2.4M12.6 7.6l2.5-1.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3 21h9.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.55"/>' +
    '<path d="M15.4 20.5a6.5 6.5 0 0 0 4.6-4.7M17.8 16.8l2.2-1.2.8 2.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>',

  // Tactical melee strike sweep + impact burst (Primary Riding Attack)
  ctl_attack:
    '<path d="M3.5 19.2C5.2 11.4 10.8 5.6 19.2 3.8c-5.4 3.4-9.2 8.2-11.2 14.8l-4.5.6Z" fill="currentColor"/>' +
    '<path d="M4.2 12.5C6.2 8.6 9.2 5.8 13 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.6"/>' +
    '<path d="M16.2 10.6l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2 1.2-3Z" fill="currentColor"/>',

  // ADS scope crosshair circle + 4 inner ticks (Aim / Scope)
  ctl_aim:
    '<circle cx="12" cy="12" r="7.4" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M12 2.2v4.3M12 17.5v4.3M2.2 12h4.3M17.5 12h4.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="12" r="1.6" fill="currentColor"/>',

  // PUBG free-look eye with orbital switch arrows (Camera FPP/TPP)
  ctl_cam_eye:
    '<path d="M3.2 12c2.1-3.8 5.2-5.6 8.8-5.6s6.7 1.8 8.8 5.6c-2.1 3.8-5.2 5.6-8.8 5.6S5.3 15.8 3.2 12Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12" r="2.7" fill="currentColor"/>' +
    '<path d="M6.5 4.2a9.6 9.6 0 0 1 11.3.2M16 2.6l2.2 2-2.6 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.72"/>' +
    '<path d="M17.5 19.8a9.6 9.6 0 0 1-11.3-.2M8 21.4l-2.2-2 2.6-1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.72"/>',

  // Tactical gadget/supply crate trigger icon (Use Item fallback)
  ctl_item_use:
    '<path d="M8.5 7.5V5.6a1.8 1.8 0 0 1 1.8-1.8h3.4a1.8 1.8 0 0 1 1.8 1.8v1.9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<rect x="3.5" y="7.5" width="17" height="12.5" rx="2.4" stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M3.5 12h17" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M7.2 12v8M16.8 12v8" stroke="currentColor" stroke-width="1.4" opacity="0.45"/>' +
    '<rect x="10" y="10.2" width="4" height="3.6" rx="0.8" fill="currentColor"/>',

  // Tactical backpack with inward down-arrow (Stash to Bag)
  ctl_stash:
    '<path d="M8.5 6.5V5a2.5 2.5 0 0 1 2.5-2.5h2A2.5 2.5 0 0 1 15.5 5v1.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M5.2 10.5a4 4 0 0 1 4-4h5.6a4 4 0 0 1 4 4v8.2a2.2 2.2 0 0 1-2.2 2.2H7.4a2.2 2.2 0 0 1-2.2-2.2v-8.2Z" stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M3.2 13v4M20.8 13v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.65"/>' +
    '<path d="M12 9.5v7.2M9.2 14.2L12 17l2.8-2.8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',

  // Opposing cycle arrows with melee blade core (Switch Weapon)
  ctl_weapon_swap:
    '<path d="M5.2 9.2A7.8 7.8 0 0 1 18.4 6.8M18.8 3.6l.2 3.6-3.6-.3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M18.8 14.8a7.8 7.8 0 0 1-13.2 2.4M5.2 20.4l-.2-3.6 3.6.3" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M8.5 15.5l7.2-7.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
    '<path d="M9.6 12.2l2.2 2.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

  // Tactical lightning-burst reticle (Skill Cast / Skill Tray)
  ctl_skill_cast:
    '<path d="M3.5 8V5.5a2 2 0 0 1 2-2H8M16 3.5h2.5a2 2 0 0 1 2 2V8M20.5 16v2.5a2 2 0 0 1-2 2H16M8 20.5H5.5a2 2 0 0 1-2-2V16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" opacity="0.72"/>' +
    '<path d="M13.2 5.2L7.8 12.6h4l-1 6.2 5.4-7.4h-4l1-6.2Z" fill="currentColor"/>',

  // Isometric voxel cube + tactical wrench silhouette (Build/Skill Mode Toggle)
  ctl_build_mode:
    '<polygon points="7.5,7.2 12.5,10 7.5,12.8 2.5,10" fill="currentColor" fill-opacity="0.88" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<polygon points="2.5,10 7.5,12.8 7.5,18.4 2.5,15.6" fill="currentColor" fill-opacity="0.45" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<polygon points="12.5,10 7.5,12.8 7.5,18.4 12.5,15.6" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<path d="M15.8 4.2v2.8h4V4.2a3.3 3.3 0 1 1-4 0Z" fill="currentColor"/>' +
    '<path d="M17.8 10v9.6" stroke="currentColor" stroke-width="2.7" stroke-linecap="round"/>',

  // Opposing horizontal swap arrows (Swap Attack / Build Primary Slot)
  ctl_mode_swap:
    '<path d="M4.5 8.5h14.2M14.8 4.8l4.2 3.7-4.2 3.7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M19.5 15.5H5.3M9.2 11.8L5 15.5l4.2 3.7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',

  // Trash bin with clear-X silhouette (Clear Built Blocks)
  ctl_clear:
    '<path d="M4.5 7h15M9 7V5a1.2 1.2 0 0 1 1.2-1.2h3.6A1.2 1.2 0 0 1 15 5v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M6.2 7l1 12.2a2 2 0 0 0 2 1.8h5.6a2 2 0 0 0 2-1.8L17.8 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity="0.14"/>' +
    '<path d="M9.8 11.4l4.4 4.4M14.2 11.4l-4.4 4.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

  // Magic Wand (AV棒) melee weapon: rounded ribbed dome head, flexible ribbed neck, tapered ergonomic handle with LCD mark, angled 45°
  weapon_wand:
    '<g transform="rotate(45 12 12)">' +
    '<path d="M6.3 4.2a4.6 4.6 0 0 0 0 4.2M17.7 4.2a4.6 4.6 0 0 1 0 4.2" stroke="#ff85c0" stroke-width="1.35" stroke-linecap="round" opacity="0.9"/>' +
    '<ellipse cx="12" cy="5.6" rx="4.1" ry="4.0" fill="#ff74b8"/>' +
    '<ellipse cx="10.7" cy="4.2" rx="1.4" ry="1.0" fill="#ffd6ec" opacity="0.92"/>' +
    '<path d="M8.6 6.8h6.8" stroke="#c2185b" stroke-width="1" stroke-linecap="round" opacity="0.55"/>' +
    '<rect x="10.1" y="9.2" width="3.8" height="3.2" rx="0.8" fill="#cbd5e1"/>' +
    '<path d="M9.8 10.2h4.4M9.8 11.5h4.4" stroke="#64748b" stroke-width="0.9" stroke-linecap="round"/>' +
    '<path d="M9.7 12.4h4.6l.5 4.1c.1 1.4-.3 3.4-.9 5.1-.2.6-.7 1-1.4 1h-1c-.7 0-1.2-.4-1.4-1-.6-1.7-1-3.7-.9-5.1l.5-4.1Z" fill="#f8fafc" stroke="#94a3b8" stroke-width="0.7" stroke-linejoin="round"/>' +
    '<rect x="9.6" y="12.2" width="4.8" height="1.2" rx="0.5" fill="#ff85c0"/>' +
    '<rect x="10.7" y="14.4" width="2.6" height="2.4" rx="0.6" fill="#0f172a"/>' +
    '<rect x="11.2" y="14.9" width="1.6" height="1.1" rx="0.3" fill="#38e2d4"/>' +
    '<circle cx="12" cy="18.5" r="0.9" fill="#ff3b8d"/>' +
    '</g>',

  weapon_feather_duster:
    '<path d="M5 21l7-9.9" stroke="#d59b62" stroke-width="2.8" stroke-linecap="round"/>' +
    '<path d="M10.3 13C6 10 7.8 5.7 12.9 2.5c-.6 2 .1 4 .4 5.4C15 4.6 17.9 3 21 2.7c-.8 4-2.3 6.4-4.6 7.4 1.6-.1 2.7-.1 3.8-.5-2.8 4.1-6.6 5.6-9.9 3.4Z" fill="#c77550" stroke="#f0b784" stroke-width="1.2" stroke-linejoin="round"/>' +
    '<path d="M11.3 12.8l6.5-7.3" stroke="#f0b784" stroke-linecap="round"/>' +
    '<path d="M8.9 15.6l-1.2-.9" stroke="#c6493e" stroke-width="2" stroke-linecap="round"/>',

  weapon_soup_ladle:
    '<path d="M6 21.5l5.6-8.7c.6-.8 1.5-1.2 2.7-1.2" stroke="#c3d7df" stroke-width="2.5" stroke-linecap="round"/>' +
    '<path d="M5.7 21l3.4-5.2" stroke="#64b9a9" stroke-width="3.3" stroke-linecap="round"/>' +
    '<ellipse cx="15.5" cy="7.9" rx="6.1" ry="4.9" transform="rotate(-26 15.5 7.9)" fill="#738fa5" stroke="#dce9f1" stroke-width="1.7"/>' +
    '<path d="M12.7 6.8c.9-1.2 2.5-1.8 3.8-1.7" stroke="#edf6fc" stroke-width="1.3" stroke-linecap="round"/>',

  weapon_palm_fan:
    '<path d="M12 21.6l.2-7.2" stroke="#b5824d" stroke-width="2.7" stroke-linecap="round"/>' +
    '<path d="M12.1 17.1C9.9 15.3 3.2 12.6 3.2 7.9 3.2 4 7.8 2.5 12 3.4c4.6-1.3 9 .7 9 4.6 0 4.6-6.4 7.2-8.9 9.1Z" fill="#e5c27c" stroke="#bd5143" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M12.1 15.8 7.3 6.6m4.8 9.2.1-10.6m-.1 10.6 4.7-9.2" stroke="#a37b38" stroke-width="1.15" stroke-linecap="round"/>',

  // Teleport / transit ticket stub with side notches & perforation
  ticket:
    '<path d="M3 7.2a1.8 1.8 0 0 1 1.8-1.8h14.4A1.8 1.8 0 0 1 21 7.2v2.4a2.4 2.4 0 0 0 0 4.8v2.4a1.8 1.8 0 0 1-1.8 1.8H4.8A1.8 1.8 0 0 1 3 16.8v-2.4a2.4 2.4 0 0 0 0-4.8V7.2Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M9.4 6.2v2.1M9.4 10.9v2.2M9.4 15.7v2.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.72"/>' +
    '<path d="M14.8 9.2l.8 1.9 2 .2-1.5 1.3.4 2-1.7-1-1.7 1 .4-2-1.5-1.3 2-.2.8-1.9Z" fill="currentColor"/>',

  // Center-on-self tactical target reticle
  target:
    '<circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.12"/>' +
    '<circle cx="12" cy="12" r="3.4" stroke="currentColor" stroke-width="1.7"/>' +
    '<circle cx="12" cy="12" r="1.4" fill="currentColor"/>' +
    '<path d="M12 2.2v3M12 18.8v3M2.2 12h3M18.8 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

  // Arcade / slot cabinet silhouette with 3 reel pips & lever
  arcade:
    '<rect x="3.5" y="4" width="14.5" height="16" rx="2.4" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.14"/>' +
    '<rect x="6" y="7" width="9.5" height="5.2" rx="1" stroke="currentColor" stroke-width="1.6" fill="currentColor" fill-opacity="0.22"/>' +
    '<path d="M9.2 7v5.2M12.3 7v5.2" stroke="currentColor" stroke-width="1.3" opacity="0.75"/>' +
    '<path d="M7.2 15.6h7.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M18 11.5h2.2V7.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="20.2" cy="6.6" r="1.5" fill="currentColor"/>',

  // Classical sanctuary / relic temple with pediment & 3 columns
  temple:
    '<path d="M3.2 9.2L12 3.4l8.8 5.8H3.2Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.24"/>' +
    '<path d="M6.4 9.5v8M12 9.5v8M17.6 9.5v8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>' +
    '<path d="M3.2 17.8h17.6M2.2 20.4h19.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',

  // Navigation compass with cardinal bezel & NE/SW needle
  compass:
    '<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.12"/>' +
    '<polygon points="15.8,8.2 13.4,13.4 8.2,15.8 10.6,10.6" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="currentColor" fill-opacity="0.28"/>' +
    '<polygon points="15.8,8.2 13.4,13.4 10.6,10.6" fill="currentColor"/>' +
    '<circle cx="12" cy="12" r="1.2" fill="currentColor"/>',

  // Co-op handshake / linked pair emblem
  handshake:
    '<path d="M2.6 10.4l3.5-3.5a2.1 2.1 0 0 1 2.8-.1l2.5 2.1h2.4a2 2 0 0 1 1.4.6l3.2 3.2a1.7 1.7 0 0 1-2.4 2.4l-1.5-1.5" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" fill="currentColor" fill-opacity="0.14"/>' +
    '<path d="M21.4 10.4l-3.5-3.5a2.1 2.1 0 0 0-2.8-.1l-2.3 1.9" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M5.4 13.2l3.8 3.8a1.9 1.9 0 0 0 2.7 0l3.7-3.7" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M9.6 15.2l1.6 1.6M12.2 13.9l1.6 1.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.8"/>',

  // Precision 8-tooth settings cogwheel
  gear:
    '<circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="12" r="6.4" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.14"/>',

  // 3-peak royal crown with jewel pips
  crown:
    '<path d="M3.2 17.6L4.4 7.8l4.4 4.1L12 5.4l3.2 6.5 4.4-4.1 1.2 9.8H3.2Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.24"/>' +
    '<path d="M4.2 20h15.6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>' +
    '<circle cx="12" cy="14.2" r="1.2" fill="currentColor"/>',

  // Blazing diagonal meteor core with speed trails
  meteor:
    '<circle cx="8.6" cy="15.4" r="4.4" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.28"/>' +
    '<circle cx="8" cy="16" r="1.6" fill="currentColor"/>' +
    '<path d="M12 11.4l8.6-8.2M8.2 9.2l6.2-5.9M14.8 15.8l5.9-6.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M11.6 14.2l5.2-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.65"/>',

  // Arcane vortex spiral swirl
  vortex:
    '<path d="M12 12c0-1.6 1.5-2.6 2.9-2.2 2 .6 2.8 3 1.9 5-1.2 2.6-4.5 3.7-7.2 2.4-3.3-1.6-4.6-5.7-2.9-9.1 1.9-3.9 6.8-5.4 10.8-3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M12 12c0 1.6-1.5 2.6-2.9 2.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" opacity="0.8"/>' +
    '<circle cx="12" cy="12" r="1.5" fill="currentColor"/>',

  // Faceted cut crystal gem
  gem:
    '<polygon points="6.4,4.2 17.6,4.2 21,9.4 12,20.2 3,9.4" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.18"/>' +
    '<path d="M3.4 9.4h17.2M8.5 4.4l-1.3 5 4.8 10.6M15.5 4.4l1.3 5L12 20" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" opacity="0.85"/>',

  // Hexagonal frost / ice crystal
  ice:
    '<path d="M12 2.5v19M3.8 7.25l16.4 9.5M20.2 7.25l-16.4 9.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M9.6 4.8L12 7l2.4-2.2M9.6 19.2L12 17l2.4 2.2M4.6 10.4L7.6 9.5 6.8 6.5M19.4 13.6l-3 .9.8 3M19.4 10.4l-3-.9.8-3M4.6 13.6l3 .9-.8 3" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>',

  // Staggered masonry brick block (build mode)
  brick:
    '<rect x="2.8" y="4.5" width="18.4" height="15" rx="1.8" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M2.8 9.5h18.4M2.8 14.5h18.4M9 4.5v5M15.2 9.5v5M9 14.5v5" stroke="currentColor" stroke-width="1.75"/>',

  // Championship trophy cup
  trophy:
    '<path d="M7 4h10v5.5a5 5 0 0 1-10 0V4Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>' +
    '<path d="M7 5.8H4.2a1.5 1.5 0 0 0-1.5 1.5v1.2a3.3 3.3 0 0 0 3.3 3.3H7M17 5.8h2.8a1.5 1.5 0 0 1 1.5 1.5v1.2a3.3 3.3 0 0 1-3.3 3.3H17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M12 14.5v4.5M8.2 19.8h7.6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',

  // Crossed tactical swords / combat blade
  sword:
    '<path d="M14.5 3.6l5.9-.2-.2 5.9-8.8 8.8-5.7-5.7 8.8-8.8Z" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" fill="currentColor" fill-opacity="0.22"/>' +
    '<path d="M4.2 14.8l5 5M6.7 17.3L3.4 20.6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M11.6 9.8l5.2-3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.72"/>',

  // Arcane crystal orb on pedestal
  orb:
    '<circle cx="12" cy="10.2" r="6.6" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.2"/>' +
    '<path d="M8.8 8.4a3.8 3.8 0 0 1 4.2-1.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.88"/>' +
    '<circle cx="13.8" cy="11.2" r="1.3" fill="currentColor"/>' +
    '<path d="M7.6 19.6h8.8M9.2 17.1l1 2.5M14.8 17.1l-1 2.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',

  // Celestial 4-point crit burst star
  star:
    '<path d="M12 2.4l2.4 6.6 6.8.6-5.2 4.3 1.7 6.7-5.7-3.7-5.7 3.7 1.7-6.7-5.2-4.3 6.8-.6L12 2.4Z" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" fill="currentColor" fill-opacity="0.24"/>',

  // Angled pushpin / marker tack
  pushpin:
    '<path d="M14.4 3.4l6.2 6.2-1.8 1.8-1.4-.6-3.7 3.7.8 2.4-1.6 1.6-4.2-4.2-5.1 5.1-1.2-1.2 5.1-5.1-4.2-4.2 1.6-1.6 2.4.8 3.7-3.7-.6-1.4 1.8-1.8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="currentColor" fill-opacity="0.24"/>',

  // Expressive waving figure with motion arcs (Emote Wheel trigger)
  emote_wheel:
    '<circle cx="10.5" cy="5.4" r="2.2" fill="currentColor"/>' +
    '<path d="M10.5 9v6.2M10.5 15.2l-2.8 5.2M10.5 15.2l2.8 5.2" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.5 10.6l-3.8 2.6M10.5 10.4l4.7-2.3 2.4-3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M19.8 3.6a3.4 3.4 0 0 1 .4 4.2M16.2 2.4a2.6 2.6 0 0 1 2.2-.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.78"/>',

  // Beamed eighth notes + groove arcs (Dance emote)
  emote_dance:
    '<path d="M9.5 17.2V6.6l9.5-2.2v10.4" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M9.5 10.1l9.5-2.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    '<ellipse cx="7.2" cy="17.6" rx="2.7" ry="2.1" transform="rotate(-14 7.2 17.6)" fill="currentColor"/>' +
    '<ellipse cx="16.7" cy="15.2" rx="2.7" ry="2.1" transform="rotate(-14 16.7 15.2)" fill="currentColor"/>' +
    '<path d="M3.6 9.8a3.2 3.2 0 0 1 1.8-2.8M20.8 18.6a3 3 0 0 1-1.6 2.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.65"/>',

  // Torso with crossed forearms (Fold Arms emote)
  emote_fold_arms:
    '<circle cx="12" cy="5.5" r="2.5" fill="currentColor"/>' +
    '<path d="M5.4 13.4c.5-2.4 2.4-4 4.8-4h3.6c2.4 0 4.3 1.6 4.8 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M5.2 14.2h13.6a1.7 1.7 0 0 1 0 3.4H5.2a1.7 1.7 0 0 1 0-3.4Z" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.26"/>' +
    '<path d="M9.6 14.3l4.6 3.2M14.4 14.3l-2.1 1.5M7.8 17.8v2.6M16.2 17.8v2.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',

  // Sleek rounded smartphone with signal arc (Phone emote)
  emote_phone:
    '<rect x="6.2" y="3.2" width="11.6" height="17.6" rx="2.4" stroke="currentColor" stroke-width="2" fill="currentColor" fill-opacity="0.16"/>' +
    '<path d="M10.2 6h3.6M9 10.2h6M9 13.4h4.2M10.6 17.8h2.8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>' +
    '<path d="M19.8 6.4a3.2 3.2 0 0 1 0 4.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity="0.75"/>',

  // Side-profile seated silhouette on stool (Sit emote)
  emote_sit:
    '<circle cx="9.2" cy="5.4" r="2.3" fill="currentColor"/>' +
    '<path d="M9 8.8l-.6 5.6h6.4l1.8 5.8" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M8.8 10.6l4.6 1.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M5.2 16.8h8.6M7.2 16.8v3.6M12.2 16.8v3.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>',

  // Crisp affirmative check ring (Yes / Nod emote)
  emote_yes:
    '<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.14"/>' +
    '<path d="M7.8 12.2l3 3.1 5.6-6.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',

  // Crisp negative cross ring (No / Shake Head emote)
  emote_no:
    '<circle cx="12" cy="12" r="8.6" stroke="currentColor" stroke-width="1.9" fill="currentColor" fill-opacity="0.14"/>' +
    '<path d="M8.6 8.6l6.8 6.8M15.4 8.6l-6.8 6.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',

  // Crisp close X
  close:
    '<path d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',

  // Circular dodge-roll tumble arrow + ground streak (Roll action)
  emote_roll:
    '<path d="M18.4 13.2A6.6 6.6 0 1 1 15.6 6.3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M15.2 3.2l1.6 3.8-4.1.2" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12.2" r="2.2" fill="currentColor" opacity="0.85"/>' +
    '<path d="M3.2 19.6h7.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" opacity="0.65"/>',

  // Stylized geometric undead skull (Zombie walk emote)
  emote_zombie:
    '<path d="M5.4 11.4a6.6 6.6 0 1 1 13.2 0c0 2.3-1.1 4-2.5 5v2.4a1.4 1.4 0 0 1-1.4 1.4H9.3a1.4 1.4 0 0 1-1.4-1.4v-2.4c-1.4-1-2.5-2.7-2.5-5Z" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" fill="currentColor" fill-opacity="0.18"/>' +
    '<circle cx="9.2" cy="11.4" r="1.5" fill="currentColor"/>' +
    '<circle cx="14.8" cy="11.4" r="1.5" fill="currentColor"/>' +
    '<path d="M10.4 17.6v2.4M13.6 17.6v2.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',

  // Authentic PUBG crouching tactical silhouette over ground line (Crouch / Slide)
  stance_crouch:
    '<circle cx="14.2" cy="5.8" r="2.2" fill="currentColor"/>' +
    '<path d="M13.2 8.9l-2.6 4.4" stroke="currentColor" stroke-width="3.0" stroke-linecap="round"/>' +
    '<path d="M12.6 9.9l3.6 1.2 2.2-.5" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.6 13.3l4.6 1.2-1.2 4.3M10.2 13.5l-2.8 3.2 2.4 2.1" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M4.2 20.6h15.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.65"/>',

  // Authentic PUBG prone / low-crawl silhouette near ground line (Prone / Crawl)
  stance_prone:
    '<circle cx="18.2" cy="11.2" r="2.1" fill="currentColor"/>' +
    '<path d="M9.6 15.8l5.8-1.4" stroke="currentColor" stroke-width="3.0" stroke-linecap="round"/>' +
    '<path d="M15.4 14.5l2.2 3.2 2.8-.2" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M9.6 15.8l-5.8 1.5M9.8 16.4l-4.6 2.1" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3.2 20.2h17.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.65"/>',

  // Tactical sprint-slide silhouette with extended lead leg & speed streak (Slide)
  stance_slide:
    '<circle cx="8.6" cy="7.4" r="2.1" fill="currentColor"/>' +
    '<path d="M9.2 10.2l2.8 4.4" stroke="currentColor" stroke-width="2.9" stroke-linecap="round"/>' +
    '<path d="M9.8 11.2l-3.4 2.4M10.4 11.4l3.8-.6" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M12.0 14.6l7.8 2.6M11.6 14.8l-1.4 3.4 3.4.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.6 16.4h4.2M3.6 20.2h16.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.68"/>',
};

/**
 * Handcrafted 16x16 pixel-art SVG primitives (`shape-rendering="crispEdges"`).
 * Utility/HUD icons inherit `currentColor`; arcade items, animals & alerts use
 * high-contrast retro pixel palettes so they read crisply on dark HUD surfaces.
 */
const ICON_BODIES: Readonly<Record<LegacyPixelIconId, string>> = {
  // --- Utility & HUD icons (currentColor) ---
  edit:
    '<g fill="currentColor">' +
    '<rect x="11" y="1" width="3" height="2"/><rect x="12" y="2" width="3" height="3"/>' +
    '<rect x="9" y="3" width="3" height="3"/><rect x="7" y="5" width="3" height="3"/>' +
    '<rect x="5" y="7" width="3" height="3"/><rect x="3" y="9" width="3" height="3"/>' +
    '<rect x="2" y="11" width="3" height="3"/><rect x="1" y="13" width="2" height="2"/>' +
    '</g>',

  soundOn:
    '<g fill="currentColor">' +
    '<rect x="1" y="6" width="3" height="4"/><rect x="4" y="4" width="2" height="8"/>' +
    '<rect x="6" y="2" width="2" height="12"/><rect x="10" y="5" width="1" height="6"/>' +
    '<rect x="12" y="3" width="1" height="10"/><rect x="14" y="5" width="1" height="6"/>' +
    '</g>',

  soundOff:
    '<g fill="currentColor">' +
    '<rect x="1" y="6" width="3" height="4"/><rect x="4" y="4" width="2" height="8"/>' +
    '<rect x="6" y="2" width="2" height="12"/>' +
    '<rect x="10" y="4" width="2" height="2"/><rect x="14" y="4" width="2" height="2"/>' +
    '<rect x="11" y="6" width="4" height="4"/>' +
    '<rect x="10" y="10" width="2" height="2"/><rect x="14" y="10" width="2" height="2"/>' +
    '</g>',

  gyro:
    '<g fill="currentColor">' +
    '<rect x="5" y="1" width="6" height="2"/><rect x="5" y="13" width="6" height="2"/>' +
    '<rect x="1" y="5" width="2" height="6"/><rect x="13" y="5" width="2" height="6"/>' +
    '<rect x="3" y="3" width="2" height="2"/><rect x="11" y="3" width="2" height="2"/>' +
    '<rect x="3" y="11" width="2" height="2"/><rect x="11" y="11" width="2" height="2"/>' +
    '<rect x="9" y="5" width="2" height="2"/><rect x="7" y="7" width="2" height="2"/>' +
    '<rect x="5" y="9" width="2" height="2"/>' +
    '</g>',

  regroup:
    '<g fill="currentColor">' +
    '<rect x="7" y="0" width="2" height="4"/><rect x="7" y="12" width="2" height="4"/>' +
    '<rect x="0" y="7" width="4" height="2"/><rect x="12" y="7" width="4" height="2"/>' +
    '<rect x="4" y="3" width="8" height="2"/><rect x="4" y="11" width="8" height="2"/>' +
    '<rect x="3" y="4" width="2" height="8"/><rect x="11" y="4" width="2" height="8"/>' +
    '<rect x="7" y="7" width="2" height="2"/>' +
    '</g>',

  upload:
    '<g fill="currentColor">' +
    '<rect x="7" y="2" width="2" height="8"/><rect x="5" y="4" width="6" height="2"/>' +
    '<rect x="4" y="5" width="2" height="2"/><rect x="10" y="5" width="2" height="2"/>' +
    '<rect x="2" y="10" width="2" height="4"/><rect x="12" y="10" width="2" height="4"/>' +
    '<rect x="2" y="12" width="12" height="2"/>' +
    '</g>',

  reset:
    '<g fill="currentColor">' +
    '<rect x="5" y="2" width="6" height="2"/><rect x="11" y="4" width="2" height="3"/>' +
    '<rect x="3" y="4" width="2" height="4"/><rect x="1" y="5" width="6" height="2"/>' +
    '<rect x="2" y="4" width="2" height="4"/><rect x="11" y="9" width="2" height="3"/>' +
    '<rect x="5" y="12" width="6" height="2"/><rect x="3" y="10" width="2" height="2"/>' +
    '</g>',

  skull:
    '<rect x="4" y="1" width="8" height="2" fill="currentColor"/>' +
    '<rect x="2" y="3" width="12" height="7" fill="currentColor"/>' +
    '<rect x="4" y="10" width="8" height="4" fill="currentColor"/>' +
    '<rect x="4" y="5" width="3" height="3" fill="#10121a"/>' +
    '<rect x="9" y="5" width="3" height="3" fill="#10121a"/>' +
    '<rect x="7" y="8" width="2" height="2" fill="#10121a"/>' +
    '<rect x="5" y="12" width="1" height="2" fill="#10121a"/>' +
    '<rect x="8" y="12" width="1" height="2" fill="#10121a"/>' +
    '<rect x="10" y="12" width="1" height="2" fill="#10121a"/>',

  wheelie:
    '<g fill="currentColor">' +
    '<rect x="7" y="1" width="2" height="2"/><rect x="5" y="3" width="6" height="2"/>' +
    '<rect x="3" y="5" width="3" height="2"/><rect x="10" y="5" width="3" height="2"/>' +
    '<rect x="7" y="7" width="2" height="2"/><rect x="5" y="9" width="6" height="2"/>' +
    '<rect x="3" y="11" width="3" height="2"/><rect x="10" y="11" width="3" height="2"/>' +
    '<rect x="7" y="11" width="2" height="4"/>' +
    '</g>',

  brake:
    '<g fill="currentColor">' +
    '<rect x="7" y="1" width="2" height="6"/><rect x="3" y="5" width="3" height="2"/>' +
    '<rect x="10" y="5" width="3" height="2"/><rect x="5" y="7" width="6" height="2"/>' +
    '<rect x="7" y="9" width="2" height="2"/><rect x="2" y="13" width="12" height="2"/>' +
    '</g>',

  arrowLeft:
    '<g fill="currentColor">' +
    '<rect x="2" y="7" width="2" height="2"/><rect x="4" y="5" width="2" height="6"/>' +
    '<rect x="6" y="3" width="2" height="10"/><rect x="8" y="6" width="6" height="4"/>' +
    '</g>',

  arrowRight:
    '<g fill="currentColor">' +
    '<rect x="12" y="7" width="2" height="2"/><rect x="10" y="5" width="2" height="6"/>' +
    '<rect x="8" y="3" width="2" height="10"/><rect x="2" y="6" width="6" height="4"/>' +
    '</g>',

  globe:
    '<g fill="currentColor">' +
    '<rect x="5" y="1" width="6" height="2"/><rect x="5" y="13" width="6" height="2"/>' +
    '<rect x="1" y="5" width="2" height="6"/><rect x="13" y="5" width="2" height="6"/>' +
    '<rect x="3" y="3" width="2" height="2"/><rect x="11" y="3" width="2" height="2"/>' +
    '<rect x="3" y="11" width="2" height="2"/><rect x="11" y="11" width="2" height="2"/>' +
    '<rect x="3" y="7" width="10" height="2"/><rect x="7" y="3" width="2" height="10"/>' +
    '</g>',

  home:
    '<g fill="currentColor">' +
    '<rect x="7" y="1" width="2" height="2"/><rect x="5" y="3" width="6" height="2"/>' +
    '<rect x="3" y="5" width="10" height="2"/><rect x="1" y="7" width="14" height="2"/>' +
    '<rect x="3" y="9" width="3" height="6"/><rect x="10" y="9" width="3" height="6"/>' +
    '<rect x="6" y="9" width="4" height="2"/>' +
    '</g>',

  lock:
    '<g fill="currentColor">' +
    '<rect x="5" y="1" width="6" height="2"/><rect x="4" y="3" width="2" height="4"/>' +
    '<rect x="10" y="3" width="2" height="4"/><rect x="2" y="7" width="12" height="8"/>' +
    '</g>' +
    '<rect x="7" y="9" width="2" height="2" fill="#10121a"/>' +
    '<rect x="7" y="11" width="2" height="2" fill="#10121a"/>',

  unlock:
    '<g fill="currentColor">' +
    '<rect x="5" y="1" width="6" height="2"/><rect x="4" y="3" width="2" height="4"/>' +
    '<rect x="10" y="3" width="2" height="2"/><rect x="2" y="7" width="12" height="8"/>' +
    '</g>' +
    '<rect x="7" y="9" width="2" height="2" fill="#10121a"/>' +
    '<rect x="7" y="11" width="2" height="2" fill="#10121a"/>',

  copy:
    '<g fill="currentColor">' +
    '<rect x="2" y="2" width="8" height="2"/><rect x="2" y="4" width="2" height="8"/>' +
    '<rect x="2" y="10" width="3" height="2"/><rect x="8" y="4" width="2" height="2"/>' +
    '<rect x="6" y="5" width="8" height="2"/><rect x="6" y="7" width="2" height="8"/>' +
    '<rect x="12" y="7" width="2" height="8"/><rect x="6" y="13" width="8" height="2"/>' +
    '</g>',

  dice:
    '<g fill="currentColor">' +
    '<rect x="2" y="2" width="12" height="12"/>' +
    '</g>' +
    '<rect x="4" y="4" width="2" height="2" fill="#10121a"/>' +
    '<rect x="10" y="4" width="2" height="2" fill="#10121a"/>' +
    '<rect x="7" y="7" width="2" height="2" fill="#10121a"/>' +
    '<rect x="4" y="10" width="2" height="2" fill="#10121a"/>' +
    '<rect x="10" y="10" width="2" height="2" fill="#10121a"/>',

  door:
    '<g fill="currentColor">' +
    '<rect x="7" y="1" width="7" height="2"/><rect x="12" y="3" width="2" height="12"/>' +
    '<rect x="7" y="13" width="7" height="2"/><rect x="7" y="3" width="2" height="3"/>' +
    '<rect x="7" y="10" width="2" height="3"/><rect x="1" y="7" width="8" height="2"/>' +
    '<rect x="6" y="5" width="2" height="2"/><rect x="6" y="9" width="2" height="2"/>' +
    '<rect x="8" y="6" width="2" height="4"/>' +
    '</g>',

  // --- Color-accented arcade HUD & feed icons ---
  flame:
    '<rect x="7" y="1" width="2" height="2" fill="#ff2a54"/>' +
    '<rect x="6" y="3" width="4" height="2" fill="#ff4d00"/>' +
    '<rect x="4" y="5" width="8" height="3" fill="#ff4d00"/>' +
    '<rect x="3" y="8" width="10" height="4" fill="#ff2a54"/>' +
    '<rect x="4" y="12" width="8" height="2" fill="#d90429"/>' +
    '<rect x="5" y="14" width="6" height="1" fill="#9b0d1f"/>' +
    '<rect x="6" y="6" width="4" height="5" fill="#ff9f1c"/>' +
    '<rect x="6" y="9" width="4" height="4" fill="#ffe600"/>' +
    '<rect x="7" y="10" width="2" height="2" fill="#ffffff"/>',

  bolt:
    '<rect x="8" y="1" width="4" height="2" fill="#ffd166"/>' +
    '<rect x="6" y="3" width="4" height="2" fill="#ffd166"/>' +
    '<rect x="4" y="5" width="4" height="2" fill="#ffe66d"/>' +
    '<rect x="3" y="7" width="10" height="2" fill="#ffd166"/>' +
    '<rect x="8" y="9" width="4" height="2" fill="#ff9f1c"/>' +
    '<rect x="6" y="11" width="4" height="2" fill="#ff9f1c"/>' +
    '<rect x="4" y="13" width="4" height="2" fill="#ff7b00"/>' +
    '<rect x="6" y="7" width="4" height="1" fill="#ffffff"/>',

  flag:
    '<rect x="2" y="1" width="2" height="14" fill="#cbd5e1"/>' +
    '<rect x="4" y="2" width="10" height="8" fill="#11131a"/>' +
    '<rect x="4" y="2" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="8" y="2" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="12" y="2" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="6" y="4" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="10" y="4" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="4" y="6" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="8" y="6" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="12" y="6" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="6" y="8" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="10" y="8" width="2" height="2" fill="#ffffff"/>',

  crate:
    '<rect x="1" y="1" width="14" height="14" fill="#7c3a00"/>' +
    '<rect x="2" y="2" width="12" height="12" fill="#ffb703"/>' +
    '<rect x="3" y="3" width="10" height="10" fill="#fb8500"/>' +
    '<rect x="2" y="2" width="2" height="2" fill="#ffe66d"/>' +
    '<rect x="12" y="2" width="2" height="2" fill="#ffe66d"/>' +
    '<rect x="2" y="12" width="2" height="2" fill="#ffe66d"/>' +
    '<rect x="12" y="12" width="2" height="2" fill="#ffe66d"/>' +
    '<rect x="6" y="4" width="4" height="2" fill="#ffffff"/>' +
    '<rect x="9" y="6" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="7" y="8" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="7" y="11" width="2" height="2" fill="#ffffff"/>',

  fuel:
    '<rect x="2" y="2" width="9" height="12" fill="#d62828"/>' +
    '<rect x="1" y="13" width="11" height="2" fill="#991b1b"/>' +
    '<rect x="4" y="4" width="5" height="4" fill="#caf0f8"/>' +
    '<rect x="4" y="9" width="5" height="2" fill="#ffd166"/>' +
    '<rect x="11" y="4" width="2" height="2" fill="#cbd5e1"/>' +
    '<rect x="13" y="5" width="2" height="6" fill="#ffd166"/>' +
    '<rect x="11" y="10" width="3" height="2" fill="#cbd5e1"/>',

  warning:
    '<rect x="7" y="1" width="2" height="2" fill="#ffd166"/>' +
    '<rect x="6" y="3" width="4" height="2" fill="#ffd166"/>' +
    '<rect x="5" y="5" width="6" height="2" fill="#ffd166"/>' +
    '<rect x="4" y="7" width="8" height="2" fill="#ffb703"/>' +
    '<rect x="3" y="9" width="10" height="2" fill="#ffb703"/>' +
    '<rect x="2" y="11" width="12" height="2" fill="#fb8500"/>' +
    '<rect x="1" y="13" width="14" height="2" fill="#e85d04"/>' +
    '<rect x="7" y="5" width="2" height="5" fill="#11131a"/>' +
    '<rect x="7" y="11" width="2" height="2" fill="#11131a"/>',

  truck:
    '<rect x="1" y="3" width="9" height="8" fill="#1b6b7a"/>' +
    '<rect x="1" y="5" width="9" height="1" fill="#e2eef4"/>' +
    '<rect x="1" y="6" width="9" height="1" fill="#d62828"/>' +
    '<rect x="4" y="3" width="1" height="8" fill="#d4a373"/>' +
    '<rect x="7" y="3" width="1" height="8" fill="#d4a373"/>' +
    '<rect x="10" y="5" width="5" height="6" fill="#2563eb"/>' +
    '<rect x="12" y="6" width="3" height="3" fill="#90e0ef"/>' +
    '<rect x="1" y="11" width="14" height="2" fill="#334155"/>' +
    '<rect x="2" y="12" width="3" height="3" fill="#0f172a"/>' +
    '<rect x="11" y="12" width="3" height="3" fill="#0f172a"/>' +
    '<rect x="3" y="13" width="1" height="1" fill="#cbd5e1"/>' +
    '<rect x="12" y="13" width="1" height="1" fill="#cbd5e1"/>',

  bike:
    '<rect x="2" y="10" width="4" height="4" fill="#11131a"/>' +
    '<rect x="10" y="10" width="4" height="4" fill="#11131a"/>' +
    '<rect x="3" y="11" width="2" height="2" fill="#cbd5e1"/>' +
    '<rect x="11" y="11" width="2" height="2" fill="#cbd5e1"/>' +
    '<rect x="4" y="7" width="7" height="3" fill="#e63946"/>' +
    '<rect x="9" y="5" width="4" height="3" fill="#e63946"/>' +
    '<rect x="11" y="4" width="2" height="2" fill="#00f5d4"/>' +
    '<rect x="2" y="6" width="3" height="2" fill="#ffd166"/>',

  blast:
    '<rect x="7" y="1" width="2" height="3" fill="#ff2a54"/>' +
    '<rect x="7" y="12" width="2" height="3" fill="#ff2a54"/>' +
    '<rect x="1" y="7" width="3" height="2" fill="#ff2a54"/>' +
    '<rect x="12" y="7" width="3" height="2" fill="#ff2a54"/>' +
    '<rect x="3" y="3" width="2" height="2" fill="#ff4d00"/>' +
    '<rect x="11" y="3" width="2" height="2" fill="#ff4d00"/>' +
    '<rect x="3" y="11" width="2" height="2" fill="#ff4d00"/>' +
    '<rect x="11" y="11" width="2" height="2" fill="#ff4d00"/>' +
    '<rect x="4" y="4" width="8" height="8" fill="#ff7b00"/>' +
    '<rect x="5" y="5" width="6" height="6" fill="#ffe600"/>' +
    '<rect x="7" y="7" width="2" height="2" fill="#ffffff"/>',

  // --- 5 Weather Icons ---
  weather_clear:
    '<rect x="7" y="1" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="7" y="13" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="1" y="7" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="13" y="7" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="3" y="3" width="2" height="2" fill="#ff962e"/>' +
    '<rect x="11" y="3" width="2" height="2" fill="#ff962e"/>' +
    '<rect x="3" y="11" width="2" height="2" fill="#ff962e"/>' +
    '<rect x="11" y="11" width="2" height="2" fill="#ff962e"/>' +
    '<rect x="5" y="4" width="6" height="8" fill="#ffbe3b"/>' +
    '<rect x="4" y="5" width="8" height="6" fill="#ffbe3b"/>' +
    '<rect x="6" y="6" width="4" height="4" fill="#fff5cc"/>',

  weather_sunset:
    '<rect x="5" y="3" width="6" height="2" fill="#ffe173"/>' +
    '<rect x="3" y="5" width="10" height="3" fill="#ffbe3b"/>' +
    '<rect x="4" y="8" width="8" height="2" fill="#ff7a45"/>' +
    '<rect x="1" y="10" width="14" height="2" fill="#ff3b5c"/>' +
    '<rect x="3" y="13" width="10" height="2" fill="#7c4dff"/>',

  weather_storm:
    '<rect x="4" y="2" width="6" height="2" fill="#94a3b8"/>' +
    '<rect x="2" y="4" width="11" height="4" fill="#cbd5e1"/>' +
    '<rect x="3" y="6" width="11" height="3" fill="#64748b"/>' +
    '<rect x="7" y="9" width="3" height="2" fill="#ffbe3b"/>' +
    '<rect x="6" y="11" width="3" height="2" fill="#ffe173"/>' +
    '<rect x="7" y="13" width="2" height="2" fill="#ff962e"/>' +
    '<rect x="3" y="10" width="1" height="3" fill="#60b4ff"/>' +
    '<rect x="11" y="10" width="1" height="3" fill="#60b4ff"/>' +
    '<rect x="13" y="11" width="1" height="3" fill="#60b4ff"/>',

  weather_fog:
    '<rect x="2" y="3" width="9" height="2" fill="#dbe6f0"/>' +
    '<rect x="5" y="6" width="9" height="2" fill="#b4c8d9"/>' +
    '<rect x="1" y="9" width="11" height="2" fill="#dbe6f0"/>' +
    '<rect x="4" y="12" width="10" height="2" fill="#8fa8bd"/>',

  weather_snow:
    '<rect x="7" y="1" width="2" height="14" fill="#e6f4ff"/>' +
    '<rect x="1" y="7" width="14" height="2" fill="#e6f4ff"/>' +
    '<rect x="3" y="3" width="2" height="2" fill="#9bd1ff"/>' +
    '<rect x="11" y="3" width="2" height="2" fill="#9bd1ff"/>' +
    '<rect x="3" y="11" width="2" height="2" fill="#9bd1ff"/>' +
    '<rect x="11" y="11" width="2" height="2" fill="#9bd1ff"/>' +
    '<rect x="5" y="5" width="6" height="6" fill="#9bd1ff"/>' +
    '<rect x="6" y="6" width="4" height="4" fill="#ffffff"/>',

  // --- 8 Powerup Item Icons ---
  item_rpg:
    '<rect x="10" y="2" width="4" height="4" fill="#ff4d00"/>' +
    '<rect x="12" y="1" width="3" height="3" fill="#ffe600"/>' +
    '<rect x="8" y="4" width="4" height="4" fill="#556b2f"/>' +
    '<rect x="6" y="6" width="4" height="4" fill="#6b8e23"/>' +
    '<rect x="4" y="8" width="4" height="4" fill="#556b2f"/>' +
    '<rect x="2" y="10" width="4" height="4" fill="#3a4a1f"/>' +
    '<rect x="1" y="12" width="3" height="3" fill="#ff9f1c"/>' +
    '<rect x="6" y="10" width="2" height="3" fill="#334155"/>',

  item_airstrike:
    '<rect x="7" y="1" width="2" height="10" fill="#e2e8f0"/>' +
    '<rect x="6" y="3" width="4" height="6" fill="#cbd5e1"/>' +
    '<rect x="2" y="6" width="12" height="2" fill="#94a3b8"/>' +
    '<rect x="4" y="5" width="8" height="2" fill="#e2e8f0"/>' +
    '<rect x="5" y="10" width="6" height="2" fill="#ff0054"/>' +
    '<rect x="7" y="3" width="2" height="2" fill="#38bdf8"/>' +
    '<rect x="7" y="12" width="2" height="3" fill="#ff4d00"/>' +
    '<rect x="6" y="13" width="4" height="1" fill="#ffd166"/>',

  item_sniper:
    '<rect x="7" y="0" width="2" height="4" fill="#00f5d4"/>' +
    '<rect x="7" y="12" width="2" height="4" fill="#00f5d4"/>' +
    '<rect x="0" y="7" width="4" height="2" fill="#00f5d4"/>' +
    '<rect x="12" y="7" width="4" height="2" fill="#00f5d4"/>' +
    '<rect x="4" y="2" width="8" height="2" fill="#00f5d4"/>' +
    '<rect x="4" y="12" width="8" height="2" fill="#00f5d4"/>' +
    '<rect x="2" y="4" width="2" height="8" fill="#00f5d4"/>' +
    '<rect x="12" y="4" width="2" height="8" fill="#00f5d4"/>' +
    '<rect x="7" y="7" width="2" height="2" fill="#ff2a54"/>',

  item_police:
    '<rect x="5" y="2" width="3" height="2" fill="#ef233c"/>' +
    '<rect x="8" y="2" width="3" height="2" fill="#3a86ff"/>' +
    '<rect x="3" y="4" width="10" height="4" fill="#f8fafc"/>' +
    '<rect x="4" y="5" width="8" height="2" fill="#1e293b"/>' +
    '<rect x="1" y="8" width="14" height="5" fill="#1d3557"/>' +
    '<rect x="4" y="9" width="8" height="2" fill="#f8fafc"/>' +
    '<rect x="2" y="9" width="2" height="2" fill="#ffd166"/>' +
    '<rect x="12" y="9" width="2" height="2" fill="#ffd166"/>' +
    '<rect x="2" y="13" width="3" height="2" fill="#0b0d14"/>' +
    '<rect x="11" y="13" width="3" height="2" fill="#0b0d14"/>',

  item_turbo:
    '<rect x="9" y="1" width="4" height="2" fill="#00f5d4"/>' +
    '<rect x="7" y="3" width="4" height="2" fill="#00f5d4"/>' +
    '<rect x="4" y="5" width="9" height="2" fill="#ffd166"/>' +
    '<rect x="2" y="7" width="11" height="2" fill="#ffe66d"/>' +
    '<rect x="7" y="9" width="5" height="2" fill="#ffd166"/>' +
    '<rect x="5" y="11" width="4" height="2" fill="#ff9f1c"/>' +
    '<rect x="3" y="13" width="4" height="2" fill="#ff4d00"/>' +
    '<rect x="6" y="7" width="4" height="1" fill="#ffffff"/>',

  item_trap:
    '<rect x="3" y="3" width="2" height="2" fill="#ef233c"/>' +
    '<rect x="7" y="2" width="2" height="3" fill="#ef233c"/>' +
    '<rect x="11" y="3" width="2" height="2" fill="#ef233c"/>' +
    '<rect x="3" y="5" width="2" height="5" fill="#cbd5e1"/>' +
    '<rect x="7" y="5" width="2" height="5" fill="#e2e8f0"/>' +
    '<rect x="11" y="5" width="2" height="5" fill="#cbd5e1"/>' +
    '<rect x="1" y="10" width="14" height="3" fill="#475569"/>' +
    '<rect x="2" y="11" width="12" height="1" fill="#94a3b8"/>' +
    '<rect x="2" y="13" width="12" height="1" fill="#1e293b"/>',

  item_magnet:
    '<rect x="2" y="2" width="4" height="3" fill="#e2e8f0"/>' +
    '<rect x="10" y="2" width="4" height="3" fill="#e2e8f0"/>' +
    '<rect x="2" y="5" width="4" height="6" fill="#e63946"/>' +
    '<rect x="10" y="5" width="4" height="6" fill="#9b5de5"/>' +
    '<rect x="3" y="11" width="10" height="3" fill="#c1121f"/>' +
    '<rect x="8" y="11" width="5" height="3" fill="#7209b7"/>' +
    '<rect x="6" y="1" width="1" height="2" fill="#00f5d4"/>' +
    '<rect x="9" y="1" width="1" height="2" fill="#00f5d4"/>',

  item_banana:
    '<rect x="9" y="1" width="2" height="3" fill="#78350f"/>' +
    '<rect x="7" y="4" width="4" height="3" fill="#ffe600"/>' +
    '<rect x="5" y="7" width="7" height="3" fill="#ffe600"/>' +
    '<rect x="3" y="10" width="5" height="3" fill="#ffd166"/>' +
    '<rect x="9" y="10" width="5" height="3" fill="#ffd166"/>' +
    '<rect x="1" y="12" width="4" height="2" fill="#f59e0b"/>' +
    '<rect x="11" y="12" width="4" height="2" fill="#f59e0b"/>' +
    '<rect x="6" y="6" width="2" height="2" fill="#ffffff"/>',

  // --- 5 Crossing Animal Icons ---
  animal_cow:
    '<rect x="2" y="2" width="2" height="3" fill="#e2e8f0"/>' +
    '<rect x="12" y="2" width="2" height="3" fill="#e2e8f0"/>' +
    '<rect x="3" y="4" width="10" height="6" fill="#ffffff"/>' +
    '<rect x="3" y="4" width="4" height="4" fill="#1e293b"/>' +
    '<rect x="10" y="5" width="3" height="3" fill="#1e293b"/>' +
    '<rect x="5" y="6" width="1" height="2" fill="#0b0d14"/>' +
    '<rect x="10" y="6" width="1" height="2" fill="#0b0d14"/>' +
    '<rect x="4" y="10" width="8" height="4" fill="#ffadad"/>' +
    '<rect x="5" y="11" width="2" height="1" fill="#7f1d1d"/>' +
    '<rect x="9" y="11" width="2" height="1" fill="#7f1d1d"/>',

  animal_sheep:
    '<rect x="4" y="2" width="8" height="3" fill="#f8fafc"/>' +
    '<rect x="2" y="4" width="12" height="7" fill="#ffffff"/>' +
    '<rect x="4" y="11" width="8" height="3" fill="#e2e8f0"/>' +
    '<rect x="2" y="6" width="2" height="3" fill="#334155"/>' +
    '<rect x="12" y="6" width="2" height="3" fill="#334155"/>' +
    '<rect x="5" y="6" width="6" height="6" fill="#334155"/>' +
    '<rect x="6" y="7" width="1" height="2" fill="#ffffff"/>' +
    '<rect x="9" y="7" width="1" height="2" fill="#ffffff"/>' +
    '<rect x="7" y="10" width="2" height="1" fill="#94a3b8"/>',

  animal_dog:
    '<rect x="2" y="2" width="3" height="4" fill="#b45309"/>' +
    '<rect x="11" y="2" width="3" height="4" fill="#b45309"/>' +
    '<rect x="3" y="4" width="10" height="8" fill="#f59e0b"/>' +
    '<rect x="5" y="9" width="6" height="4" fill="#fde68a"/>' +
    '<rect x="5" y="6" width="2" height="2" fill="#11131a"/>' +
    '<rect x="9" y="6" width="2" height="2" fill="#11131a"/>' +
    '<rect x="7" y="9" width="2" height="2" fill="#11131a"/>' +
    '<rect x="7" y="12" width="2" height="2" fill="#ef4444"/>',

  animal_boar:
    '<rect x="3" y="3" width="10" height="2" fill="#3b2216"/>' +
    '<rect x="2" y="5" width="12" height="7" fill="#5c3a28"/>' +
    '<rect x="5" y="7" width="2" height="2" fill="#ff2a54"/>' +
    '<rect x="9" y="7" width="2" height="2" fill="#ff2a54"/>' +
    '<rect x="5" y="10" width="6" height="3" fill="#8c5a44"/>' +
    '<rect x="2" y="8" width="2" height="4" fill="#ffffff"/>' +
    '<rect x="12" y="8" width="2" height="4" fill="#ffffff"/>' +
    '<rect x="6" y="11" width="1" height="1" fill="#1e100a"/>' +
    '<rect x="9" y="11" width="1" height="1" fill="#1e100a"/>',

  animal_goose:
    '<rect x="6" y="2" width="5" height="5" fill="#ffffff"/>' +
    '<rect x="10" y="1" width="2" height="2" fill="#fb8500"/>' +
    '<rect x="11" y="4" width="4" height="2" fill="#ff9f1c"/>' +
    '<rect x="8" y="3" width="1" height="1" fill="#11131a"/>' +
    '<rect x="6" y="7" width="3" height="3" fill="#ffffff"/>' +
    '<rect x="2" y="9" width="9" height="4" fill="#f8fafc"/>' +
    '<rect x="4" y="10" width="5" height="2" fill="#cbd5e1"/>' +
    '<rect x="5" y="13" width="2" height="2" fill="#ff9f1c"/>' +
    '<rect x="8" y="13" width="2" height="2" fill="#ff9f1c"/>',

  // --- 3 Melee Weapon Icons ---
  weapon_fist:
    '<rect x="3" y="3" width="10" height="7" fill="#ffbe8c"/>' +
    '<rect x="3" y="3" width="2" height="3" fill="#f29b68"/>' +
    '<rect x="6" y="3" width="1" height="3" fill="#b45309"/>' +
    '<rect x="9" y="3" width="1" height="3" fill="#b45309"/>' +
    '<rect x="11" y="3" width="1" height="3" fill="#b45309"/>' +
    '<rect x="2" y="6" width="3" height="4" fill="#f29b68"/>' +
    '<rect x="4" y="10" width="8" height="4" fill="#e63946"/>' +
    '<rect x="4" y="10" width="8" height="1" fill="#ffd166"/>',

  weapon_bat:
    '<rect x="10" y="2" width="4" height="4" fill="#d97706"/>' +
    '<rect x="8" y="4" width="4" height="4" fill="#f59e0b"/>' +
    '<rect x="6" y="6" width="4" height="4" fill="#d97706"/>' +
    '<rect x="4" y="9" width="3" height="3" fill="#92400e"/>' +
    '<rect x="2" y="11" width="3" height="3" fill="#451a03"/>' +
    '<rect x="9" y="1" width="2" height="2" fill="#e2e8f0"/>' +
    '<rect x="13" y="4" width="2" height="2" fill="#e2e8f0"/>' +
    '<rect x="7" y="3" width="2" height="2" fill="#e2e8f0"/>' +
    '<rect x="11" y="6" width="2" height="2" fill="#e2e8f0"/>',

  weapon_chain:
    '<rect x="9" y="2" width="5" height="5" fill="#94a3b8"/>' +
    '<rect x="10" y="3" width="3" height="3" fill="#10141f"/>' +
    '<rect x="6" y="5" width="5" height="5" fill="#e2e8f0"/>' +
    '<rect x="7" y="6" width="3" height="3" fill="#10141f"/>' +
    '<rect x="3" y="8" width="5" height="5" fill="#94a3b8"/>' +
    '<rect x="4" y="9" width="3" height="3" fill="#10141f"/>' +
    '<rect x="1" y="11" width="4" height="4" fill="#cbd5e1"/>' +
    '<rect x="2" y="12" width="2" height="2" fill="#10141f"/>',

  weapon_stool:
    '<rect x="2" y="2" width="12" height="3" fill="#ef4444"/>' +
    '<rect x="3" y="3" width="10" height="1" fill="#fca5a5"/>' +
    '<rect x="3" y="5" width="2" height="9" fill="#cbd5e1"/>' +
    '<rect x="11" y="5" width="2" height="9" fill="#cbd5e1"/>' +
    '<rect x="5" y="7" width="6" height="2" fill="#94a3b8"/>' +
    '<rect x="7" y="8" width="2" height="2" fill="#f8fafc"/>' +
    '<rect x="2" y="13" width="3" height="2" fill="#475569"/>' +
    '<rect x="11" y="13" width="3" height="2" fill="#475569"/>',

  weapon_pan:
    '<rect x="6" y="2" width="8" height="8" fill="#1e293b"/>' +
    '<rect x="7" y="1" width="6" height="10" fill="#334155"/>' +
    '<rect x="7" y="3" width="6" height="6" fill="#0f172a"/>' +
    '<rect x="8" y="3" width="3" height="2" fill="#64748b"/>' +
    '<rect x="5" y="9" width="2" height="2" fill="#94a3b8"/>' +
    '<rect x="3" y="11" width="3" height="2" fill="#b45309"/>' +
    '<rect x="1" y="13" width="3" height="2" fill="#78350f"/>',

  weapon_scallion:
    '<rect x="11" y="1" width="3" height="5" fill="#16a34a"/>' +
    '<rect x="9" y="2" width="2" height="5" fill="#22c55e"/>' +
    '<rect x="8" y="5" width="4" height="4" fill="#4ade80"/>' +
    '<rect x="6" y="8" width="4" height="3" fill="#bbf7d0"/>' +
    '<rect x="4" y="10" width="4" height="3" fill="#f8fafc"/>' +
    '<rect x="2" y="12" width="3" height="2" fill="#e2e8f0"/>' +
    '<rect x="1" y="14" width="2" height="1" fill="#cbd5e1"/>',

  weapon_deliverybox:
    '<rect x="2" y="4" width="12" height="10" fill="#facc15"/>' +
    '<rect x="2" y="3" width="12" height="2" fill="#eab308"/>' +
    '<rect x="5" y="1" width="6" height="2" fill="#1e293b"/>' +
    '<rect x="6" y="2" width="4" height="1" fill="#facc15"/>' +
    '<rect x="2" y="9" width="12" height="2" fill="#f8fafc"/>' +
    '<rect x="5" y="6" width="6" height="2" fill="#1e293b"/>' +
    '<rect x="3" y="12" width="10" height="2" fill="#ca8a04"/>',

  walk:
    '<g fill="currentColor">' +
    '<rect x="6" y="1" width="4" height="3"/>' +
    '<rect x="5" y="5" width="6" height="4"/>' +
    '<rect x="3" y="6" width="2" height="3"/><rect x="11" y="6" width="2" height="3"/>' +
    '<rect x="5" y="9" width="2" height="4"/><rect x="9" y="9" width="2" height="4"/>' +
    '<rect x="4" y="13" width="2" height="2"/><rect x="10" y="13" width="2" height="2"/>' +
    '</g>',

  cube:
    '<rect x="4" y="1" width="8" height="2" fill="#72d160"/>' +
    '<rect x="2" y="3" width="12" height="3" fill="#52b046"/>' +
    '<rect x="2" y="6" width="6" height="7" fill="#c59052"/>' +
    '<rect x="8" y="6" width="6" height="7" fill="#8b6240"/>' +
    '<rect x="4" y="13" width="8" height="2" fill="#69462b"/>',

  pickaxe:
    '<rect x="4" y="1" width="8" height="2" fill="#38e2d4"/>' +
    '<rect x="2" y="3" width="4" height="2" fill="#38e2d4"/>' +
    '<rect x="10" y="3" width="4" height="2" fill="#38e2d4"/>' +
    '<rect x="7" y="3" width="2" height="3" fill="#c59052"/>' +
    '<rect x="6" y="6" width="2" height="3" fill="#9c6e3d"/>' +
    '<rect x="5" y="9" width="2" height="3" fill="#c59052"/>' +
    '<rect x="4" y="12" width="2" height="3" fill="#69462b"/>',

  road:
    '<g fill="currentColor">' +
    '<rect x="4" y="1" width="2" height="14"/><rect x="10" y="1" width="2" height="14"/>' +
    '<rect x="7" y="2" width="2" height="3"/><rect x="7" y="7" width="2" height="3"/>' +
    '<rect x="7" y="12" width="2" height="3"/>' +
    '</g>',

  server:
    '<g fill="currentColor">' +
    '<rect x="2" y="2" width="12" height="4"/>' +
    '<rect x="2" y="7" width="12" height="4"/>' +
    '<rect x="4" y="12" width="8" height="2"/>' +
    '<rect x="10" y="3" width="2" height="2" fill="#10141f"/>' +
    '<rect x="10" y="8" width="2" height="2" fill="#10141f"/>' +
    '</g>',

  user:
    '<g fill="currentColor">' +
    '<rect x="5" y="2" width="6" height="5"/>' +
    '<rect x="3" y="8" width="10" height="6"/>' +
    '</g>',

  coin:
    '<rect x="5" y="1" width="6" height="2" fill="#ffbe3b"/>' +
    '<rect x="3" y="3" width="10" height="10" fill="#ffbe3b"/>' +
    '<rect x="2" y="5" width="12" height="6" fill="#ffbe3b"/>' +
    '<rect x="5" y="13" width="6" height="2" fill="#d97706"/>' +
    '<rect x="4" y="3" width="8" height="2" fill="#ffe66d"/>' +
    '<rect x="4" y="5" width="2" height="6" fill="#fff5cc"/>' +
    '<rect x="7" y="4" width="2" height="8" fill="#b45309"/>' +
    '<rect x="8" y="4" width="1" height="8" fill="#ffe66d"/>' +
    '<rect x="11" y="5" width="2" height="6" fill="#d97706"/>',

  shop:
    '<rect x="1" y="2" width="14" height="3" fill="#ff3b5c"/>' +
    '<rect x="3" y="2" width="2" height="4" fill="#f8fafc"/>' +
    '<rect x="7" y="2" width="2" height="4" fill="#f8fafc"/>' +
    '<rect x="11" y="2" width="2" height="4" fill="#f8fafc"/>' +
    '<rect x="1" y="5" width="14" height="2" fill="#d62828"/>' +
    '<rect x="2" y="7" width="12" height="7" fill="#33415e"/>' +
    '<rect x="4" y="8" width="4" height="4" fill="#38e2d4"/>' +
    '<rect x="9" y="8" width="3" height="6" fill="#ffbe3b"/>' +
    '<rect x="1" y="14" width="14" height="1" fill="#1e293b"/>',

  shield:
    '<rect x="3" y="1" width="10" height="2" fill="#38e2d4"/>' +
    '<rect x="2" y="3" width="12" height="6" fill="#38e2d4"/>' +
    '<rect x="3" y="9" width="10" height="2" fill="#1ca8aa"/>' +
    '<rect x="4" y="11" width="8" height="2" fill="#1ca8aa"/>' +
    '<rect x="6" y="13" width="4" height="2" fill="#0e7490"/>' +
    '<rect x="4" y="3" width="8" height="6" fill="#0f172a"/>' +
    '<rect x="7" y="4" width="2" height="5" fill="#ffbe3b"/>' +
    '<rect x="5" y="6" width="6" height="2" fill="#ffbe3b"/>',

  terminal:
    '<rect x="1" y="2" width="14" height="10" fill="#475569"/>' +
    '<rect x="2" y="3" width="12" height="8" fill="#090c14"/>' +
    '<rect x="3" y="4" width="2" height="2" fill="#46d97c"/>' +
    '<rect x="5" y="6" width="2" height="2" fill="#46d97c"/>' +
    '<rect x="3" y="8" width="2" height="2" fill="#46d97c"/>' +
    '<rect x="8" y="8" width="4" height="2" fill="#38e2d4"/>' +
    '<rect x="6" y="12" width="4" height="2" fill="#33415e"/>' +
    '<rect x="4" y="14" width="8" height="1" fill="#64748b"/>',

  sparkle:
    '<rect x="7" y="1" width="2" height="4" fill="#ffbe3b"/>' +
    '<rect x="7" y="11" width="2" height="4" fill="#ffbe3b"/>' +
    '<rect x="1" y="7" width="4" height="2" fill="#ffbe3b"/>' +
    '<rect x="11" y="7" width="4" height="2" fill="#ffbe3b"/>' +
    '<rect x="5" y="5" width="6" height="6" fill="#ffe66d"/>' +
    '<rect x="7" y="7" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="2" y="2" width="2" height="2" fill="#38e2d4"/>' +
    '<rect x="12" y="12" width="2" height="2" fill="#38e2d4"/>',

  blueprint:
    '<rect x="2" y="1" width="12" height="14" fill="#1d4ed8"/>' +
    '<rect x="3" y="2" width="10" height="12" fill="#2563eb"/>' +
    '<rect x="4" y="4" width="8" height="1" fill="#e0f2fe"/>' +
    '<rect x="4" y="11" width="8" height="1" fill="#e0f2fe"/>' +
    '<rect x="4" y="4" width="1" height="8" fill="#e0f2fe"/>' +
    '<rect x="11" y="4" width="1" height="8" fill="#e0f2fe"/>' +
    '<rect x="6" y="6" width="4" height="1" fill="#38e2d4"/>' +
    '<rect x="6" y="8" width="2" height="3" fill="#ffbe3b"/>' +
    '<rect x="9" y="8" width="1" height="2" fill="#38e2d4"/>',

  bag:
    '<rect x="5" y="1" width="6" height="2" fill="#c89252"/>' +
    '<rect x="6" y="3" width="4" height="2" fill="#ffbe3b"/>' +
    '<rect x="3" y="5" width="10" height="2" fill="#a46c36"/>' +
    '<rect x="2" y="7" width="12" height="7" fill="#c89252"/>' +
    '<rect x="3" y="14" width="10" height="1" fill="#6f4b2d"/>' +
    '<rect x="6" y="7" width="4" height="3" fill="#ffbe3b"/>' +
    '<rect x="7" y="8" width="2" height="1" fill="#10131c"/>' +
    '<rect x="3" y="8" width="2" height="4" fill="#e0a967"/>',

  harvest:
    '<rect x="7" y="1" width="2" height="3" fill="#38e2d4"/>' +
    '<rect x="5" y="4" width="6" height="5" fill="#38e2d4"/>' +
    '<rect x="6" y="4" width="2" height="4" fill="#e0fffc"/>' +
    '<rect x="2" y="6" width="3" height="5" fill="#60b4ff"/>' +
    '<rect x="11" y="7" width="3" height="4" fill="#60b4ff"/>' +
    '<rect x="3" y="11" width="10" height="3" fill="#475569"/>' +
    '<rect x="4" y="14" width="8" height="1" fill="#1e293b"/>' +
    '<rect x="11" y="2" width="2" height="2" fill="#ffbe3b"/>',

  map:
    '<rect x="1" y="3" width="4" height="11" fill="#33415e"/>' +
    '<rect x="5" y="2" width="6" height="11" fill="#1e293b"/>' +
    '<rect x="11" y="3" width="4" height="11" fill="#33415e"/>' +
    '<rect x="2" y="4" width="3" height="9" fill="#46d97c"/>' +
    '<rect x="5" y="3" width="6" height="9" fill="#38a169"/>' +
    '<rect x="11" y="4" width="3" height="9" fill="#46d97c"/>' +
    '<rect x="2" y="8" width="3" height="3" fill="#38bdf8"/>' +
    '<rect x="5" y="9" width="4" height="2" fill="#38bdf8"/>' +
    '<rect x="6" y="3" width="2" height="9" fill="#ffbe3b"/>' +
    '<rect x="11" y="5" width="2" height="2" fill="#ff3b5c"/>' +
    '<rect x="12" y="5" width="1" height="1" fill="#ffffff"/>',

  pin:
    '<rect x="5" y="1" width="6" height="2" fill="#ff3b5c"/>' +
    '<rect x="3" y="3" width="10" height="5" fill="#ff3b5c"/>' +
    '<rect x="4" y="8" width="8" height="2" fill="#d62828"/>' +
    '<rect x="5" y="10" width="6" height="2" fill="#b91c1c"/>' +
    '<rect x="6" y="12" width="4" height="2" fill="#991b1b"/>' +
    '<rect x="7" y="14" width="2" height="1" fill="#7f1d1d"/>' +
    '<rect x="6" y="4" width="4" height="3" fill="#ffffff"/>' +
    '<rect x="7" y="5" width="2" height="1" fill="#ffd166"/>',

  teleport:
    '<rect x="5" y="1" width="6" height="2" fill="#38e2d4"/>' +
    '<rect x="3" y="3" width="10" height="10" fill="#7c3aed"/>' +
    '<rect x="2" y="5" width="12" height="6" fill="#8b5cf6"/>' +
    '<rect x="5" y="13" width="6" height="2" fill="#38e2d4"/>' +
    '<rect x="4" y="4" width="8" height="8" fill="#1e1b4b"/>' +
    '<rect x="5" y="5" width="6" height="6" fill="#38e2d4"/>' +
    '<rect x="6" y="6" width="4" height="4" fill="#c4b5fd"/>' +
    '<rect x="7" y="7" width="2" height="2" fill="#ffffff"/>' +
    '<rect x="1" y="2" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="13" y="12" width="2" height="2" fill="#ffbe3b"/>',

  intruder:
    '<rect x="4" y="1" width="8" height="2" fill="#ff3b5c"/>' +
    '<rect x="2" y="3" width="12" height="9" fill="#ff3b5c"/>' +
    '<rect x="3" y="4" width="10" height="7" fill="#1e1b2e"/>' +
    '<rect x="4" y="6" width="3" height="2" fill="#ffbe3b"/>' +
    '<rect x="9" y="6" width="3" height="2" fill="#ffbe3b"/>' +
    '<rect x="5" y="6" width="1" height="1" fill="#ffffff"/>' +
    '<rect x="10" y="6" width="1" height="1" fill="#ffffff"/>' +
    '<rect x="5" y="9" width="6" height="1" fill="#ff3b5c"/>' +
    '<rect x="3" y="12" width="10" height="2" fill="#b91c1c"/>' +
    '<rect x="7" y="13" width="2" height="2" fill="#ffbe3b"/>',

  avatarStudio:
    '<rect x="5" y="1" width="6" height="2" fill="#f472b6"/>' +
    '<rect x="4" y="3" width="8" height="5" fill="#fde68a"/>' +
    '<rect x="5" y="5" width="2" height="2" fill="#11131a"/>' +
    '<rect x="9" y="5" width="2" height="2" fill="#11131a"/>' +
    '<rect x="3" y="8" width="10" height="5" fill="#38e2d4"/>' +
    '<rect x="5" y="9" width="6" height="4" fill="#7c3aed"/>' +
    '<rect x="4" y="13" width="3" height="2" fill="#33415e"/>' +
    '<rect x="9" y="13" width="3" height="2" fill="#33415e"/>' +
    '<rect x="12" y="1" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="13" y="3" width="2" height="1" fill="#ffe66d"/>',

  camera:
    '<rect x="5" y="2" width="6" height="2" fill="#cbd5e1"/>' +
    '<rect x="1" y="4" width="14" height="10" fill="#cbd5e1"/>' +
    '<rect x="2" y="5" width="12" height="8" fill="#1e293b"/>' +
    '<rect x="11" y="5" width="2" height="2" fill="#ffbe3b"/>' +
    '<rect x="5" y="6" width="6" height="6" fill="#38e2d4"/>' +
    '<rect x="6" y="7" width="4" height="4" fill="#0f172a"/>' +
    '<rect x="6" y="7" width="2" height="2" fill="#e0fffc"/>' +
    '<rect x="3" y="6" width="1" height="2" fill="#ff3b5c"/>',
};

export const ITEM_ICON_MAP: Readonly<Record<ItemType, PixelIconId>> = {
  rpg: 'item_rpg',
  airstrike: 'item_airstrike',
  sniper: 'item_sniper',
  police: 'item_police',
  turbo: 'item_turbo',
  trap: 'item_trap',
  magnet: 'item_magnet',
  banana: 'item_banana',
};

export const ANIMAL_ICON_MAP: Readonly<Record<AnimalSpecies, PixelIconId>> = {
  cow: 'animal_cow',
  sheep: 'animal_sheep',
  dog: 'animal_dog',
  boar: 'animal_boar',
  goose: 'animal_goose',
};

export const WEAPON_ICON_MAP: Readonly<Record<WeaponType, PixelIconId>> = {
  0: 'weapon_fist',
  1: 'weapon_bat',
  2: 'weapon_chain',
  3: 'weapon_stool',
  4: 'weapon_pan',
  5: 'weapon_scallion',
  6: 'weapon_deliverybox',
  7: 'weapon_wand',
  8: 'weapon_feather_duster',
  9: 'weapon_soup_ladle',
  10: 'weapon_palm_fan',
};

export const WEATHER_ICON_MAP: Readonly<Record<WeatherId, PixelIconId>> = {
  clear: 'weather_clear',
  sunset: 'weather_sunset',
  storm: 'weather_storm',
  fog: 'weather_fog',
  snow: 'weather_snow',
};

const svgCache = new Map<string, string>();

/**
 * Returns a crisp inline SVG icon string (cached per id+className).
 * Tactical `ctl_*` icons render at 24x24 geometric precision; legacy icons render at 16x16 crisp pixel-art.
 */
export function getPixelIconSvg(id: PixelIconId, className?: string): string {
  const extra = className ? ` ${className.trim()}` : '';
  const key = extra ? `${id}|${extra}` : id;
  const cached = svgCache.get(key);
  if (cached) return cached;

  const tacticalBody = (TACTICAL_ICON_BODIES as Partial<Record<PixelIconId, string>>)[id];
  const svg = tacticalBody
    ? `<svg class="vm-px-icon vm-tactical-icon${extra}" viewBox="0 0 24 24" shape-rendering="geometricPrecision" fill="none" aria-hidden="true">` +
      tacticalBody +
      '</svg>'
    : `<svg class="vm-px-icon${extra}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">` +
      ((ICON_BODIES as Partial<Record<PixelIconId, string>>)[id] ?? '') +
      '</svg>';
  svgCache.set(key, svg);
  return svg;
}
