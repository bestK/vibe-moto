import type { AnimalSpecies } from '../game/AnimalSystem';
import type { ItemType, WeaponType } from '../game/types';
import type { WeatherId } from '../game/WeatherSystem';

// Real icon-library imports compiled & tree-shaken at build time via `unplugin-icons`:
// - Phosphor Icons (@iconify-json/ph, MIT)
// - Material Design Icons (@iconify-json/mdi, Apache 2.0)
// - Material Symbols (@iconify-json/material-symbols, Apache 2.0)
// - Game Icons (@iconify-json/game-icons, CC BY 3.0)
import rawCtlJump from '~icons/game-icons/jump-across';
import rawCtlAttack from '~icons/game-icons/crossed-swords';
import rawArcade from '~icons/game-icons/slot-machine';
import rawOrb from '~icons/game-icons/crystal-ball';
import rawEmoteRoll from '~icons/game-icons/dodge';
import rawEmoteZombie from '~icons/game-icons/shambling-zombie';
import rawStanceCrouch from '~icons/game-icons/kneeling';
import rawStanceProne from '~icons/game-icons/half-body-crawling';

import rawCtlSprint from '~icons/mdi/run-fast';
import rawCtlBreak from '~icons/mdi/pickaxe';
import rawCtlBrake from '~icons/uix-solid/braking-board';
import rawCtlCamEye from '~icons/mdi/eye-refresh-outline';
import rawCtlBuildMode from '~icons/mdi/hammer-wrench';
import rawCtlModeSwap from '~icons/mdi/swap-horizontal-bold';
import rawRoad from '~icons/mdi/road-variant';
import rawBrick from '~icons/mdi/wall';
import rawEmoteFoldArms from '~icons/mdi/human-handsdown';
import rawEmoteSit from '~icons/mdi/seat-recline-normal';
import rawGyro from '~icons/mdi/axis-z-rotate-clockwise';

import rawMoto from '~icons/material-symbols/two-wheeler-rounded';
import rawUTurn from '~icons/material-symbols/u-turn-left-rounded';

import rawCubeFill from '~icons/ph/cube-fill';
import rawCtlInteract from '~icons/ph/hand-tap-fill';
import rawCtlNitro from '~icons/ph/fire-fill';
import rawCtlAim from '~icons/ph/crosshair-bold';
import rawCtlItemUse from '~icons/ph/package-fill';
import rawCtlStash from '~icons/ph/backpack-fill';
import rawCtlWeaponSwap from '~icons/ph/arrows-clockwise-bold';
import rawCtlSkillCast from '~icons/ph/lightning-fill';
import rawCtlClear from '~icons/ph/trash-fill';
import rawTicket from '~icons/ph/ticket-fill';
import rawTarget from '~icons/ph/target-bold';
import rawTemple from '~icons/ph/bank-fill';
import rawCompass from '~icons/ph/compass-fill';
import rawHandshake from '~icons/ph/handshake-fill';
import rawGear from '~icons/ph/gear-six-fill';
import rawCrown from '~icons/ph/crown-fill';
import rawMeteor from '~icons/ph/meteor-fill';
import rawVortex from '~icons/ph/spiral-bold';
import rawGem from '~icons/ph/diamond-fill';
import rawIce from '~icons/ph/snowflake-bold';
import rawTrophy from '~icons/ph/trophy-fill';
import rawSword from '~icons/ph/sword-fill';
import rawStar from '~icons/ph/star-four-fill';
import rawPushpin from '~icons/ph/push-pin-fill';
import rawClose from '~icons/ph/x-bold';
import rawEmoteWheel from '~icons/ph/hand-waving-fill';
import rawEmoteDance from '~icons/ph/music-notes-fill';
import rawEmotePhone from '~icons/ph/device-mobile-fill';
import rawEmoteYes from '~icons/ph/check-circle-fill';
import rawEmoteNo from '~icons/ph/x-circle-fill';
import rawEdit from '~icons/ph/pencil-simple-fill';
import rawSoundOn from '~icons/ph/speaker-high-fill';
import rawSoundOff from '~icons/ph/speaker-slash-fill';
import rawRegroup from '~icons/ph/crosshair-simple-bold';
import rawUpload from '~icons/ph/upload-simple-bold';
import rawReset from '~icons/ph/arrow-counter-clockwise-bold';
import rawSkull from '~icons/ph/skull-fill';
import rawArrowLeft from '~icons/ph/arrow-fat-left-fill';
import rawArrowRight from '~icons/ph/arrow-fat-right-fill';
import rawGlobe from '~icons/ph/globe-bold';
import rawHome from '~icons/ph/house-fill';
import rawLock from '~icons/ph/lock-key-fill';
import rawUnlock from '~icons/ph/lock-key-open-fill';
import rawCopy from '~icons/ph/copy-fill';
import rawDice from '~icons/ph/dice-five-fill';
import rawDoor from '~icons/ph/sign-out-bold';
import rawWalk from '~icons/ph/person-simple-walk-bold';
import rawServer from '~icons/ph/hard-drives-fill';
import rawUser from '~icons/ph/user-fill';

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
  | 'stance_slide'
  | 'edit'
  | 'soundOn'
  | 'soundOff'
  | 'gyro'
  | 'regroup'
  | 'upload'
  | 'reset'
  | 'skull'
  | 'wheelie'
  | 'brake'
  | 'arrowLeft'
  | 'arrowRight'
  | 'globe'
  | 'home'
  | 'lock'
  | 'unlock'
  | 'copy'
  | 'dice'
  | 'door'
  | 'walk'
  | 'road'
  | 'server'
  | 'user';

