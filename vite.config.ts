import { defineConfig, loadEnv } from 'vite';
import Icons from 'unplugin-icons/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const apiTarget = env.VITE_API_TARGET || 'http://127.0.0.1:25580';

  return {
    base: './',
    plugins: [
      Icons({
        compiler: 'raw',
      }),
    ],
    resolve: {
      dedupe: ['three'],
    },
    optimizeDeps: {
      include: [
        'three',
        'three/examples/jsm/loaders/GLTFLoader.js',
        'three/examples/jsm/environments/RoomEnvironment.js',
        'three/examples/jsm/utils/BufferGeometryUtils.js',
        'three/examples/jsm/utils/SkeletonUtils.js',
      ],
    },
    server: {
      host: true,
      port: 5173,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/ws': {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
        },
      },
    },
    build: {
      target: 'es2020',
      minify: 'esbuild',
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, '/');
            if (normalized.includes('/node_modules/three/')) {
              return 'three-vendor';
            }
            if (
              normalized.includes('/src/gameplay/arcade/') ||
              normalized.includes('/src/net/ArcadeMqttSync.ts') ||
              normalized.includes('/src/ui/ArcadeCityModal.ts') ||
              normalized.includes('/src/ui/ArcadeHall.ts') ||
              normalized.includes('/src/ui/arcadeCity.css') ||
              normalized.includes('/src/ui/arcadeHall.css')
            ) {
              return 'arcade-games';
            }
            if (normalized.includes('/src/gameplay/relic/')) {
              return 'relic-combat';
            }
            if (
              (normalized.includes('/src/vfx/abilities/') &&
                !normalized.includes('/src/vfx/abilities/AbilitySpecs.ts')) ||
              normalized.includes('/src/vfx/core/AimIndicators.ts') ||
              normalized.includes('/src/audio/SkillAudioSynth.ts')
            ) {
              return 'abilities-vfx';
            }
            if (
              normalized.includes('/src/game/PlayerCharacterVisual.ts') ||
              normalized.includes('/src/game/HumanoidAnimLibrary.ts') ||
              normalized.includes('/src/game/HqHumanWalking.ts') ||
              normalized.includes('/src/ui/EmoteWheel.ts') ||
              normalized.includes('/src/ui/emoteWheel.css')
            ) {
              return 'onfoot-avatar';
            }
            if (normalized.includes('/src/ui/RadialWheelOverlay.ts')) {
              return 'radial-wheel';
            }
            if (
              normalized.includes('/src/ui/OnboardingGuide.ts') ||
              normalized.includes('/src/ui/onboardingGuide.css')
            ) {
              return 'onboarding-guide';
            }
            if (
              normalized.includes('/src/ui/WorldMapModal.ts') ||
              normalized.includes('/src/ui/PlayersModal.ts') ||
              normalized.includes('/src/ui/EconomyModal.ts') ||
              normalized.includes('/src/ui/AvatarStudioModal.ts') ||
              normalized.includes('/src/ui/AiBuilderModal.ts') ||
              normalized.includes('/src/ui/WebSshModal.ts') ||
              normalized.includes('/src/ui/hud/RoomLobbyModal.ts') ||
              normalized.includes('/src/ui/hud/ServerAccountModal.ts') ||
              normalized.includes('/src/game/CustomAvatarStudio.ts')
            ) {
              return 'world-modals';
            }
            if (normalized.includes('/src/vfx/')) {
              return 'vfx-engine';
            }
            if (normalized.includes('/src/audio/')) {
              return 'audio-engine';
            }
            // Keep shared core modules in game-core so Rollup never hoists them into
            // lazy dynamic chunks (arcade-games / world-modals).
            if (
              normalized.includes('/src/i18n.ts') ||
              normalized.includes('/src/ui/PixelIcons.ts') ||
              normalized.includes('/src/ui/BootLoader.ts') ||
              normalized.includes('~icons/') ||
              normalized.includes('/src/net/') ||
              normalized.includes('/src/game/')
            ) {
              return 'game-core';
            }
          },
        },
      },
    },
  };
});
