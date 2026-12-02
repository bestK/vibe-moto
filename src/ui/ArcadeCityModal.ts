import './arcadeCity.css';
import {
  CS16_ROOMS,
  SNOWBALL_ROOMS,
  type ArcadeConnectionStatus,
  type ArcadeGameId,
  type ArcadeGameSession,
  type ArcadeHudSnapshot,
  type ArcadeLeaderboardEntry,
  type ArcadeMatchResult,
  type ArcadeRoomPresence,
  type ArcadeRoomSpec,
} from '../gameplay/arcade/arcadeTypes';
import { SnowballArenaGame } from '../gameplay/arcade/SnowballArenaGame';
import {
  SNOW_FACES,
  SNOW_HATS,
  SNOW_SKINS,
  loadSavedSnowCosmetics,
  saveSnowCosmetics,
  type SnowCosmeticLoadout,
} from '../gameplay/arcade/snowball/snowballCosmetics';
import { Cs16ArenaGame } from '../gameplay/arcade/Cs16ArenaGame';
import { ArcadeMqttSync } from '../net/ArcadeMqttSync';
import { getLang, onLangChange, t, type Lang } from '../i18n';
import { ArcadeHall } from './ArcadeHall';
import { getPixelIconSvg } from './PixelIcons';

type ArcadeView = 'hall' | 'lobby' | 'playing';

export interface ArcadeCityModalCallbacks {
  onOpenChange?: (open: boolean) => void;
  onMatchReward?: (result: ArcadeMatchResult) => void;
  getPlayerName: () => string;
  getPlayerId?: () => string;
}

export interface ArcadeCityDebugState {
  open: boolean;
  view: ArcadeView;
  activeGame: ArcadeGameId | null;
  activeRoomId: string | null;
  activeRoomCode: string | null;
  roomCounts: { snowball: number; cs16: number };
  mqttStatus: ArcadeConnectionStatus;
  onlineHumans: number;
  roomHumans: Record<string, number>;
  hud: ArcadeHudSnapshot | null;
}

export interface ArcadeCityDebugHandle {
  open: (initialGame?: ArcadeGameId) => void;
  close: () => void;
  isOpen: () => boolean;
  joinRoom: (gameId: ArcadeGameId, roomNumber: 1 | 2 | 3) => void;
  leaveToLobby: () => void;
  getState: () => ArcadeCityDebugState;
}

declare global {
  interface Window {
    __VMOTO_ARCADE__?: ArcadeCityDebugHandle;
  }
}

interface TouchJoystickState {
  pointerId: number | null;
  centerX: number;
  centerY: number;
  radius: number;
}

interface TouchAimState {
  pointerId: number | null;
  lastX: number;
  lastY: number;
}

// ============================================================================
// Sharp Inline SVG Vector Icons (Zero Emoji)
// ============================================================================

const SVG_ATTR = 'aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter"';

const ICONS = {
  arcadeMark: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polygon points="10,2 18,6.5 18,13.5 10,18 2,13.5 2,6.5"/><polyline points="6,10 10,7 14,10 10,13 6,10"/></svg>`,
  signal: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><line x1="10" y1="16" x2="10" y2="9"/><circle cx="10" cy="7" r="1.5" fill="currentColor" stroke="none"/><path d="M6.2 10.8A5.4 5.4 0 0 1 6.2 3.2"/><path d="M13.8 3.2A5.4 5.4 0 0 1 13.8 10.8"/><path d="M3.5 13A9 9 0 0 1 3.5 1.2"/><path d="M16.5 1.2A9 9 0 0 1 16.5 13"/></svg>`,
  snowball: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="8.5" cy="10.5" r="5.5"/><circle cx="15.2" cy="6.2" r="2.4"/><circle cx="6.8" cy="8.8" r="1.2" fill="currentColor" stroke="none"/><line x1="12.6" y1="8.2" x2="13.7" y2="7.4"/></svg>`,
  crosshair: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="10" cy="10" r="6"/><line x1="10" y1="1.5" x2="10" y2="5.5"/><line x1="10" y1="14.5" x2="10" y2="18.5"/><line x1="1.5" y1="10" x2="5.5" y2="10"/><line x1="14.5" y1="10" x2="18.5" y2="10"/><circle cx="10" cy="10" r="1.1" fill="currentColor" stroke="none"/></svg>`,
  split: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="6" cy="10" r="3.4"/><circle cx="14.5" cy="10" r="3.4"/><polyline points="11.5,5 16.5,5 16.5,2.5"/><line x1="9.5" y1="10" x2="11" y2="10"/></svg>`,
  eject: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="6.2" cy="12.5" r="4.2"/><circle cx="15.5" cy="5.2" r="2.1" fill="currentColor" stroke="none"/><line x1="9.5" y1="9.8" x2="13.5" y2="6.8"/><polyline points="11,6.2 13.8,6.5 13.4,9.3"/></svg>`,
  fire: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="10" cy="10" r="4.8"/><line x1="10" y1="2" x2="10" y2="6"/><line x1="10" y1="14" x2="10" y2="18"/><line x1="2" y1="10" x2="6" y2="10"/><line x1="14" y1="10" x2="18" y2="10"/></svg>`,
  scope: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="10" cy="10" r="7.5"/><line x1="2.5" y1="10" x2="17.5" y2="10"/><line x1="10" y1="2.5" x2="10" y2="17.5"/><circle cx="10" cy="10" r="2"/></svg>`,
  reload: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><path d="M16.2 10A6.2 6.2 0 1 1 14 5.2"/><polyline points="14.5,2 14.5,5.8 10.7,5.8"/></svg>`,
  coin: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polygon points="10,2 17,6 17,14 10,18 3,14 3,6"/><circle cx="10" cy="10" r="3"/></svg>`,
  crown: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polygon points="2.5,15.5 3.5,6.5 7.5,10 10,4.5 12.5,10 16.5,6.5 17.5,15.5"/></svg>`,
  trophy: `<svg class="vm-ac-svg" viewBox="0 0 24 24" ${SVG_ATTR}><path d="M7 4h10v6a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2.5A3.5 3.5 0 0 0 7.5 12"/><path d="M17 6h3v2.5A3.5 3.5 0 0 1 16.5 12"/><line x1="12" y1="15" x2="12" y2="19"/><line x1="8" y1="19" x2="16" y2="19"/></svg>`,
  shieldOff: `<svg class="vm-ac-svg" viewBox="0 0 24 24" ${SVG_ATTR}><polygon points="12,2.5 20,6 20,12.5 12,21.5 4,12.5 4,6"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>`,
  users: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><circle cx="7.5" cy="6.8" r="2.6"/><path d="M2.8 16.2c.4-2.8 2.2-4.2 4.7-4.2s4.3 1.4 4.7 4.2"/><circle cx="14.2" cy="7.8" r="2"/><path d="M13.2 12.2c2 .2 3.5 1.4 3.9 4"/></svg>`,
  bolt: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polygon points="11.2,1.8 4,11 9.4,11 8.8,18.2 16,9 10.6,9" fill="currentColor" stroke="none"/></svg>`,
  arrowRight: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polyline points="7,4.5 13,10 7,15.5"/></svg>`,
  arrowLeft: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polyline points="13,4.5 7,10 13,15.5"/></svg>`,
  close: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><line x1="4.5" y1="4.5" x2="15.5" y2="15.5"/><line x1="15.5" y1="4.5" x2="4.5" y2="15.5"/></svg>`,
  refresh: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><path d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6"/><polyline points="15.2,2.2 15.2,6.2 11.2,6.2"/></svg>`,
  swapRoom: `<svg class="vm-ac-svg" viewBox="0 0 20 20" ${SVG_ATTR}><polyline points="13,3 17,6.5 13,10"/><line x1="3" y1="6.5" x2="17" y2="6.5"/><polyline points="7,10 3,13.5 7,17"/><line x1="17" y1="13.5" x2="3" y2="13.5"/></svg>`,
} as const;

function buildSnowballSchematicSvg(zh: boolean): string {
  const palaceLabel = zh ? '水晶冰宫 12,000KG' : 'ICE PALACE 12,000KG';
  const tierLabel = zh ? '撞碎长大 →' : 'ROLL · SMASH · GROW →';
  return `
    <svg class="vm-ac-schematic-svg" viewBox="0 0 420 176" aria-hidden="true">
      <defs>
        <linearGradient id="vm-ac-night-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#071022"/>
          <stop offset="100%" stop-color="#172c4d"/>
        </linearGradient>
        <linearGradient id="vm-ac-aurora" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stop-color="#49f2b0" stop-opacity="0"/>
          <stop offset="35%" stop-color="#49f2b0" stop-opacity="0.48"/>
          <stop offset="70%" stop-color="#8a6bff" stop-opacity="0.38"/>
          <stop offset="100%" stop-color="#6be2ff" stop-opacity="0"/>
        </linearGradient>
        <radialGradient id="vm-ac-snowball-3d" cx="35%" cy="30%" r="72%">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="60%" stop-color="#dceaff"/>
          <stop offset="100%" stop-color="#7c98c2"/>
        </radialGradient>
      </defs>
      <rect width="420" height="176" fill="url(#vm-ac-night-sky)"/>
      <!-- Aurora Ribbon -->
      <path d="M 10 42 Q 120 8 220 38 T 410 26 L 410 56 Q 310 72 210 58 T 10 68 Z" fill="url(#vm-ac-aurora)"/>
      <!-- Full Moon -->
      <circle cx="52" cy="38" r="16" fill="#eef6ff" opacity="0.95"/>
      <circle cx="52" cy="38" r="26" fill="#8fd0ff" opacity="0.16"/>
      <!-- Snowy Village Hill -->
      <path d="M 0 132 Q 110 120 220 128 T 420 96 L 420 176 L 0 176 Z" fill="#1b3254"/>
      <path d="M 0 144 Q 150 130 270 138 T 420 112 L 420 176 L 0 176 Z" fill="#2a4872"/>
      <!-- Glowing Ice Palace atop Hill -->
      <g transform="translate(332 76)">
        <polygon points="0,-42 14,-8 -14,-8" fill="#9cf2ff" stroke="#e4fbff" stroke-width="1.2"/>
        <polygon points="-22,-22 -11,8 -33,8" fill="#5cc6ff" opacity="0.9"/>
        <polygon points="22,-22 33,8 11,8" fill="#5cc6ff" opacity="0.9"/>
        <rect x="-24" y="-8" width="48" height="24" fill="#69d2ff" opacity="0.85"/>
        <rect x="-5" y="2" width="10" height="14" fill="#ffd27a"/>
        <text x="0" y="34" text-anchor="middle" fill="#8fe8ff" font-size="9" font-family="monospace" font-weight="800">${escapeHtml(palaceLabel)}</text>
      </g>
      <!-- Cozy Cottages & Christmas Firs -->
      <g transform="translate(185 118)">
        <rect x="-12" y="0" width="24" height="16" fill="#855638"/>
        <polygon points="-16,0 0,-14 16,0" fill="#eef6ff"/>
        <rect x="-6" y="4" width="5" height="5" fill="#ffd27a"/>
        <rect x="2" y="4" width="5" height="5" fill="#ffd27a"/>
      </g>
      <g transform="translate(232 122)">
        <polygon points="0,-24 10,0 -10,0" fill="#1e543f"/>
        <polygon points="0,-24 6,-10 -6,-10" fill="#eef6ff"/>
      </g>
      <!-- Iconic Smiling Snowball with Carrot Nose -->
      <g transform="translate(98 114)">
        <circle cx="0" cy="0" r="30" fill="url(#vm-ac-snowball-3d)" stroke="#eef8ff" stroke-width="1.5"/>
        <circle cx="-10" cy="-7" r="3.6" fill="#1b1c24"/>
        <circle cx="9" cy="-7" r="3.6" fill="#1b1c24"/>
        <polygon points="0,-1 16,2 0,6" fill="#f2761d"/>
        <circle cx="-11" cy="9" r="2.1" fill="#232530"/>
        <circle cx="-5" cy="12" r="2.1" fill="#232530"/>
        <circle cx="1" cy="13" r="2.1" fill="#232530"/>
        <circle cx="7" cy="12" r="2.1" fill="#232530"/>
        <circle cx="12" cy="9" r="2.1" fill="#232530"/>
      </g>
      <!-- Trajectory Arrow -->
      <path d="M 136 112 Q 210 92 288 86" fill="none" stroke="#ffd27a" stroke-width="1.8" stroke-dasharray="5 3"/>
      <polygon points="286,81 296,85 287,91" fill="#ffd27a"/>
      <text x="208" y="84" text-anchor="middle" fill="#ffd27a" font-size="9.5" font-family="monospace" font-weight="700">${escapeHtml(tierLabel)}</text>
      <text x="12" y="16" fill="rgba(143,232,255,0.8)" font-size="9.5" font-family="monospace" font-weight="700">3D WINTER ARENA // ROLL · SMASH · GROW</text>
      <text x="408" y="16" text-anchor="end" fill="rgba(255,210,122,0.8)" font-size="9.5" font-family="monospace">WEBGL 3D</text>
    </svg>
  `;
}