type LegacyPixelIconId =
  | 'flame'
  | 'bolt'
  | 'flag'
  | 'crate'
  | 'fuel'
  | 'warning'
  | 'truck'
  | 'bike'
  | 'blast'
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
  | 'cube'
  | 'pickaxe'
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

type TacticalIconDef = string | { readonly viewBox: string; readonly body: string };

const VIEWBOX_RE = /viewBox="([^"]+)"/;
const SVG_BODY_RE = /<svg[^>]*>([\s\S]*?)<\/svg>/i;

function fromIconLib(rawSvg: string): { readonly viewBox: string; readonly body: string } {
  const vbMatch = rawSvg.match(VIEWBOX_RE);
  const bodyMatch = rawSvg.match(SVG_BODY_RE);
  return {
    viewBox: vbMatch ? vbMatch[1] : '0 0 24 24',
    body: bodyMatch ? bodyMatch[1] : rawSvg,
  };
}

const LIB_MOTO_BODY = fromIconLib(rawMoto).body;
const LIB_ROAD_BODY = fromIconLib(rawRoad).body;
const LIB_UTURN_BODY = fromIconLib(rawUTurn).body;
const LIB_CUBE_BODY = fromIconLib(rawCubeFill).body;

const LIB_JUMP_BODY = fromIconLib(rawCtlJump).body.replace(
  /M18 384v110h142V384zm334 0v110h142V384z/,
  ''
);

const CTL_WHEELIE_DEF: TacticalIconDef =
  `<g transform="translate(0.6 3.6) rotate(-28 5 16) scale(0.84)">${LIB_MOTO_BODY}</g>` +
  '<path stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M2 21.6h10.8" opacity="0.65"/>' +
  '<path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M16 20.8a6.2 6.2 0 0 0 4.8-5M18.3 17.3l2.5-1.8l.8 2.9"/>';

const CTL_BRAKE_DEF = fromIconLib(rawCtlBrake);