function buildCs16SchematicSvg(zh: boolean): string {
  const sightLabel = zh ? '中路狙击线' : 'MID SIGHTLINE';
  const siteALabel = zh ? 'A 包点' : 'SITE A';
  const siteBLabel = zh ? 'B 包点' : 'SITE B';
  return `
    <svg class="vm-ac-schematic-svg" viewBox="0 0 420 176" aria-hidden="true">
      <defs>
        <pattern id="vm-ac-grid-cs" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(255,148,41,0.08)" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="420" height="176" fill="#0d0b09"/>
      <rect width="420" height="176" fill="url(#vm-ac-grid-cs)"/>

      <!-- Tactical map blocks -->
      <rect x="44" y="34" width="66" height="44" fill="rgba(255,148,41,0.10)" stroke="rgba(255,148,41,0.45)" stroke-width="1.4"/>
      <rect x="44" y="102" width="66" height="44" fill="rgba(255,148,41,0.08)" stroke="rgba(255,148,41,0.35)" stroke-width="1.4"/>
      <rect x="168" y="28" width="84" height="34" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.18)" stroke-width="1.2"/>
      <rect x="168" y="116" width="84" height="34" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.18)" stroke-width="1.2"/>
      <rect x="308" y="34" width="68" height="44" fill="rgba(53,224,123,0.08)" stroke="rgba(53,224,123,0.4)" stroke-width="1.4"/>
      <rect x="308" y="102" width="68" height="44" fill="rgba(255,148,41,0.08)" stroke="rgba(255,148,41,0.35)" stroke-width="1.4"/>

      <text x="77" y="60" text-anchor="middle" fill="#ffb866" font-size="10" font-family="monospace" font-weight="700">${escapeHtml(siteALabel)}</text>
      <text x="342" y="60" text-anchor="middle" fill="#63f59d" font-size="10" font-family="monospace" font-weight="700">${escapeHtml(siteBLabel)}</text>

      <!-- Sightline & central optic reticle -->
      <line x1="92" y1="88" x2="328" y2="88" stroke="#ff9429" stroke-width="1.5" stroke-dasharray="6 4"/>
      <circle cx="92" cy="88" r="6" fill="#46c8ff" stroke="#d8f5ff" stroke-width="1.5"/>
      <circle cx="328" cy="88" r="6" fill="#ff5a67" stroke="#ffd4d8" stroke-width="1.5"/>

      <g transform="translate(210 88)">
        <circle cx="0" cy="0" r="24" fill="rgba(255,148,41,0.08)" stroke="#ff9429" stroke-width="1.5"/>
        <circle cx="0" cy="0" r="9" fill="none" stroke="rgba(255,196,120,0.75)" stroke-width="1"/>
        <line x1="-32" y1="0" x2="-13" y2="0" stroke="#ff9429" stroke-width="1.5"/>
        <line x1="13" y1="0" x2="32" y2="0" stroke="#ff9429" stroke-width="1.5"/>
        <line x1="0" y1="-32" x2="0" y2="-13" stroke="#ff9429" stroke-width="1.5"/>
        <line x1="0" y1="13" x2="0" y2="32" stroke="#ff9429" stroke-width="1.5"/>
        <circle cx="0" cy="0" r="2" fill="#ff9429"/>
      </g>
      <text x="210" y="139" text-anchor="middle" fill="#ffb866" font-size="9.5" font-family="monospace" font-weight="700">${escapeHtml(sightLabel)}</text>

      <text x="12" y="18" fill="rgba(255,148,41,0.78)" font-size="9.5" font-family="monospace" font-weight="700">FPS ARENA // AK47 · M4A1 · AWP · DEAGLE</text>
      <text x="408" y="18" text-anchor="end" fill="rgba(182,170,152,0.7)" font-size="9.5" font-family="monospace">CT VS T</text>
    </svg>
  `;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimer(sec: number): string {
  const clamped = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export class ArcadeCityModal {
  private readonly parent: HTMLElement;
  private readonly callbacks: ArcadeCityModalCallbacks;
  private readonly root: HTMLDivElement;
  private readonly shell: HTMLDivElement;
  private readonly hall: ArcadeHall;

  // Lobby DOM refs
  private readonly lobbyEl: HTMLDivElement;
  private readonly brandTitleEl: HTMLSpanElement;
  private readonly mqttChipEl: HTMLDivElement;
  private readonly mqttStatusTextEl: HTMLSpanElement;
  private readonly mqttHumansTextEl: HTMLSpanElement;
  private readonly modeSnowBtn: HTMLButtonElement;
  private readonly modeSnowLabelEl: HTMLSpanElement;
  private readonly modeSnowCountEl: HTMLSpanElement;
  private readonly modeCsBtn: HTMLButtonElement;
  private readonly modeCsLabelEl: HTMLSpanElement;
  private readonly modeCsCountEl: HTMLSpanElement;
  private readonly openHallBtn: HTMLButtonElement;
  private readonly closeLobbyBtn: HTMLButtonElement;

  // Lobby Left Showcase DOM refs
  private readonly showcaseEl: HTMLElement;
  private readonly showcaseTagEl: HTMLSpanElement;
  private readonly showcaseMetaEl: HTMLSpanElement;
  private readonly showcaseTitleEl: HTMLHeadingElement;
  private readonly showcaseDescEl: HTMLParagraphElement;
  private readonly schematicEl: HTMLDivElement;
  private readonly keyguideEl: HTMLDivElement;
  private readonly snowWardrobeEl: HTMLDivElement;
  private snowCosmetics: SnowCosmeticLoadout = loadSavedSnowCosmetics();
  private readonly quickMatchBtn: HTMLButtonElement;

  // Lobby Right Room List DOM refs
  private readonly roomsHeadingEl: HTMLSpanElement;
  private readonly roomsSubEl: HTMLSpanElement;
  private readonly roomListEl: HTMLDivElement;

  // Stage DOM refs
  private readonly stageEl: HTMLDivElement;
  private readonly stageBadgeEl: HTMLSpanElement;
  private readonly roomSwitchEl: HTMLDivElement;
  private readonly snowHudGroupEl: HTMLDivElement;
  private readonly snowMassValEl: HTMLSpanElement;
  private readonly snowMassLabelEl: HTMLSpanElement;
  private readonly snowCellsPillEl: HTMLSpanElement;
  private readonly snowRankLabelEl: HTMLSpanElement;
  private readonly snowRankValEl: HTMLSpanElement;
  private readonly csHudGroupEl: HTMLDivElement;
  private readonly scoreBlueEl: HTMLSpanElement;
  private readonly scoreRedEl: HTMLSpanElement;
  private readonly scoreGoalEl: HTMLSpanElement;
  private readonly csVitalEl: HTMLSpanElement;
  private readonly csKdEl: HTMLSpanElement;
  private readonly csWeaponEl: HTMLSpanElement;
  private readonly stageTimerEl: HTMLSpanElement;
  private readonly stageMqttEl: HTMLSpanElement;
  private readonly backLobbyBtn: HTMLButtonElement;
  private readonly exitArcadeBtn: HTMLButtonElement;
  private readonly viewportEl: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private readonly leaderboardEl: HTMLElement;
  private readonly leaderboardHeadEl: HTMLDivElement;
  private readonly leaderboardListEl: HTMLDivElement;
  private readonly controlsKeysEl: HTMLDivElement;
  private readonly controlsStatusEl: HTMLSpanElement;
  private snowSplitHintChip: HTMLSpanElement | null = null;
  private snowEjectHintChip: HTMLSpanElement | null = null;

  // Touch overlay refs
  private readonly touchOverlayEl: HTMLDivElement;
  private readonly touchJoyEl: HTMLDivElement;
  private readonly touchKnobEl: HTMLDivElement;
  // Snowball mobile touch refs
  private readonly touchSnowActionsEl: HTMLDivElement;
  private readonly touchSplitBtn: HTMLButtonElement;
  private readonly touchEjectBtn: HTMLButtonElement;
  // CS 1.6 mobile touch refs
  private readonly touchCsRightEl: HTMLDivElement;
  private readonly touchAimPadEl: HTMLDivElement;
  private readonly touchFireBtn: HTMLButtonElement;
  private readonly touchScopeBtn: HTMLButtonElement;
  private readonly touchReloadBtn: HTMLButtonElement;
  private readonly touchWeaponsEl: HTMLDivElement;
  private readonly weaponButtons: HTMLButtonElement[] = [];

  // Result overlay refs
  private readonly resultOverlayEl: HTMLDivElement;
  private readonly resultCardEl: HTMLDivElement;
  private readonly resultIconEl: HTMLDivElement;
  private readonly resultBannerEl: HTMLHeadingElement;
  private readonly resultSummaryEl: HTMLParagraphElement;
  private readonly resultStat1LabelEl: HTMLSpanElement;
  private readonly resultStat1ValEl: HTMLSpanElement;
  private readonly resultStat2LabelEl: HTMLSpanElement;
  private readonly resultStat2ValEl: HTMLSpanElement;
  private readonly resultStat3LabelEl: HTMLSpanElement;
  private readonly resultStat3ValEl: HTMLSpanElement;
  private readonly resultCoinsEl: HTMLDivElement;
  private readonly playAgainBtn: HTMLButtonElement;
  private readonly switchRoomBtn: HTMLButtonElement;
  private readonly resultLobbyBtn: HTMLButtonElement;

  // State
  private lang: Lang = getLang();
  private opened = false;
  private view: ArcadeView = 'lobby';
  private returnToHall = false;
  private selectedMode: ArcadeGameId = 'snowball';
  private activeGame: ArcadeGameId | null = null;
  private activeRoom: ArcadeRoomSpec | null = null;
  private activeWeaponSlot = 1;
  private session: ArcadeGameSession | null = null;
  private latestHud: ArcadeHudSnapshot | null = null;
  private lastMatchResult: ArcadeMatchResult | null = null;
  private rewardGrantedForSession = false;
  private lastCanvasW = 0;
  private lastCanvasH = 0;
  private destroyed = false;

  // MQTT Sync State
  private readonly fallbackLocalId: string;
  private arcadeMqtt: ArcadeMqttSync | null = null;
  private mqttStatus: ArcadeConnectionStatus = 'offline';
  private lobbyPresence: Record<string, ArcadeRoomPresence> = {};
  private unsubMqttStatus: (() => void) | null = null;
  private unsubMqttPresence: (() => void) | null = null;

  private readonly joyState: TouchJoystickState = {
    pointerId: null,
    centerX: 0,
    centerY: 0,
    radius: 36,
  };
  private readonly aimState: TouchAimState = {
    pointerId: null,
    lastX: 0,
    lastY: 0,
  };
  private primaryPointerId: number | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private unsubLang: (() => void) | null = null;
  private readonly handleWindowKeyDown: (e: KeyboardEvent) => void;
  private readonly handleWindowResize: () => void;
  private readonly handleTouchReveal: () => void;

  constructor(parent: HTMLElement, callbacks: ArcadeCityModalCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;
    this.fallbackLocalId = `ac_${Math.random().toString(36).slice(2, 10)}`;

    this.root = document.createElement('div');
    this.root.className = 'vm-arcade-modal is-hidden';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.dataset.arcadeModal = 'root';

    this.shell = document.createElement('div');
    this.shell.className = 'vm-ac-shell';
    this.root.appendChild(this.shell);
    this.hall = new ArcadeHall({
      onDirectory: () => this.showLobbyView('lobby'),
      onJoinRoom: (room) => this.joinRoom(room.gameId, room.roomNumber),
      onExit: () => this.close(),
    }, this.lang);
    this.shell.appendChild(this.hall.element);

    // =========================================================================
    // 1. ROOM DIRECTORY (Street Arcade Hardware Console)
    // =========================================================================
    this.lobbyEl = document.createElement('div');
    this.lobbyEl.className = 'vm-ac-lobby';
    this.lobbyEl.tabIndex = -1;
    this.lobbyEl.dataset.mode = this.selectedMode;
    this.shell.appendChild(this.lobbyEl);

    const headerEl = document.createElement('header');
    headerEl.className = 'vm-ac-header';

    const brandClusterEl = document.createElement('div');
    brandClusterEl.className = 'vm-ac-brand-cluster';

    const brandEl = document.createElement('div');
    brandEl.className = 'vm-ac-brand';
    const brandIconEl = document.createElement('span');
    brandIconEl.className = 'vm-ac-brand-icon';
    brandIconEl.innerHTML = ICONS.arcadeMark;
    this.brandTitleEl = document.createElement('span');
    this.brandTitleEl.className = 'vm-ac-title';
    brandEl.append(brandIconEl, this.brandTitleEl);

    this.mqttChipEl = document.createElement('div');
    this.mqttChipEl.className = 'vm-ac-mqtt-chip';
    this.mqttChipEl.dataset.status = 'offline';
    const mqttIconEl = document.createElement('span');
    mqttIconEl.className = 'vm-ac-mqtt-icon';
    mqttIconEl.innerHTML = ICONS.signal;
    const mqttDotEl = document.createElement('span');
    mqttDotEl.className = 'vm-ac-mqtt-dot';
    this.mqttStatusTextEl = document.createElement('span');
    this.mqttStatusTextEl.className = 'vm-ac-mqtt-status';
    const mqttDivider = document.createElement('span');
    mqttDivider.className = 'vm-ac-mqtt-sep';
    this.mqttHumansTextEl = document.createElement('span');
    this.mqttHumansTextEl.className = 'vm-ac-mqtt-humans';
    this.mqttChipEl.append(
      mqttIconEl,
      mqttDotEl,
      this.mqttStatusTextEl,
      mqttDivider,
      this.mqttHumansTextEl
    );

    brandClusterEl.append(brandEl, this.mqttChipEl);

    const headerRightEl = document.createElement('div');
    headerRightEl.className = 'vm-ac-header-right';

    const modeSwitchEl = document.createElement('div');
    modeSwitchEl.className = 'vm-ac-mode-switch';
    modeSwitchEl.setAttribute('role', 'tablist');

    this.modeSnowBtn = document.createElement('button');
    this.modeSnowBtn.type = 'button';
    this.modeSnowBtn.className = 'vm-ac-mode-tab is-active';
    this.modeSnowBtn.dataset.mode = 'snowball';
    this.modeSnowBtn.setAttribute('role', 'tab');
    const snowTabIcon = document.createElement('span');
    snowTabIcon.className = 'vm-ac-tab-icon';
    snowTabIcon.innerHTML = ICONS.snowball;
    this.modeSnowLabelEl = document.createElement('span');
    this.modeSnowCountEl = document.createElement('span');
    this.modeSnowCountEl.className = 'vm-ac-tab-count';
    this.modeSnowBtn.append(snowTabIcon, this.modeSnowLabelEl, this.modeSnowCountEl);

    this.modeCsBtn = document.createElement('button');
    this.modeCsBtn.type = 'button';
    this.modeCsBtn.className = 'vm-ac-mode-tab';
    this.modeCsBtn.dataset.mode = 'cs16';
    this.modeCsBtn.setAttribute('role', 'tab');
    const csTabIcon = document.createElement('span');
    csTabIcon.className = 'vm-ac-tab-icon';
    csTabIcon.innerHTML = ICONS.crosshair;
    this.modeCsLabelEl = document.createElement('span');
    this.modeCsCountEl = document.createElement('span');
    this.modeCsCountEl.className = 'vm-ac-tab-count';
    this.modeCsBtn.append(csTabIcon, this.modeCsLabelEl, this.modeCsCountEl);

    modeSwitchEl.append(this.modeSnowBtn, this.modeCsBtn);

    this.closeLobbyBtn = document.createElement('button');
    this.closeLobbyBtn.type = 'button';
    this.closeLobbyBtn.className = 'vm-ac-btn vm-ac-btn--close';
    this.closeLobbyBtn.dataset.arcadeAction = 'close';

    this.openHallBtn = document.createElement('button');
    this.openHallBtn.type = 'button';
    this.openHallBtn.className = 'vm-ac-btn vm-ac-hall-back';
    this.openHallBtn.dataset.arcadeAction = 'open-hall';
    headerRightEl.append(modeSwitchEl, this.openHallBtn, this.closeLobbyBtn);
    headerEl.append(brandClusterEl, headerRightEl);
    this.lobbyEl.appendChild(headerEl);

    // Main Split Deck
    const deckEl = document.createElement('div');
    deckEl.className = 'vm-ac-deck';

    // Left Column: Active Mode Showcase & Quick Deploy
    this.showcaseEl = document.createElement('section');
    this.showcaseEl.className = 'vm-ac-showcase';

    const showcaseTopEl = document.createElement('div');
    showcaseTopEl.className = 'vm-ac-showcase-top';
    this.showcaseTagEl = document.createElement('span');
    this.showcaseTagEl.className = 'vm-ac-showcase-tag';
    this.showcaseMetaEl = document.createElement('span');
    this.showcaseMetaEl.className = 'vm-ac-showcase-meta';
    showcaseTopEl.append(this.showcaseTagEl, this.showcaseMetaEl);

    this.showcaseTitleEl = document.createElement('h2');
    this.showcaseTitleEl.className = 'vm-ac-showcase-title';
    this.showcaseDescEl = document.createElement('p');
    this.showcaseDescEl.className = 'vm-ac-showcase-desc';

    this.schematicEl = document.createElement('div');
    this.schematicEl.className = 'vm-ac-schematic';

    this.keyguideEl = document.createElement('div');
    this.keyguideEl.className = 'vm-ac-keyguide';

    this.snowWardrobeEl = document.createElement('div');
    this.snowWardrobeEl.className = 'vm-ac-snow-wardrobe';

    this.quickMatchBtn = document.createElement('button');
    this.quickMatchBtn.type = 'button';
    this.quickMatchBtn.className = 'vm-ac-quick-btn';
    this.quickMatchBtn.dataset.arcadeAction = 'quick-match';

    this.showcaseEl.append(
      showcaseTopEl,
      this.showcaseTitleEl,
      this.showcaseDescEl,
      this.schematicEl,
      this.keyguideEl,
      this.snowWardrobeEl,
      this.quickMatchBtn
    );

    // Right Column: 3-Room Server List
    const roomsPanelEl = document.createElement('section');
    roomsPanelEl.className = 'vm-ac-rooms-panel';

    const roomsHeaderEl = document.createElement('div');
    roomsHeaderEl.className = 'vm-ac-rooms-head';
    this.roomsHeadingEl = document.createElement('span');
    this.roomsHeadingEl.className = 'vm-ac-rooms-heading';
    this.roomsSubEl = document.createElement('span');
    this.roomsSubEl.className = 'vm-ac-rooms-sub';
    roomsHeaderEl.append(this.roomsHeadingEl, this.roomsSubEl);

    this.roomListEl = document.createElement('div');
    this.roomListEl.className = 'vm-ac-room-list';

    roomsPanelEl.append(roomsHeaderEl, this.roomListEl);
    deckEl.append(this.showcaseEl, roomsPanelEl);
    this.lobbyEl.appendChild(deckEl);

    // =========================================================================
    // 2. IN-GAME STAGE VIEW
    // =========================================================================
    this.stageEl = document.createElement('div');
    this.stageEl.className = 'vm-ac-stage is-hidden';
    this.shell.appendChild(this.stageEl);

    const stageBarEl = document.createElement('div');
    stageBarEl.className = 'vm-ac-stage-bar';

    const stageLeftEl = document.createElement('div');
    stageLeftEl.className = 'vm-ac-stage-left';

    this.stageBadgeEl = document.createElement('span');
    this.stageBadgeEl.className = 'vm-ac-stage-badge';

    this.roomSwitchEl = document.createElement('div');
    this.roomSwitchEl.className = 'vm-ac-room-switch';
    stageLeftEl.append(this.stageBadgeEl, this.roomSwitchEl);

    const stageHudEl = document.createElement('div');
    stageHudEl.className = 'vm-ac-stage-hud';

    // Snowball-specific top HUD cluster
    this.snowHudGroupEl = document.createElement('div');
    this.snowHudGroupEl.className = 'vm-ac-hud-group vm-ac-hud-snow';

    const massChip = document.createElement('span');
    massChip.className = 'vm-ac-hud-chip vm-ac-hud-chip--mass';
    this.snowMassLabelEl = document.createElement('span');
    this.snowMassLabelEl.className = 'vm-ac-hud-label';
    this.snowMassValEl = document.createElement('span');
    this.snowMassValEl.className = 'vm-ac-hud-val';
    this.snowMassValEl.textContent = '0';
    this.snowCellsPillEl = document.createElement('span');
    this.snowCellsPillEl.className = 'vm-ac-cells-pill is-hidden';
    massChip.append(this.snowMassLabelEl, this.snowMassValEl, this.snowCellsPillEl);

    const rankChip = document.createElement('span');
    rankChip.className = 'vm-ac-hud-chip vm-ac-hud-chip--rank';
    this.snowRankLabelEl = document.createElement('span');
    this.snowRankLabelEl.className = 'vm-ac-hud-label';
    this.snowRankValEl = document.createElement('span');
    this.snowRankValEl.className = 'vm-ac-hud-val';
    this.snowRankValEl.textContent = '#1';
    rankChip.append(this.snowRankLabelEl, this.snowRankValEl);

    this.snowHudGroupEl.append(massChip, rankChip);

    // CS 1.6-specific top HUD cluster
    this.csHudGroupEl = document.createElement('div');
    this.csHudGroupEl.className = 'vm-ac-hud-group vm-ac-hud-cs is-hidden';

    const scoreChip = document.createElement('span');
    scoreChip.className = 'vm-ac-hud-chip vm-ac-score-pill';
    const ctTag = document.createElement('span');
    ctTag.className = 'vm-ac-team-tag vm-ac-team-tag--ct';
    ctTag.textContent = 'CT';
    this.scoreBlueEl = document.createElement('span');
    this.scoreBlueEl.className = 'vm-ac-score-blue';
    this.scoreBlueEl.textContent = '0';
    const scoreSep = document.createElement('span');
    scoreSep.className = 'vm-ac-score-sep';
    scoreSep.textContent = ':';
    this.scoreRedEl = document.createElement('span');
    this.scoreRedEl.className = 'vm-ac-score-red';
    this.scoreRedEl.textContent = '0';
    const tTag = document.createElement('span');
    tTag.className = 'vm-ac-team-tag vm-ac-team-tag--t';
    tTag.textContent = 'T';
    this.scoreGoalEl = document.createElement('span');
    this.scoreGoalEl.className = 'vm-ac-score-goal';
    this.scoreGoalEl.textContent = '/15';
    scoreChip.append(ctTag, this.scoreBlueEl, scoreSep, this.scoreRedEl, tTag, this.scoreGoalEl);

    this.csVitalEl = document.createElement('span');
    this.csVitalEl.className = 'vm-ac-hud-chip vm-ac-cs-vital';
    this.csVitalEl.textContent = 'HP 100';

    this.csKdEl = document.createElement('span');
    this.csKdEl.className = 'vm-ac-hud-chip vm-ac-cs-kd';
    this.csKdEl.textContent = 'K/D 0/0';

    this.csWeaponEl = document.createElement('span');
    this.csWeaponEl.className = 'vm-ac-hud-chip vm-ac-cs-weapon';
    this.csWeaponEl.textContent = 'AK-47';

    this.csHudGroupEl.append(scoreChip, this.csVitalEl, this.csKdEl, this.csWeaponEl);

    // Shared Timer & Live MQTT human count badge
    this.stageTimerEl = document.createElement('span');
    this.stageTimerEl.className = 'vm-ac-timer-pill';
    this.stageTimerEl.textContent = '02:00';

    this.stageMqttEl = document.createElement('span');
    this.stageMqttEl.className = 'vm-ac-stage-mqtt';
    this.stageMqttEl.dataset.status = 'offline';

    stageHudEl.append(this.snowHudGroupEl, this.csHudGroupEl, this.stageTimerEl, this.stageMqttEl);

    const stageRightEl = document.createElement('div');
    stageRightEl.className = 'vm-ac-stage-right';

    this.backLobbyBtn = document.createElement('button');
    this.backLobbyBtn.type = 'button';
    this.backLobbyBtn.className = 'vm-ac-btn';
    this.backLobbyBtn.dataset.arcadeAction = 'lobby';

    this.exitArcadeBtn = document.createElement('button');
    this.exitArcadeBtn.type = 'button';
    this.exitArcadeBtn.className = 'vm-ac-btn vm-ac-btn--close';
    this.exitArcadeBtn.dataset.arcadeAction = 'close';

    stageRightEl.append(this.backLobbyBtn, this.exitArcadeBtn);
    stageBarEl.append(stageLeftEl, stageHudEl, stageRightEl);

    // Viewport
    this.viewportEl = document.createElement('div');
    this.viewportEl.className = 'vm-ac-stage-viewport';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vm-arcade-canvas';
    this.canvas.tabIndex = 0;
    this.viewportEl.appendChild(this.canvas);

    // Snowball Top-Right Floating Minimal Leaderboard
    this.leaderboardEl = document.createElement('aside');
    this.leaderboardEl.className = 'vm-ac-leaderboard is-hidden';
    this.leaderboardHeadEl = document.createElement('div');
    this.leaderboardHeadEl.className = 'vm-ac-lb-head';
    this.leaderboardListEl = document.createElement('div');
    this.leaderboardListEl.className = 'vm-ac-lb-list';
    this.leaderboardEl.append(this.leaderboardHeadEl, this.leaderboardListEl);
    this.viewportEl.appendChild(this.leaderboardEl);

    // Mobile Touch Overlay (Game-Differentiated)
    this.touchOverlayEl = document.createElement('div');
    this.touchOverlayEl.className = 'vm-ac-touch-overlay';

    // Shared left virtual joystick
    this.touchJoyEl = document.createElement('div');
    this.touchJoyEl.className = 'vm-ac-touch-joy';
    const joyCrossH = document.createElement('span');
    joyCrossH.className = 'vm-ac-joy-axis vm-ac-joy-axis--h';
    const joyCrossV = document.createElement('span');
    joyCrossV.className = 'vm-ac-joy-axis vm-ac-joy-axis--v';
    this.touchKnobEl = document.createElement('div');
    this.touchKnobEl.className = 'vm-ac-touch-knob';
    this.touchJoyEl.append(joyCrossH, joyCrossV, this.touchKnobEl);

    // Snowball dedicated mobile buttons (SPLIT + EJECT, no CS aim/weapons)
    this.touchSnowActionsEl = document.createElement('div');
    this.touchSnowActionsEl.className = 'vm-ac-touch-snow';

    this.touchEjectBtn = document.createElement('button');
    this.touchEjectBtn.type = 'button';
    this.touchEjectBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--eject';

    this.touchSplitBtn = document.createElement('button');
    this.touchSplitBtn.type = 'button';
    this.touchSplitBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--split';

    this.touchSnowActionsEl.append(this.touchEjectBtn, this.touchSplitBtn);

    // CS 1.6 dedicated mobile controls (top 1-4 weapons, right aim pad + fire/scope/reload)
    this.touchWeaponsEl = document.createElement('div');
    this.touchWeaponsEl.className = 'vm-ac-touch-weapons is-hidden';
    const weaponSpecs: ReadonlyArray<{ slot: number; label: string }> = [
      { slot: 1, label: '1 AK' },
      { slot: 2, label: '2 M4' },
      { slot: 3, label: '3 AWP' },
      { slot: 4, label: '4 DGL' },
    ];
    for (const ws of weaponSpecs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-ac-weapon-tap';
      btn.textContent = ws.label;
      btn.dataset.slot = String(ws.slot);
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.activeWeaponSlot = ws.slot;
        this.syncWeaponButtons();
        this.session?.selectSlot?.(ws.slot);
      });
      this.weaponButtons.push(btn);
      this.touchWeaponsEl.appendChild(btn);
    }

    this.touchCsRightEl = document.createElement('div');
    this.touchCsRightEl.className = 'vm-ac-touch-cs-right is-hidden';

    this.touchAimPadEl = document.createElement('div');
    this.touchAimPadEl.className = 'vm-ac-touch-aim-pad';

    const csBtnRow = document.createElement('div');
    csBtnRow.className = 'vm-ac-touch-cs-actions';

    this.touchReloadBtn = document.createElement('button');
    this.touchReloadBtn.type = 'button';
    this.touchReloadBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--reload';

    this.touchScopeBtn = document.createElement('button');
    this.touchScopeBtn.type = 'button';
    this.touchScopeBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--scope';

    this.touchFireBtn = document.createElement('button');
    this.touchFireBtn.type = 'button';
    this.touchFireBtn.className = 'vm-ac-touch-btn vm-ac-touch-btn--fire';

    csBtnRow.append(this.touchReloadBtn, this.touchScopeBtn, this.touchFireBtn);
    this.touchCsRightEl.append(this.touchAimPadEl, csBtnRow);

    this.touchOverlayEl.append(
      this.touchJoyEl,
      this.touchSnowActionsEl,
      this.touchWeaponsEl,
      this.touchCsRightEl
    );
    this.viewportEl.appendChild(this.touchOverlayEl);

    // Match Result Overlay
    this.resultOverlayEl = document.createElement('div');
    this.resultOverlayEl.className = 'vm-ac-result-overlay is-hidden';

    this.resultCardEl = document.createElement('div');
    this.resultCardEl.className = 'vm-ac-result-card';

    const resultHeaderEl = document.createElement('div');
    resultHeaderEl.className = 'vm-ac-result-head';
    this.resultIconEl = document.createElement('div');
    this.resultIconEl.className = 'vm-ac-result-icon';
    this.resultBannerEl = document.createElement('h3');
    this.resultBannerEl.className = 'vm-ac-result-banner';
    resultHeaderEl.append(this.resultIconEl, this.resultBannerEl);

    this.resultSummaryEl = document.createElement('p');
    this.resultSummaryEl.className = 'vm-ac-result-summary';

    const statsEl = document.createElement('div');
    statsEl.className = 'vm-ac-result-stats';

    const stat1 = this.createResultStatBox();
    this.resultStat1LabelEl = stat1.labelEl;
    this.resultStat1ValEl = stat1.valEl;

    const stat2 = this.createResultStatBox();
    this.resultStat2LabelEl = stat2.labelEl;
    this.resultStat2ValEl = stat2.valEl;

    const stat3 = this.createResultStatBox();
    this.resultStat3LabelEl = stat3.labelEl;
    this.resultStat3ValEl = stat3.valEl;

    statsEl.append(stat1.boxEl, stat2.boxEl, stat3.boxEl);

    this.resultCoinsEl = document.createElement('div');
    this.resultCoinsEl.className = 'vm-ac-result-coins';

    const resultActionsEl = document.createElement('div');
    resultActionsEl.className = 'vm-ac-result-actions';

    this.playAgainBtn = document.createElement('button');
    this.playAgainBtn.type = 'button';
    this.playAgainBtn.className = 'vm-ac-btn vm-ac-btn--primary';
    this.playAgainBtn.dataset.arcadeAction = 'restart';

    this.switchRoomBtn = document.createElement('button');
    this.switchRoomBtn.type = 'button';
    this.switchRoomBtn.className = 'vm-ac-btn';
    this.switchRoomBtn.dataset.arcadeAction = 'switch-room';

    this.resultLobbyBtn = document.createElement('button');
    this.resultLobbyBtn.type = 'button';
    this.resultLobbyBtn.className = 'vm-ac-btn';
    this.resultLobbyBtn.dataset.arcadeAction = 'result-lobby';

    resultActionsEl.append(this.playAgainBtn, this.switchRoomBtn, this.resultLobbyBtn);
    this.resultCardEl.append(
      resultHeaderEl,
      this.resultSummaryEl,
      statsEl,
      this.resultCoinsEl,
      resultActionsEl
    );
    this.resultOverlayEl.appendChild(this.resultCardEl);
    this.viewportEl.appendChild(this.resultOverlayEl);

    // Bottom Keycap Controls Hint Bar
    const controlsBarEl = document.createElement('div');
    controlsBarEl.className = 'vm-ac-controls-bar';
    this.controlsKeysEl = document.createElement('div');
    this.controlsKeysEl.className = 'vm-ac-controls-keys';
    this.controlsStatusEl = document.createElement('span');
    this.controlsStatusEl.className = 'vm-ac-controls-status';
    controlsBarEl.append(this.controlsKeysEl, this.controlsStatusEl);

    this.stageEl.append(stageBarEl, this.viewportEl, controlsBarEl);

    // Mount into parent
    this.parent.appendChild(this.root);

    // Wire Lobby & Stage Events
    this.modeSnowBtn.addEventListener('click', () => this.selectMode('snowball'));
    this.modeCsBtn.addEventListener('click', () => this.selectMode('cs16'));
    this.quickMatchBtn.addEventListener('click', () => this.quickJoinSelectedMode());
    this.openHallBtn.addEventListener('click', () => this.openHall());
    this.closeLobbyBtn.addEventListener('click', () => this.close());
    this.backLobbyBtn.addEventListener('click', () => this.leaveToLobby());
    this.exitArcadeBtn.addEventListener('click', () => this.close());
    this.playAgainBtn.addEventListener('click', () => this.restartCurrentMatch());
    this.switchRoomBtn.addEventListener('click', () => this.joinNextRoom());
    this.resultLobbyBtn.addEventListener('click', () => this.leaveToLobby());

    // Backdrop click exits only when not in a match.
    this.root.addEventListener('click', (ev) => {
      if (ev.target === this.root && this.view !== 'playing') {
        this.close();
      }
    });

    this.bindTouchControls();

    this.handleWindowKeyDown = (ev: KeyboardEvent) => {
      if (!this.opened) return;
      if (ev.key === 'Escape') {
        if (typeof document !== 'undefined' && document.pointerLockElement) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (this.view === 'playing') {
          this.leaveToLobby();
        } else if (this.view === 'lobby' && this.returnToHall) {
          this.showLobbyView('hall');
        } else {
          this.close();
        }
      }
    };
    window.addEventListener('keydown', this.handleWindowKeyDown);

    this.handleWindowResize = () => {
      if (this.opened && this.view === 'playing') {
        this.syncCanvasSize();
      }
    };
    window.addEventListener('resize', this.handleWindowResize);

    this.handleTouchReveal = () => {
      this.touchOverlayEl.classList.add('is-forced-visible');
    };
    this.root.addEventListener('touchstart', this.handleTouchReveal, { passive: true, once: true });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.opened && this.view === 'playing') {
          this.syncCanvasSize();
        }
      });
      this.resizeObserver.observe(this.viewportEl);
    }

    this.unsubLang = onLangChange((nextLang) => {
      this.lang = nextLang;
      this.hall.setLanguage(nextLang);
      this.renderLocalizedChrome();
      this.renderLobbyModeView();
      this.renderStageHeader();
      if (this.latestHud) {
        this.applyHudSnapshot(this.latestHud);
      }
      if (this.lastMatchResult && !this.resultOverlayEl.classList.contains('is-hidden')) {
        this.showMatchResult(this.lastMatchResult);
      }
    });

    // Initial render
    this.renderLocalizedChrome();
    this.renderLobbyModeView();

    // Register diagnostic global handle
    window.__VMOTO_ARCADE__ = {
      open: (initialGame?: ArcadeGameId) => this.open(initialGame),
      close: () => this.close(),
      isOpen: () => this.isOpen(),
      joinRoom: (gameId: ArcadeGameId, roomNumber: 1 | 2 | 3) => this.joinRoom(gameId, roomNumber),
      leaveToLobby: () => this.leaveToLobby(),
      getState: () => this.getDebugState(),
    };
  }

  public open(initialGame?: ArcadeGameId, entry: 'lobby' | 'hall' = 'lobby'): void {
    if (this.destroyed) return;
    const wasOpen = this.opened;
    const firstHallVisit = !this.returnToHall && entry === 'hall';
    if (entry === 'hall') this.returnToHall = true;
    this.opened = true;
    this.root.classList.remove('is-hidden');
    this.root.setAttribute('aria-hidden', 'false');

    const mqtt = this.ensureMqtt();
    mqtt.setLocalName(this.resolvePlayerName());
    mqtt.connect();
    this.mqttStatus = mqtt.getStatus();
    this.lobbyPresence = mqtt.getLobbyPresence();

    if (this.view !== 'playing') {
      if (initialGame) this.selectedMode = initialGame;
      this.showLobbyView(entry, firstHallVisit);
    } else {
      this.renderStageMqttBadge();
      requestAnimationFrame(() => this.syncCanvasSize());
    }

    if (!wasOpen) {
      this.callbacks.onOpenChange?.(true);
    }
  }

  public openHall(): void {
    this.open(undefined, 'hall');
  }

  public isHallOpen(): boolean {
    return this.opened && this.view === 'hall';
  }

  private showLobbyView(view: 'hall' | 'lobby', resetHall = false): void {
    this.view = view;
    this.shell.classList.remove('is-playing');
    this.stageEl.classList.add('is-hidden');
    this.shell.classList.toggle('is-hall', view === 'hall');
    this.lobbyEl.classList.toggle('is-hidden', view === 'hall');
    if (view === 'hall') {
      this.hall.show(resetHall);
    } else {
      this.hall.hide();
      this.renderMqttTelemetry();
      this.renderLobbyModeView();
      this.lobbyEl.focus({ preventScroll: true });
    }
  }

  public close(): void {
    if (this.destroyed) return;
    const wasOpen = this.opened;
    this.hall.hide();
    this.exitPointerLockSafe();
    this.teardownSession();

    this.arcadeMqtt?.leaveRoom();
    this.arcadeMqtt?.disconnect();
    this.mqttStatus = this.arcadeMqtt?.getStatus() ?? 'offline';

    this.opened = false;
    this.view = 'lobby';
    this.returnToHall = false;
    this.activeGame = null;
    this.activeRoom = null;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;

    this.shell.classList.remove('is-playing', 'is-hall');
    this.lobbyEl.classList.remove('is-hidden');
    this.stageEl.classList.add('is-hidden');
    this.resultOverlayEl.classList.add('is-hidden');
    this.leaderboardEl.classList.add('is-hidden');
    this.root.classList.add('is-hidden');
    this.root.setAttribute('aria-hidden', 'true');

    if (wasOpen) {
      this.callbacks.onOpenChange?.(false);
    }
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public joinRoom(gameId: ArcadeGameId, roomNumber: 1 | 2 | 3): void {
    if (this.destroyed) return;
    if (!this.opened) {
      this.open(gameId);
    }

    const rooms = gameId === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    const room = rooms.find((r) => r.roomNumber === roomNumber) ?? rooms[0];
    if (!room) return;

    this.exitPointerLockSafe();
    this.teardownSession();

    const playerName = this.resolvePlayerName();
    const mqtt = this.ensureMqtt();
    mqtt.setLocalName(playerName);
    mqtt.connect();
    const net = mqtt.joinRoom(room);
    this.mqttStatus = mqtt.getStatus();
    this.lobbyPresence = mqtt.getLobbyPresence();

    this.selectedMode = gameId;
    this.view = 'playing';
    this.activeGame = gameId;
    this.activeRoom = room;
    this.activeWeaponSlot = 1;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;
    this.lastCanvasW = 0;
    this.lastCanvasH = 0;

    this.hall.hide();
    this.shell.classList.remove('is-hall');
    this.shell.classList.add('is-playing');
    this.lobbyEl.classList.add('is-hidden');
    this.stageEl.classList.remove('is-hidden');
    this.stageEl.dataset.game = gameId;
    this.resultOverlayEl.classList.add('is-hidden');

    // Toggle game-differentiated HUD & touch layers
    const isSnow = gameId === 'snowball';
    this.snowHudGroupEl.classList.toggle('is-hidden', !isSnow);
    this.csHudGroupEl.classList.toggle('is-hidden', isSnow);
    this.leaderboardEl.classList.toggle('is-hidden', !isSnow);
    this.touchSnowActionsEl.classList.toggle('is-hidden', !isSnow);
    this.touchWeaponsEl.classList.toggle('is-hidden', isSnow);
    this.touchCsRightEl.classList.toggle('is-hidden', isSnow);
    this.syncWeaponButtons();

    this.renderStageHeader();
    this.renderTouchLabels();
    this.renderStageMqttBadge();

    const sessionCallbacks = {
      onHudUpdate: (snap: ArcadeHudSnapshot) => {
        this.applyHudSnapshot(snap);
      },
      onMatchEnd: (result: ArcadeMatchResult) => {
        this.handleMatchFinished(result);
      },
      net,
    };

    this.replaceStageCanvas();

    this.session = isSnow
      ? new SnowballArenaGame(this.canvas, room, playerName, sessionCallbacks)
      : new Cs16ArenaGame(this.canvas, room, playerName, sessionCallbacks);

    this.syncCanvasSize();
    this.session.start();
    this.applyHudSnapshot(this.session.getHudSnapshot());

    requestAnimationFrame(() => {
      if (!this.destroyed && this.view === 'playing') {
        this.syncCanvasSize();
      }
    });
  }

  public leaveToLobby(): void {
    if (this.destroyed || !this.opened) return;
    this.exitPointerLockSafe();
    this.teardownSession();

    this.arcadeMqtt?.leaveRoom();
    if (this.arcadeMqtt) {
      this.mqttStatus = this.arcadeMqtt.getStatus();
      this.lobbyPresence = this.arcadeMqtt.getLobbyPresence();
    }

    this.activeGame = null;
    this.activeRoom = null;
    this.latestHud = null;
    this.lastMatchResult = null;
    this.rewardGrantedForSession = false;
    this.resultOverlayEl.classList.add('is-hidden');
    this.leaderboardEl.classList.add('is-hidden');
    this.showLobbyView(this.returnToHall ? 'hall' : 'lobby');
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.close();
    this.destroyed = true;
    this.hall.dispose();

    this.unsubMqttStatus?.();
    this.unsubMqttStatus = null;
    this.unsubMqttPresence?.();
    this.unsubMqttPresence = null;
    this.arcadeMqtt?.disconnect();
    this.arcadeMqtt = null;

    window.removeEventListener('keydown', this.handleWindowKeyDown);
    window.removeEventListener('resize', this.handleWindowResize);
    this.root.removeEventListener('touchstart', this.handleTouchReveal);

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unsubLang?.();
    this.unsubLang = null;

    if (window.__VMOTO_ARCADE__) {
      delete window.__VMOTO_ARCADE__;
    }

    this.root.remove();
  }

  // ===========================================================================
  // MQTT Sync Management
  // ===========================================================================

  private resolvePlayerName(): string {
    const rawName = (this.callbacks.getPlayerName?.() || '').trim();
    return rawName || (this.lang === 'zh' ? '飞车侠' : 'RIDER');
  }

  private resolvePlayerId(): string {
    const rawId = (this.callbacks.getPlayerId?.() || '').trim();
    return rawId || this.fallbackLocalId;
  }

  private ensureMqtt(): ArcadeMqttSync {
    if (!this.arcadeMqtt) {
      const localId = this.resolvePlayerId();
      const localName = this.resolvePlayerName();
      const sync = new ArcadeMqttSync(localId, localName);
      this.arcadeMqtt = sync;
      this.mqttStatus = sync.getStatus();
      this.lobbyPresence = sync.getLobbyPresence();

      this.unsubMqttStatus = sync.onStatusChange((status) => {
        if (this.destroyed) return;
        this.mqttStatus = status;
        this.renderMqttTelemetry();
        if (this.view === 'playing') {
          this.renderStageMqttBadge();
        }
      });

      this.unsubMqttPresence = sync.onPresenceChange((presence) => {
        if (this.destroyed) return;
        this.lobbyPresence = presence;
        this.renderMqttTelemetry();
        if (this.view === 'lobby') {
          this.renderRoomRows();
          this.renderQuickMatchButton();
        } else if (this.view === 'playing') {
          this.renderStageMqttBadge();
          this.syncRoomSwitchPresenceDots();
        }
      });
    }
    return this.arcadeMqtt;
  }

  private getRoomHumanCount(roomId: string): number {
    return this.lobbyPresence[roomId]?.humanCount ?? 0;
  }

  private getGameHumanCount(gameId: ArcadeGameId): number {
    const rooms = gameId === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    let total = 0;
    for (const r of rooms) {
      total += this.getRoomHumanCount(r.id);
    }
    return total;
  }

  private getTotalArcadeHumans(): number {
    let total = 0;
    for (const key of Object.keys(this.lobbyPresence)) {
      total += this.lobbyPresence[key]?.humanCount ?? 0;
    }
    return total;
  }

  private getLivePingMs(): number | null {
    if (this.activeRoom) {
      const activePing = this.lobbyPresence[this.activeRoom.id]?.pingMs;
      if (typeof activePing === 'number' && Number.isFinite(activePing) && activePing >= 0) {
        return Math.max(1, Math.round(activePing));
      }
    }
    for (const key of Object.keys(this.lobbyPresence)) {
      const ping = this.lobbyPresence[key]?.pingMs;
      if (typeof ping === 'number' && Number.isFinite(ping) && ping >= 0) {
        return Math.max(1, Math.round(ping));
      }
    }
    return null;
  }

  private getDebugState(): ArcadeCityDebugState {
    const roomHumans: Record<string, number> = {};
    for (const r of [...SNOWBALL_ROOMS, ...CS16_ROOMS]) {
      roomHumans[r.id] = this.getRoomHumanCount(r.id);
    }
    const activeHumans =
      this.view === 'playing' && this.activeRoom
        ? Math.max(this.latestHud?.onlineHumans ?? 0, this.getRoomHumanCount(this.activeRoom.id))
        : this.getTotalArcadeHumans();

    return {
      open: this.opened,
      view: this.view,
      activeGame: this.activeGame,
      activeRoomId: this.activeRoom?.id ?? null,
      activeRoomCode: this.activeRoom?.code ?? null,
      roomCounts: {
        snowball: SNOWBALL_ROOMS.length,
        cs16: CS16_ROOMS.length,
      },
      mqttStatus: this.mqttStatus,
      onlineHumans: activeHumans,
      roomHumans,
      hud: this.latestHud
        ? {
            ...this.latestHud,
            killFeed: [...this.latestHud.killFeed],
            leaderboard: this.latestHud.leaderboard ? [...this.latestHud.leaderboard] : undefined,
          }
        : null,
    };
  }

  // ===========================================================================
  // Lobby Rendering
  // ===========================================================================

  private selectMode(mode: ArcadeGameId): void {
    if (this.selectedMode === mode) return;
    this.selectedMode = mode;
    this.renderLobbyModeView();
  }

  private pickBestRoomForMode(mode: ArcadeGameId): ArcadeRoomSpec {
    const rooms = mode === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    let best = rooms[0];
    let bestHumans = this.getRoomHumanCount(best.id);
    for (let i = 1; i < rooms.length; i++) {
      const candidate = rooms[i];
      const count = this.getRoomHumanCount(candidate.id);
      if (count > bestHumans && count < candidate.maxPlayers) {
        best = candidate;
        bestHumans = count;
      }
    }
    return best;
  }

  private quickJoinSelectedMode(): void {
    const target = this.pickBestRoomForMode(this.selectedMode);
    this.joinRoom(target.gameId, target.roomNumber);
  }

  private createResultStatBox(): {
    boxEl: HTMLDivElement;
    labelEl: HTMLSpanElement;
    valEl: HTMLSpanElement;
  } {
    const boxEl = document.createElement('div');
    boxEl.className = 'vm-ac-result-stat';
    const labelEl = document.createElement('span');
    labelEl.className = 'vm-ac-result-stat-label';
    const valEl = document.createElement('span');
    valEl.className = 'vm-ac-result-stat-val';
    boxEl.append(labelEl, valEl);
    return { boxEl, labelEl, valEl };
  }

  private renderLocalizedChrome(): void {
    const zh = this.lang === 'zh';

    this.brandTitleEl.textContent = zh
      ? '维多利亚娱乐城 // VICTORIA ARCADE'
      : 'VICTORIA ARCADE // CONSOLE';
    this.modeSnowLabelEl.textContent = t('arcadeSnowballTitle');
    this.modeCsLabelEl.textContent = t('arcadeCs16Title');

    this.openHallBtn.innerHTML = `${getPixelIconSvg('arcade', 'vm-ac-svg')}<span>${zh ? '3D 大厅' : '3D Hall'}</span>`;
    this.closeLobbyBtn.innerHTML = `${ICONS.close}<span>${zh ? '关闭' : 'CLOSE'}</span>`;

    this.snowMassLabelEl.textContent = zh ? '质量' : 'MASS';
    this.snowRankLabelEl.textContent = zh ? '排名' : 'RANK';

    this.backLobbyBtn.innerHTML = `${ICONS.arrowLeft}<span>${zh ? '大厅' : 'LOBBY'}</span>`;
    this.exitArcadeBtn.innerHTML = `${ICONS.close}<span>${zh ? '退出' : 'EXIT'}</span>`;

    this.leaderboardHeadEl.innerHTML = `${ICONS.crown}<span>${zh ? '实时排行 // TOP 5' : 'LEADERBOARD // TOP 5'}</span>`;

    this.playAgainBtn.innerHTML = `${ICONS.refresh}<span>${zh ? '再来一局' : 'PLAY AGAIN'}</span>`;
    this.switchRoomBtn.innerHTML = `${ICONS.swapRoom}<span>${zh ? '切换房间' : 'NEXT ROOM'}</span>`;
    this.resultLobbyBtn.innerHTML = `${ICONS.arrowLeft}<span>${zh ? '返回大厅' : 'LOBBY'}</span>`;

    this.renderMqttTelemetry();
    this.renderTouchLabels();
  }

  private renderMqttTelemetry(): void {
    const status = this.mqttStatus;
    this.mqttChipEl.dataset.status = status;
    const pingMs = status === 'online' ? this.getLivePingMs() : null;

    const statusLabel =
      status === 'online'
        ? pingMs !== null
          ? `${t('arcadeMqttOnline')} · ${pingMs}ms`
          : t('arcadeMqttOnline')
        : status === 'connecting'
          ? t('arcadeMqttConnecting')
          : t('arcadeMqttOffline');
    this.mqttStatusTextEl.textContent = statusLabel;

    const totalHumans = this.getTotalArcadeHumans();
    this.mqttHumansTextEl.textContent = t('arcadeHumansOnline', { count: totalHumans });
    this.mqttHumansTextEl.classList.toggle('has-humans', totalHumans > 0);

    const snowHumans = this.getGameHumanCount('snowball');
    const csHumans = this.getGameHumanCount('cs16');

    this.modeSnowCountEl.textContent = String(snowHumans);
    this.modeSnowCountEl.classList.toggle('has-humans', snowHumans > 0);
    this.modeCsCountEl.textContent = String(csHumans);
    this.modeCsCountEl.classList.toggle('has-humans', csHumans > 0);
  }

  private renderLobbyModeView(): void {
    const zh = this.lang === 'zh';
    const isSnow = this.selectedMode === 'snowball';

    this.lobbyEl.dataset.mode = this.selectedMode;
    this.modeSnowBtn.classList.toggle('is-active', isSnow);
    this.modeSnowBtn.setAttribute('aria-selected', String(isSnow));
    this.modeCsBtn.classList.toggle('is-active', !isSnow);
    this.modeCsBtn.setAttribute('aria-selected', String(!isSnow));

    if (isSnow) {
      this.showcaseTagEl.textContent = 'MODE 01 // 3D SNOWBALL';
      this.showcaseMetaEl.textContent = zh ? '3D滚雪 · 撞碎长大 · 推冰宫' : '3D ROLL · SMASH · GROW';
      this.showcaseTitleEl.textContent = zh ? '3D 雪球大作战' : 'SNOWBALL — ROLL. SMASH. GROW.';
      this.showcaseDescEl.textContent = zh
        ? '在极光雪夜童话村落中滚动 3D 雪球，撞碎比你轻的一切不断变大（雪人→栅栏→冰驯鹿→冷杉→木屋→钟楼），冲上山巅推倒 12,000kg 水晶冰宫！'
        : 'Roll a 3D snowball through a snowy fairy-tale village at night, smash what you outweigh, grow, and topple the 12,000 kg Ice Palace.';
      this.schematicEl.innerHTML = buildSnowballSchematicSvg(zh);
      this.keyguideEl.innerHTML = zh
        ? `
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">WASD / 方向键</kbd><span>控制滚动方向</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">SPACE / 左键</kbd><span>极光冲刺加速</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">拖拽 / 滚轮</kbd><span>旋转与缩放视角</span></div>
        `
        : `
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">WASD / ARROWS</kbd><span>Roll Snowball</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">SPACE / LMB</kbd><span>Flare Boost</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">DRAG / WHEEL</kbd><span>Orbit & Zoom</span></div>
        `;
      this.roomsHeadingEl.textContent = zh ? '雪球大作战房间 // 03' : 'SNOWBALL ROOMS // 03';
      this.snowWardrobeEl.classList.remove('is-hidden');
      this.snowCosmetics = loadSavedSnowCosmetics();
      this.renderLobbySnowWardrobe(zh);
    } else {
      this.snowWardrobeEl.classList.add('is-hidden');
      this.showcaseTagEl.textContent = 'MODE 02 // CLASSIC FPS';
      this.showcaseMetaEl.textContent = zh ? '第一人称射击 · CT vs T' : 'FIRST-PERSON · CT VS T';
      this.showcaseTitleEl.textContent = zh ? 'CS 1.6 竞技场' : 'CS 1.6 TACTICAL ARENA';
      this.showcaseDescEl.textContent = zh
        ? '复刻经典沙漠二、意大利巷战与雪地四方阵，AK47 / M4A1 / AWP / 沙鹰全解锁，自建联机服真人实弹刚枪。'
        : 'Classic de_dust2, cs_italy & fy_iceworld with AK-47, M4A1, AWP scope & Deagle in Live Server tactical firefights.';
      this.schematicEl.innerHTML = buildCs16SchematicSvg(zh);
      this.keyguideEl.innerHTML = zh
        ? `
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">WASD</kbd><span>战术移动</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">LMB</kbd><span>瞄准射击</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">R</kbd><span>快速换弹</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">1-4</kbd><span>切换武器</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">RMB</kbd><span>狙击开镜</span></div>
        `
        : `
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">WASD</kbd><span>Move</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">LMB</kbd><span>Fire</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">R</kbd><span>Reload</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">1-4</kbd><span>Weapons</span></div>
          <div class="vm-ac-keyitem"><kbd class="vm-ac-keycap">RMB</kbd><span>Scope</span></div>
        `;
      this.roomsHeadingEl.textContent = zh ? 'CS 1.6 竞技场房间 // 03' : 'CS 1.6 ROOMS // 03';
    }

    this.roomsSubEl.textContent = zh
      ? '点击整行即刻进房 · 自建联机服实时同步 + BOT 自动补位'
      : 'Click any row to deploy · Live Server sync + Bot auto-fill';

    this.renderQuickMatchButton();
    this.renderRoomRows();
  }

  private renderLobbySnowWardrobe(zh: boolean): void {
    const cur = this.snowCosmetics;
    const activeSkin = SNOW_SKINS.find((s) => s.id === cur.skin) ?? SNOW_SKINS[0];
    const activeHat = SNOW_HATS.find((h) => h.id === cur.hat) ?? SNOW_HATS[0];
    const activeFace = SNOW_FACES.find((f) => f.id === cur.face) ?? SNOW_FACES[0];

    const skinHtml = SNOW_SKINS.map(
      (s) =>
        `<button type="button" class="vm-ac-sw-dot ${s.id === cur.skin ? 'is-active' : ''}" data-sw-skin="${s.id}" title="${escapeHtml(zh ? s.nameZh : s.nameEn)}" style="background:${s.swatch}"></button>`
    ).join('');

    const hatHtml = SNOW_HATS.map(
      (h) =>
        `<button type="button" class="vm-ac-sw-pill ${h.id === cur.hat ? 'is-active' : ''}" data-sw-hat="${h.id}"><span class="vm-ac-sw-pip" style="background:${h.swatch}"></span>${escapeHtml(zh ? h.nameZh : h.nameEn)}</button>`
    ).join('');

    const faceHtml = SNOW_FACES.map(
      (f) =>
        `<button type="button" class="vm-ac-sw-pill ${f.id === cur.face ? 'is-active' : ''}" data-sw-face="${f.id}">${escapeHtml(zh ? f.nameZh : f.nameEn)}</button>`
    ).join('');

    this.snowWardrobeEl.innerHTML = `
      <div class="vm-ac-sw-head">
        <span>${zh ? '雪球装扮 // 皮肤 · 帽子 · 表情' : 'SNOWBALL STYLE // SKIN · HAT · FACE'}</span>
        <span class="vm-ac-sw-summary">${escapeHtml(zh ? `${activeSkin.nameZh} · ${activeHat.nameZh} · ${activeFace.nameZh}` : `${activeSkin.nameEn} · ${activeHat.nameEn}`)}</span>
      </div>
      <div class="vm-ac-sw-row">
        <span class="vm-ac-sw-lbl">${zh ? '皮肤' : 'SKIN'}</span>
        <div class="vm-ac-sw-dots">${skinHtml}</div>
      </div>
      <div class="vm-ac-sw-row">
        <span class="vm-ac-sw-lbl">${zh ? '帽子' : 'HAT'}</span>
        <div class="vm-ac-sw-pills">${hatHtml}</div>
      </div>
      <div class="vm-ac-sw-row">
        <span class="vm-ac-sw-lbl">${zh ? '表情' : 'FACE'}</span>
        <div class="vm-ac-sw-pills">${faceHtml}</div>
      </div>
    `;

    this.snowWardrobeEl.querySelectorAll<HTMLButtonElement>('[data-sw-skin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.swSkin as SnowCosmeticLoadout['skin'];
        this.snowCosmetics = { ...this.snowCosmetics, skin: id };
        saveSnowCosmetics(this.snowCosmetics);
        this.renderLobbySnowWardrobe(zh);
      });
    });
    this.snowWardrobeEl.querySelectorAll<HTMLButtonElement>('[data-sw-hat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.swHat as SnowCosmeticLoadout['hat'];
        this.snowCosmetics = { ...this.snowCosmetics, hat: id };
        saveSnowCosmetics(this.snowCosmetics);
        this.renderLobbySnowWardrobe(zh);
      });
    });
    this.snowWardrobeEl.querySelectorAll<HTMLButtonElement>('[data-sw-face]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.swFace as SnowCosmeticLoadout['face'];
        this.snowCosmetics = { ...this.snowCosmetics, face: id };
        saveSnowCosmetics(this.snowCosmetics);
        this.renderLobbySnowWardrobe(zh);
      });
    });
  }

  private renderQuickMatchButton(): void {
    const zh = this.lang === 'zh';
    const target = this.pickBestRoomForMode(this.selectedMode);
    const humans = this.getRoomHumanCount(target.id);
    const ctaText =
      humans > 0
        ? zh
          ? '快速进入有真人的房间'
          : 'JOIN ACTIVE HUMAN ROOM'
        : t('arcadeQuickMatch');
    const targetBadge =
      humans > 0
        ? `${target.code} · ${t('arcadeHumansOnline', { count: humans })}`
        : `${target.code} · ${t('arcadeBotFill')}`;

    this.quickMatchBtn.innerHTML = `
      <span class="vm-ac-quick-left">${ICONS.bolt}<span>${escapeHtml(ctaText)}</span></span>
      <span class="vm-ac-quick-target">${escapeHtml(targetBadge)}</span>
    `;
  }

  private renderRoomRows(): void {
    const zh = this.lang === 'zh';
    const rooms = this.selectedMode === 'snowball' ? SNOWBALL_ROOMS : CS16_ROOMS;
    this.roomListEl.innerHTML = '';

    for (const room of rooms) {
      const presence = this.lobbyPresence[room.id];
      const humans = presence?.humanCount ?? 0;
      const humanNames = presence?.humanNames ?? [];
      const row = document.createElement('article');
      row.className = 'vm-ac-room-row';
      if (humans > 0) {
        row.classList.add('has-humans');
      }
      row.style.setProperty('--room-accent', room.accentHex);
      row.dataset.arcadeCard = room.id;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;

      const roomNum = String(room.roomNumber).padStart(2, '0');
      const roomName = zh ? room.nameZh : room.nameEn;
      const roomMode = zh ? room.modeZh : room.modeEn;
      const roomDesc = zh ? room.descZh : room.descEn;
      const humanText =
        humans > 0
          ? zh
            ? `${humans} 真人在线`
            : `${humans} LIVE`
          : zh
            ? '0 真人'
            : '0 LIVE';
      const botText = zh ? `BOT 补位 (${room.maxPlayers}人房)` : `BOT FILL (${room.maxPlayers}P)`;
      const namesLine =
        humanNames.length > 0
          ? `<div class="vm-ac-room-peers">${zh ? '房内真人' : 'LIVE'}: ${escapeHtml(
              humanNames.slice(0, 4).join(', ')
            )}${humanNames.length > 4 ? ` +${humanNames.length - 4}` : ''}</div>`
          : '';

      row.innerHTML = `
        <div class="vm-ac-room-idx">
          <span class="vm-ac-room-idx-label">RM</span>
          <span class="vm-ac-room-idx-num">${roomNum}</span>
        </div>
        <div class="vm-ac-room-main">
          <div class="vm-ac-room-head">
            <span class="vm-ac-room-code">${escapeHtml(room.code)}</span>
            <span class="vm-ac-room-name">${escapeHtml(roomName)}</span>
            <span class="vm-ac-room-map">${escapeHtml(room.mapName)}</span>
            <span class="vm-ac-room-rule">${escapeHtml(roomMode)}</span>
          </div>
          <p class="vm-ac-room-desc">${escapeHtml(roomDesc)}</p>
          ${namesLine}
        </div>
        <div class="vm-ac-room-right">
          <div class="vm-ac-room-telemetry">
            <span class="vm-ac-human-pill ${humans > 0 ? 'is-live' : ''}">
              <span class="vm-ac-human-dot"></span>
              ${ICONS.users}
              <span>${escapeHtml(humanText)}</span>
            </span>
            <span class="vm-ac-bot-tag">${escapeHtml(botText)}</span>
          </div>
          <div class="vm-ac-room-cta">
            <span class="vm-ac-reward-pill">${ICONS.coin}<span>+${room.rewardCoins}</span></span>
            <button type="button" class="vm-ac-join-btn" data-arcade-room="${escapeHtml(room.id)}">
              <span>${zh ? '进入' : 'JOIN'}</span>${ICONS.arrowRight}
            </button>
          </div>
        </div>
      `;

      const triggerJoin = (ev: Event) => {
        ev.stopPropagation();
        this.joinRoom(room.gameId, room.roomNumber);
      };
      const joinBtn = row.querySelector<HTMLButtonElement>('[data-arcade-room]');
      joinBtn?.addEventListener('click', triggerJoin);
      row.addEventListener('click', triggerJoin);
      row.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.joinRoom(room.gameId, room.roomNumber);
        }
      });

      this.roomListEl.appendChild(row);
    }
  }

  // ===========================================================================
  // In-Game Stage Rendering & HUD Updates
  // ===========================================================================

  private renderStageHeader(): void {
    if (!this.activeGame || !this.activeRoom) return;
    const zh = this.lang === 'zh';
    const isSnow = this.activeGame === 'snowball';
    const iconSvg = isSnow ? ICONS.snowball : ICONS.crosshair;

    this.stageBadgeEl.dataset.game = this.activeGame;
    this.stageBadgeEl.innerHTML = `${iconSvg}<span class="vm-ac-stage-code">${escapeHtml(
      this.activeRoom.code
    )}</span><span class="vm-ac-stage-map">${escapeHtml(this.activeRoom.mapName)}</span>`;

    // Hot-switch room pills (1 / 2 / 3)
    const rooms = isSnow ? SNOWBALL_ROOMS : CS16_ROOMS;
    this.roomSwitchEl.innerHTML = '';
    for (const r of rooms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vm-ac-switch-pill';
      if (r.id === this.activeRoom.id) {
        btn.classList.add('is-active');
      }
      btn.dataset.arcadeSwitch = r.id;
      const humans = this.getRoomHumanCount(r.id);
      if (humans > 0) {
        btn.classList.add('has-humans');
      }
      btn.innerHTML = `<span class="vm-ac-switch-dot"></span><span>${
        zh ? `${r.roomNumber}房` : `R${r.roomNumber}`
      }</span>`;
      btn.title = zh ? `${r.nameZh} (${r.mapName})` : `${r.nameEn} (${r.mapName})`;
      btn.addEventListener('click', () => {
        if (this.activeRoom?.id !== r.id) {
          this.joinRoom(r.gameId, r.roomNumber);
        }
      });
      this.roomSwitchEl.appendChild(btn);
    }

    // Bottom tactile keycap bar tailored to game
    this.snowSplitHintChip = null;
    this.snowEjectHintChip = null;
    if (isSnow) {
      this.controlsKeysEl.innerHTML = zh
        ? `
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">WASD</kbd><span>滚动</span></span>
          <span class="vm-ac-hint-chip vm-ac-hint-chip--action" data-hint="split" data-ready="false"><span class="vm-ac-ready-dot"></span><kbd class="vm-ac-keycap">SPACE / 左键</kbd><span>极光冲刺</span></span>
          <span class="vm-ac-hint-chip vm-ac-hint-chip--action" data-hint="eject" data-ready="false"><span class="vm-ac-ready-dot"></span><kbd class="vm-ac-keycap">拖拽 / C</kbd><span>视角 / 回正</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">B</kbd><span>雪球外观</span></span>
        `
        : `
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">WASD</kbd><span>Roll</span></span>
          <span class="vm-ac-hint-chip vm-ac-hint-chip--action" data-hint="split" data-ready="false"><span class="vm-ac-ready-dot"></span><kbd class="vm-ac-keycap">SPACE / LMB</kbd><span>Flare Boost</span></span>
          <span class="vm-ac-hint-chip vm-ac-hint-chip--action" data-hint="eject" data-ready="false"><span class="vm-ac-ready-dot"></span><kbd class="vm-ac-keycap">DRAG / C</kbd><span>Orbit / Center</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">B</kbd><span>Style</span></span>
        `;
      this.snowSplitHintChip = this.controlsKeysEl.querySelector<HTMLSpanElement>('[data-hint="split"]');
      this.snowEjectHintChip = this.controlsKeysEl.querySelector<HTMLSpanElement>('[data-hint="eject"]');
    } else {
      this.controlsKeysEl.innerHTML = zh
        ? `
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">WASD</kbd><span>移动</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">鼠标</kbd><span>瞄准射击</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">R</kbd><span>换弹</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">1-4</kbd><span>切枪</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">右键</kbd><span>开镜</span></span>
        `
        : `
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">WASD</kbd><span>Move</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">MOUSE</kbd><span>Aim & Fire</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">R</kbd><span>Reload</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">1-4</kbd><span>Weapons</span></span>
          <span class="vm-ac-hint-chip"><kbd class="vm-ac-keycap">RMB</kbd><span>Scope</span></span>
        `;
    }

    this.playAgainBtn.className = isSnow
      ? 'vm-ac-btn vm-ac-btn--primary'
      : 'vm-ac-btn vm-ac-btn--amber';
  }

  private syncRoomSwitchPresenceDots(): void {
    const buttons = this.roomSwitchEl.querySelectorAll<HTMLButtonElement>('[data-arcade-switch]');
    for (const btn of buttons) {
      const roomId = btn.dataset.arcadeSwitch || '';
      btn.classList.toggle('has-humans', this.getRoomHumanCount(roomId) > 0);
    }
  }

  private renderStageMqttBadge(snap?: ArcadeHudSnapshot): void {
    const zh = this.lang === 'zh';
    const status = snap?.connectionStatus ?? this.mqttStatus;
    const roomHumansFromPresence = this.activeRoom ? this.getRoomHumanCount(this.activeRoom.id) : 0;
    const humans = Math.max(snap?.onlineHumans ?? 0, roomHumansFromPresence, status === 'online' ? 1 : 0);
    const pingMs = status === 'online' ? this.getLivePingMs() : null;

    this.stageMqttEl.dataset.status = status;
    const text =
      status === 'online'
        ? pingMs !== null
          ? zh
            ? `${humans} 真人 · ${pingMs}ms`
            : `${humans} LIVE · ${pingMs}ms`
          : zh
            ? `${humans} 真人`
            : `${humans} LIVE`
        : status === 'connecting'
          ? t('arcadeMqttConnecting')
          : t('arcadeMqttOffline');

    this.stageMqttEl.innerHTML = `<span class="vm-ac-mqtt-dot"></span><span>${escapeHtml(text)}</span>`;
  }

  private renderTouchLabels(): void {
    const zh = this.lang === 'zh';
    this.touchSplitBtn.innerHTML = `${ICONS.bolt}<span class="vm-ac-touch-lbl">${zh ? '冲刺' : 'FLARE'}</span>`;
    this.touchEjectBtn.innerHTML = `${ICONS.refresh}<span class="vm-ac-touch-lbl">${zh ? '回正' : 'VIEW'}</span>`;
    this.touchAimPadEl.textContent = zh ? '划屏瞄准' : 'DRAG AIM';
    this.touchFireBtn.innerHTML = `${ICONS.fire}<span class="vm-ac-touch-lbl">${zh ? '开火' : 'FIRE'}</span>`;
    this.touchScopeBtn.innerHTML = `${ICONS.scope}<span class="vm-ac-touch-lbl">${zh ? '开镜' : 'SCOPE'}</span>`;
    this.touchReloadBtn.innerHTML = `${ICONS.reload}<span class="vm-ac-touch-lbl">${zh ? '换弹' : 'R'}</span>`;
  }

  private applyHudSnapshot(snap: ArcadeHudSnapshot): void {
    this.latestHud = snap;
    const zh = this.lang === 'zh';

    this.stageTimerEl.textContent = formatTimer(snap.timeRemainingSec);
    this.stageTimerEl.classList.toggle('is-urgent', snap.timeRemainingSec <= 15 && !snap.matchOver);

    this.renderStageMqttBadge(snap);

    if (this.activeGame === 'snowball') {
      const mass = Math.max(0, Math.round(snap.mass ?? snap.playerScore));
      this.snowMassValEl.textContent = `${mass.toLocaleString('en-US')} kg`;

      const cells = snap.cellCount ?? 1;
      if (cells > 1) {
        this.snowCellsPillEl.textContent = `x${cells}`;
        this.snowCellsPillEl.classList.remove('is-hidden');
      } else {
        this.snowCellsPillEl.classList.add('is-hidden');
      }

      const rank = snap.rank ?? 1;
      const total = snap.totalCompetitors ?? 12;
      this.snowRankValEl.textContent = `#${rank}/${total}`;
      this.snowRankValEl.classList.toggle('is-leader', rank === 1);

      const splitReady = Boolean(snap.splitReady);
      const ejectReady = Boolean(snap.ejectReady);
      if (this.snowSplitHintChip) {
        this.snowSplitHintChip.dataset.ready = String(splitReady);
      }
      if (this.snowEjectHintChip) {
        this.snowEjectHintChip.dataset.ready = String(ejectReady);
      }
      this.touchSplitBtn.classList.toggle('is-ready', splitReady);
      this.touchSplitBtn.classList.toggle('is-dim', !splitReady);
      this.touchEjectBtn.classList.toggle('is-ready', ejectReady);
      this.touchEjectBtn.classList.toggle('is-dim', !ejectReady);

      this.renderLeaderboard(snap.leaderboard);
    } else if (this.activeGame === 'cs16') {
      this.scoreBlueEl.textContent = String(snap.playerScore);
      this.scoreRedEl.textContent = String(snap.enemyScore);
      this.scoreGoalEl.textContent = `/${snap.targetScore}`;

      const hpVal = Math.max(0, Math.round(snap.hp));
      const armorVal = typeof snap.armor === 'number' ? Math.max(0, Math.round(snap.armor)) : null;
      this.csVitalEl.textContent = armorVal !== null ? `HP ${hpVal} · AP ${armorVal}` : `HP ${hpVal}`;
      this.csVitalEl.classList.toggle('is-low', hpVal <= 30);

      this.csKdEl.textContent = `K/D ${snap.kills}/${snap.deaths}`;

      if (snap.weaponLabel) {
        this.csWeaponEl.textContent = snap.ammoLabel
          ? `${snap.weaponLabel} ${snap.ammoLabel}`
          : snap.weaponLabel;
        const upper = snap.weaponLabel.toUpperCase();
        const inferredSlot = upper.includes('AK')
          ? 1
          : upper.includes('M4')
            ? 2
            : upper.includes('AWP')
              ? 3
              : upper.includes('DEAGLE') || upper.includes('DGL')
                ? 4
                : this.activeWeaponSlot;
        if (inferredSlot !== this.activeWeaponSlot) {
          this.activeWeaponSlot = inferredSlot;
          this.syncWeaponButtons();
        }
      }
    }

    const statusHint = zh ? snap.statusHintZh : snap.statusHintEn;
    this.controlsStatusEl.textContent = statusHint || '';

    if (snap.matchOver && snap.result) {
      this.handleMatchFinished(snap.result);
    }
  }

  private renderLeaderboard(entries?: ArcadeLeaderboardEntry[]): void {
    if (!entries || entries.length === 0 || this.activeGame !== 'snowball') {
      this.leaderboardEl.classList.add('is-hidden');
      return;
    }

    this.leaderboardEl.classList.remove('is-hidden');
    const top = entries.slice(0, 5);
    let html = '';
    for (let i = 0; i < top.length; i++) {
      const e = top[i];
      const rankNum = i + 1;
      const swatch = e.color ? escapeHtml(e.color) : e.isLocal ? '#2ee6d6' : '#7b8fa8';
      const rowCls = [
        'vm-ac-lb-row',
        e.isLocal ? 'is-local' : '',
        e.isHuman && !e.isLocal ? 'is-human' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const tagHtml = e.isLocal
        ? '<span class="vm-ac-lb-tag vm-ac-lb-tag--you">YOU</span>'
        : e.isHuman
          ? '<span class="vm-ac-lb-tag vm-ac-lb-tag--live">LIVE</span>'
          : '';
      html += `
        <div class="${rowCls}">
          <span class="vm-ac-lb-rank">${rankNum}</span>
          <span class="vm-ac-lb-swatch" style="background:${swatch}"></span>
          <span class="vm-ac-lb-name">${escapeHtml(e.name)}</span>
          ${tagHtml}
          <span class="vm-ac-lb-score">${Math.round(e.score)}</span>
        </div>
      `;
    }
    this.leaderboardListEl.innerHTML = html;
  }

  // ===========================================================================
  // Match Result Handling
  // ===========================================================================

  private handleMatchFinished(result: ArcadeMatchResult): void {
    this.lastMatchResult = result;
    this.exitPointerLockSafe();
    this.showMatchResult(result);

    if (!this.rewardGrantedForSession) {
      this.rewardGrantedForSession = true;
      this.callbacks.onMatchReward?.(result);
    }
  }

  private showMatchResult(result: ArcadeMatchResult): void {
    const zh = this.lang === 'zh';
    const isSnow = result.gameId === 'snowball';
    this.resultCardEl.classList.toggle('is-defeat', !result.won);
    this.resultCardEl.dataset.game = result.gameId;

    this.resultIconEl.innerHTML = result.won ? ICONS.trophy : ICONS.shieldOff;
    this.resultBannerEl.textContent = result.won
      ? zh
        ? 'VICTORY // 胜利'
        : 'VICTORY'
      : zh
        ? 'DEFEAT // 战败'
        : 'DEFEAT';
    this.resultSummaryEl.textContent = zh ? result.summaryZh : result.summaryEn;

    if (isSnow) {
      this.resultStat1LabelEl.textContent = zh ? '最终质量' : 'FINAL MASS';
      this.resultStat1ValEl.textContent = String(Math.round(result.playerScore));
      this.resultStat2LabelEl.textContent = zh ? '吞噬 / 阵亡' : 'DEVOUR / KO';
      this.resultStat2ValEl.textContent = `${result.kills} / ${result.deaths}`;
      const rank = this.latestHud?.rank;
      const total = this.latestHud?.totalCompetitors;
      this.resultStat3LabelEl.textContent = rank ? (zh ? '最终排名' : 'RANK') : zh ? '房间' : 'ROOM';
      this.resultStat3ValEl.textContent = rank
        ? `#${rank}${total ? `/${total}` : ''}`
        : this.activeRoom?.code ?? result.roomId.toUpperCase();
    } else {
      this.resultStat1LabelEl.textContent = zh ? '最终比分' : 'SCORE';
      this.resultStat1ValEl.textContent = `${result.playerScore} - ${result.enemyScore}`;
      this.resultStat2LabelEl.textContent = 'K / D';
      this.resultStat2ValEl.textContent = `${result.kills} / ${result.deaths}`;
      this.resultStat3LabelEl.textContent = zh ? '房间号' : 'ROOM';
      this.resultStat3ValEl.textContent = this.activeRoom?.code ?? result.roomId.toUpperCase();
    }

    this.resultCoinsEl.innerHTML = `${ICONS.coin}<span>${
      zh ? `+${result.coinsEarned} 金币奖励` : `+${result.coinsEarned} COINS EARNED`
    }</span>`;

    this.resultOverlayEl.classList.remove('is-hidden');
  }

  private restartCurrentMatch(): void {
    if (!this.session) return;
    this.rewardGrantedForSession = false;
    this.lastMatchResult = null;
    this.resultOverlayEl.classList.add('is-hidden');
    this.session.restart();
    this.applyHudSnapshot(this.session.getHudSnapshot());
  }

  private joinNextRoom(): void {
    if (!this.activeGame || !this.activeRoom) return;
    const nextNum = ((this.activeRoom.roomNumber % 3) + 1) as 1 | 2 | 3;
    this.joinRoom(this.activeGame, nextNum);
  }

  // ===========================================================================
  // Canvas Sizing & Touch Controls
  // ===========================================================================

  private replaceStageCanvas(): void {
    const nextCanvas = document.createElement('canvas');
    nextCanvas.className = 'vm-arcade-canvas';
    nextCanvas.tabIndex = 0;
    if (this.canvas.parentElement === this.viewportEl) {
      this.viewportEl.replaceChild(nextCanvas, this.canvas);
    } else {
      this.viewportEl.prepend(nextCanvas);
    }
    this.canvas = nextCanvas;
  }

  private syncCanvasSize(): void {
    if (!this.session) return;
    const rect = this.viewportEl.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || this.viewportEl.clientWidth || 960));
    const h = Math.max(200, Math.floor(rect.height || this.viewportEl.clientHeight || 540));
    if (w === this.lastCanvasW && h === this.lastCanvasH) return;
    this.lastCanvasW = w;
    this.lastCanvasH = h;
    this.session.resize(w, h);
  }

  private syncWeaponButtons(): void {
    for (const btn of this.weaponButtons) {
      const slot = Number(btn.dataset.slot);
      btn.classList.toggle('is-active', slot === this.activeWeaponSlot);
    }
  }

  private bindTouchControls(): void {
    // Shared left virtual joystick -> setTouchMove
    this.touchJoyEl.addEventListener('pointerdown', (ev) => {
      if (this.joyState.pointerId !== null) return;
      ev.preventDefault();
      ev.stopPropagation();
      const rect = this.touchJoyEl.getBoundingClientRect();
      this.joyState.pointerId = ev.pointerId;
      this.joyState.centerX = rect.left + rect.width * 0.5;
      this.joyState.centerY = rect.top + rect.height * 0.5;
      this.joyState.radius = Math.max(24, rect.width * 0.38);
      try {
        this.touchJoyEl.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }
      this.updateTouchJoystick(ev.clientX, ev.clientY);
    });

    this.touchJoyEl.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.joyState.pointerId) return;
      ev.preventDefault();
      this.updateTouchJoystick(ev.clientX, ev.clientY);
    });

    const releaseJoy = (ev: PointerEvent) => {
      if (ev.pointerId !== this.joyState.pointerId) return;
      this.joyState.pointerId = null;
      this.touchKnobEl.style.transform = 'translate3d(0, 0, 0)';
      this.session?.setTouchMove?.(0, 0);
    };
    this.touchJoyEl.addEventListener('pointerup', releaseJoy);
    this.touchJoyEl.addEventListener('pointercancel', releaseJoy);

    // Snowball SPLIT button -> triggerPrimaryAction(true / false)
    this.touchSplitBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.primaryPointerId = ev.pointerId;
      this.touchSplitBtn.classList.add('is-pressed');
      try {
        this.touchSplitBtn.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures
      }
      this.session?.triggerPrimaryAction?.(true);
    });
    const releaseSplit = (ev: PointerEvent) => {
      if (this.primaryPointerId !== null && ev.pointerId !== this.primaryPointerId) return;
      this.primaryPointerId = null;
      this.touchSplitBtn.classList.remove('is-pressed');
      this.session?.triggerPrimaryAction?.(false);
    };
    this.touchSplitBtn.addEventListener('pointerup', releaseSplit);
    this.touchSplitBtn.addEventListener('pointercancel', releaseSplit);

    // Snowball EJECT button -> triggerSecondaryAction()
    this.touchEjectBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.touchEjectBtn.classList.add('is-pressed');
      this.session?.triggerSecondaryAction?.();
    });
    const releaseEject = () => {
      this.touchEjectBtn.classList.remove('is-pressed');
    };
    this.touchEjectBtn.addEventListener('pointerup', releaseEject);
    this.touchEjectBtn.addEventListener('pointercancel', releaseEject);

    // CS 1.6 Right aim drag pad -> setTouchAim
    this.touchAimPadEl.addEventListener('pointerdown', (ev) => {
      if (this.aimState.pointerId !== null) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.aimState.pointerId = ev.pointerId;
      this.aimState.lastX = ev.clientX;
      this.aimState.lastY = ev.clientY;
      try {
        this.touchAimPadEl.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures
      }
    });

    this.touchAimPadEl.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.aimState.pointerId) return;
      ev.preventDefault();
      const normX = Math.max(-1, Math.min(1, (ev.clientX - this.aimState.lastX) / 36));
      const normY = Math.max(-1, Math.min(1, (ev.clientY - this.aimState.lastY) / 36));
      this.session?.setTouchAim?.(normX, normY);
    });

    const releaseAim = (ev: PointerEvent) => {
      if (ev.pointerId !== this.aimState.pointerId) return;
      this.aimState.pointerId = null;
      this.session?.setTouchAim?.(0, 0);
    };
    this.touchAimPadEl.addEventListener('pointerup', releaseAim);
    this.touchAimPadEl.addEventListener('pointercancel', releaseAim);

    // CS 1.6 Fire button -> triggerPrimaryAction(true / false)
    this.touchFireBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.primaryPointerId = ev.pointerId;
      this.touchFireBtn.classList.add('is-pressed');
      try {
        this.touchFireBtn.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore capture failures
      }
      this.session?.triggerPrimaryAction?.(true);
    });
    const releaseFire = (ev: PointerEvent) => {
      if (this.primaryPointerId !== null && ev.pointerId !== this.primaryPointerId) return;
      this.primaryPointerId = null;
      this.touchFireBtn.classList.remove('is-pressed');
      this.session?.triggerPrimaryAction?.(false);
    };
    this.touchFireBtn.addEventListener('pointerup', releaseFire);
    this.touchFireBtn.addEventListener('pointercancel', releaseFire);

    // CS 1.6 Scope button -> triggerSecondaryAction()
    this.touchScopeBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.touchScopeBtn.classList.add('is-pressed');
      this.session?.triggerSecondaryAction?.();
    });
    const releaseScope = () => {
      this.touchScopeBtn.classList.remove('is-pressed');
    };
    this.touchScopeBtn.addEventListener('pointerup', releaseScope);
    this.touchScopeBtn.addEventListener('pointercancel', releaseScope);

    // CS 1.6 Reload button -> dispatch KeyR
    this.touchReloadBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.touchReloadBtn.classList.add('is-pressed');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'r', code: 'KeyR', bubbles: true }));
    });
    const releaseReload = () => {
      this.touchReloadBtn.classList.remove('is-pressed');
    };
    this.touchReloadBtn.addEventListener('pointerup', releaseReload);
    this.touchReloadBtn.addEventListener('pointercancel', releaseReload);
  }

  private updateTouchJoystick(clientX: number, clientY: number): void {
    const rawDx = clientX - this.joyState.centerX;
    const rawDy = clientY - this.joyState.centerY;
    const dist = Math.hypot(rawDx, rawDy);
    const maxR = this.joyState.radius;
    const scale = dist > maxR && dist > 0 ? maxR / dist : 1;
    const clampedX = rawDx * scale;
    const clampedY = rawDy * scale;

    this.touchKnobEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
    this.session?.setTouchMove?.(clampedX / maxR, clampedY / maxR);
  }

  private teardownSession(): void {
    this.joyState.pointerId = null;
    this.aimState.pointerId = null;
    this.primaryPointerId = null;
    this.touchKnobEl.style.transform = 'translate3d(0, 0, 0)';
    this.touchSplitBtn.classList.remove('is-pressed');
    this.touchEjectBtn.classList.remove('is-pressed');
    this.touchFireBtn.classList.remove('is-pressed');
    this.touchScopeBtn.classList.remove('is-pressed');
    this.touchReloadBtn.classList.remove('is-pressed');

    if (this.session) {
      try {
        this.session.destroy();
      } finally {
        this.session = null;
      }
    }
  }

  private exitPointerLockSafe(): void {
    try {
      if (typeof document !== 'undefined' && document.pointerLockElement && document.exitPointerLock) {
        document.exitPointerLock();
      }
    } catch {
      // Ignore exitPointerLock restrictions
    }
  }
}