const TACTICAL_ICON_BODIES: Readonly<Record<TacticalIconId, TacticalIconDef>> = {
  // Core 21 tactical HUD & touch control icons (from Iconify libraries)
  ctl_jump: {
    viewBox: '0 0 512 512',
    body:
      `<g transform="translate(0 28)">${LIB_JUMP_BODY}</g>` +
      '<rect x="96" y="446" width="320" height="24" rx="12" fill="currentColor" opacity="0.55"/>',
  },
  ctl_sprint: fromIconLib(rawCtlSprint),
  ctl_break: fromIconLib(rawCtlBreak),
  ctl_place: {
    viewBox: '0 0 256 256',
    body:
      `<g transform="translate(-8 -10) scale(0.84)">${LIB_CUBE_BODY}</g>` +
      '<path fill="currentColor" d="M228 184h-24v-24a12 12 0 0 0-24 0v24h-24a12 12 0 0 0 0 24h24v24a12 12 0 0 0 24 0v-24h24a12 12 0 0 0 0-24Z"/>',
  },
  ctl_interact: fromIconLib(rawCtlInteract),
  ctl_dismount:
    '<path fill="currentColor" d="M10.7 9.6V5.5H8l4-4l4 4h-2.7v4.1a1.3 1.3 0 0 1-2.6 0Z"/>' +
    `<g transform="translate(1.2 7.2) scale(0.9)">${LIB_MOTO_BODY}</g>`,
  ctl_mount:
    '<path fill="currentColor" d="M10.7 2a1.3 1.3 0 0 1 2.6 0v4.1H16l-4 4l-4-4h2.7Z"/>' +
    `<g transform="translate(1.2 7.2) scale(0.9)">${LIB_MOTO_BODY}</g>`,
  ctl_return_track:
    `<g transform="translate(-2.2 1.6) scale(0.8)">${LIB_ROAD_BODY}</g>` +
    `<g transform="translate(10.4 2.8) scale(0.74)" stroke="currentColor" stroke-width="0.55">${LIB_UTURN_BODY}</g>`,
  ctl_nitro: fromIconLib(rawCtlNitro),
  ctl_brake: CTL_BRAKE_DEF,
  ctl_wheelie: CTL_WHEELIE_DEF,
  ctl_attack: fromIconLib(rawCtlAttack),
  ctl_aim: fromIconLib(rawCtlAim),
  ctl_cam_eye: fromIconLib(rawCtlCamEye),
  ctl_item_use: fromIconLib(rawCtlItemUse),
  ctl_stash: fromIconLib(rawCtlStash),
  ctl_weapon_swap: fromIconLib(rawCtlWeaponSwap),
  ctl_skill_cast: fromIconLib(rawCtlSkillCast),
  ctl_build_mode: fromIconLib(rawCtlBuildMode),
  ctl_mode_swap: fromIconLib(rawCtlModeSwap),
  ctl_clear: fromIconLib(rawCtlClear),

  // Bespoke colorful melee weapon illustrations (game-specific props)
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

  // UI, Modal, Relic & Emote icons (from Iconify libraries)
  ticket: fromIconLib(rawTicket),
  target: fromIconLib(rawTarget),
  arcade: fromIconLib(rawArcade),
  temple: fromIconLib(rawTemple),
  compass: fromIconLib(rawCompass),
  handshake: fromIconLib(rawHandshake),
  gear: fromIconLib(rawGear),
  crown: fromIconLib(rawCrown),
  meteor: fromIconLib(rawMeteor),
  vortex: fromIconLib(rawVortex),
  gem: fromIconLib(rawGem),
  ice: fromIconLib(rawIce),
  brick: fromIconLib(rawBrick),
  trophy: fromIconLib(rawTrophy),
  sword: fromIconLib(rawSword),
  orb: fromIconLib(rawOrb),
  star: fromIconLib(rawStar),
  pushpin: fromIconLib(rawPushpin),
  close: fromIconLib(rawClose),
  emote_wheel: fromIconLib(rawEmoteWheel),
  emote_dance: fromIconLib(rawEmoteDance),
  emote_fold_arms: fromIconLib(rawEmoteFoldArms),
  emote_phone: fromIconLib(rawEmotePhone),
  emote_sit: fromIconLib(rawEmoteSit),
  emote_yes: fromIconLib(rawEmoteYes),
  emote_no: fromIconLib(rawEmoteNo),
  emote_roll: fromIconLib(rawEmoteRoll),
  emote_zombie: fromIconLib(rawEmoteZombie),
  stance_crouch: fromIconLib(rawStanceCrouch),
  stance_prone: fromIconLib(rawStanceProne),
  stance_slide:
    '<circle cx="8.6" cy="7.4" r="2.1" fill="currentColor"/>' +
    '<path d="M9.2 10.2l2.8 4.4" stroke="currentColor" stroke-width="2.9" stroke-linecap="round"/>' +
    '<path d="M9.8 11.2l-3.4 2.4M10.4 11.4l3.8-.6" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M12.0 14.6l7.8 2.6M11.6 14.8l-1.4 3.4 3.4.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.6 16.4h4.2M3.6 20.2h16.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity="0.68"/>',

  // Utility HUD icons (upgraded from 16x16 legacy rects to Iconify libraries)
  edit: fromIconLib(rawEdit),
  soundOn: fromIconLib(rawSoundOn),
  soundOff: fromIconLib(rawSoundOff),
  gyro: fromIconLib(rawGyro),
  regroup: fromIconLib(rawRegroup),
  upload: fromIconLib(rawUpload),
  reset: fromIconLib(rawReset),
  skull: fromIconLib(rawSkull),
  wheelie: CTL_WHEELIE_DEF,
  brake: CTL_BRAKE_DEF,
  arrowLeft: fromIconLib(rawArrowLeft),
  arrowRight: fromIconLib(rawArrowRight),
  globe: fromIconLib(rawGlobe),
  home: fromIconLib(rawHome),
  lock: fromIconLib(rawLock),
  unlock: fromIconLib(rawUnlock),
  copy: fromIconLib(rawCopy),
  dice: fromIconLib(rawDice),
  door: fromIconLib(rawDoor),
  walk: fromIconLib(rawWalk),
  road: fromIconLib(rawRoad),
  server: fromIconLib(rawServer),
  user: fromIconLib(rawUser),
};

/**
 * Handcrafted 16x16 color-accented pixel-art SVG primitives (`shape-rendering="crispEdges"`)
 * for game-specific arcade items, animals, weather, weapons & colorful HUD badges.
 */
const ICON_BODIES: Readonly<Record<LegacyPixelIconId, string>> = {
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

  const tacticalDef = (TACTICAL_ICON_BODIES as Partial<Record<PixelIconId, TacticalIconDef>>)[id];
  const svg = tacticalDef
    ? (() => {
        const viewBox = typeof tacticalDef === 'string' ? '0 0 24 24' : tacticalDef.viewBox;
        const body = typeof tacticalDef === 'string' ? tacticalDef : tacticalDef.body;
        return (
          `<svg class="vm-px-icon vm-tactical-icon${extra}" viewBox="${viewBox}" shape-rendering="geometricPrecision" fill="none" aria-hidden="true">` +
          body +
          '</svg>'
        );
      })()
    : `<svg class="vm-px-icon${extra}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">` +
      ((ICON_BODIES as Partial<Record<PixelIconId, string>>)[id] ?? '') +
      '</svg>';
  svgCache.set(key, svg);
  return svg;
}
