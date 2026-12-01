import * as THREE from 'three';
import {
  WINTER_PALETTE,
  type PropType,
  type SnowMapMode,
} from './snowballConfig';
import {
  DEFAULT_COSMETICS,
  getSkinSpec,
  type SnowCosmeticLoadout,
  type SnowFaceId,
  type SnowHatId,
  type SnowSkinId,
} from './snowballCosmetics';
import { type SnowWorldLayout, type WorldProp } from './snowballLayout';

// ============================================================================
// Procedural Textures (Snow Normal/Sparkle, Cottage Windows, Label Sprite)
// ============================================================================

function createSnowAlbedoTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#e7f1ff';
    ctx.fillRect(0, 0, size, size);
    // Subtle snow grain & frosty sparkle dots
    for (let i = 0; i < 1800; i++) {
      const x = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const y = (Math.sin(i * 78.233 + 1.7) * 43758.5453) % 1;
      const px = Math.abs(x) * size;
      const py = Math.abs(y) * size;
      const bright = i % 7 === 0;
      ctx.fillStyle = bright ? 'rgba(255,255,255,0.88)' : 'rgba(180,204,234,0.22)';
      const r = bright ? 1.5 : 2.6;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftGlowTexture(innerHex: string, outerRgba: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    g.addColorStop(0, innerHex);
    g.addColorStop(0.35, outerRgba);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createNameTagTexture(
  name: string,
  massText: string,
  accentHex: string,
  isHuman: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 72);
    ctx.fillStyle = 'rgba(10, 18, 36, 0.72)';
    ctx.strokeStyle = isHuman ? '#49f2b0' : accentHex;
    ctx.lineWidth = 3;
    const rx = 16;
    const w = 232;
    const h = 54;
    const x = 12;
    const y = 9;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rx);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '700 21px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#f4f8ff';
    ctx.fillText(name.slice(0, 12), 128, 33);

    ctx.font = '700 16px monospace';
    ctx.fillStyle = '#ffd27a';
    ctx.fillText(massText, 128, 54);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// Aurora Night Sky Dome + Glowing Full Moon + Distant Mountain Ring
// ============================================================================

export interface NightSkyHandle {
  group: THREE.Group;
  update: (timeSec: number, auroraBoost: number) => void;
  dispose: () => void;
}

export function createNightSkyDome(): NightSkyHandle {
  const group = new THREE.Group();

  const uniforms = {
    uTime: { value: 0 },
    uAuroraBoost: { value: 0 },
  };

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uAuroraBoost;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 d = normalize(vDir);
        float elev = clamp(d.y, -0.2, 1.0);

        // Deep winter night gradient
        vec3 horizonCol = vec3(0.10, 0.17, 0.30);
        vec3 zenithCol = vec3(0.03, 0.06, 0.14);
        vec3 col = mix(horizonCol, zenithCol, smoothstep(0.0, 0.65, elev));

        // Flowing Aurora Borealis ribbons
        if (d.y > 0.04) {
          float angle = atan(d.z, d.x);
          float wave1 = sin(angle * 2.5 + uTime * 0.18 + noise(vec2(angle * 1.6, uTime * 0.07)) * 3.0);
          float wave2 = sin(angle * 4.2 - uTime * 0.13 + d.y * 5.0);
          float band = exp(-pow((d.y - 0.34 - wave1 * 0.11) * 6.2, 2.0));
          float curtain = 0.55 + 0.45 * sin(angle * 14.0 + wave2 * 2.5 + uTime * 0.35);
          float ribbon = band * curtain * smoothstep(0.04, 0.22, d.y);

          float band2 = exp(-pow((d.y - 0.48 + wave2 * 0.09) * 7.5, 2.0)) *
                        (0.5 + 0.5 * cos(angle * 9.0 - uTime * 0.28));

          vec3 auroraGreen = vec3(0.18, 0.94, 0.68);
          vec3 auroraViolet = vec3(0.52, 0.34, 0.96);
          float boost = 1.0 + uAuroraBoost * 1.15;
          col += auroraGreen * ribbon * 0.52 * boost;
          col += auroraViolet * band2 * 0.36 * boost;
        }

        // Twinkling stars
        if (d.y > 0.08) {
          vec2 uv = d.xz / (d.y + 0.25) * 42.0;
          vec2 cell = floor(uv);
          vec2 f = fract(uv) - 0.5;
          float rnd = hash(cell);
          if (rnd > 0.962) {
            float dist = length(f);
            float twinkle = 0.65 + 0.35 * sin(uTime * (2.0 + rnd * 4.0) + rnd * 60.0);
            float star = smoothstep(0.18, 0.02, dist) * twinkle * smoothstep(0.08, 0.25, d.y);
            col += vec3(0.86, 0.93, 1.0) * star * 1.1;
          }
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyGeo = new THREE.SphereGeometry(560, 32, 20);
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);

  // Full luminous moon (like og.jpg upper left)
  const moonGroup = new THREE.Group();
  const moonPos = new THREE.Vector3(-220, 200, -280);
  moonGroup.position.copy(moonPos);

  const moonGeo = new THREE.SphereGeometry(28, 24, 16);
  const moonMat = new THREE.MeshBasicMaterial({ color: 0xf4f9ff, fog: false });
  const moonMesh = new THREE.Mesh(moonGeo, moonMat);
  moonGroup.add(moonMesh);

  const haloTex = createSoftGlowTexture('rgba(210,235,255,0.62)', 'rgba(130,190,255,0.18)');
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(150, 150, 1);
  moonGroup.add(haloSprite);
  group.add(moonGroup);

  // Distant snowy mountain silhouette ring outside playable arena
  const mtnGeo = new THREE.BufferGeometry();
  const segs = 72;
  const positions: number[] = [];
  const colors: number[] = [];
  const baseR = 290;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const peakH = 42 + Math.sin(i * 2.3) * 18 + Math.cos(i * 4.7) * 14 + (i % 5 === 0 ? 22 : 0);
    const x0 = Math.sin(a0) * baseR;
    const z0 = -Math.cos(a0) * baseR;
    const x1 = Math.sin(a1) * baseR;
    const z1 = -Math.cos(a1) * baseR;
    const xm = Math.sin(am) * (baseR + 18);
    const zm = -Math.cos(am) * (baseR + 18);

    positions.push(x0, -8, z0, x1, -8, z1, xm, peakH, zm);
    colors.push(0.11, 0.19, 0.34, 0.11, 0.19, 0.34, 0.72, 0.84, 0.96);
  }
  mtnGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mtnGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mtnGeo.computeVertexNormals();
  const mtnMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  const mtnMesh = new THREE.Mesh(mtnGeo, mtnMat);
  group.add(mtnMesh);

  return {
    group,
    update(timeSec: number, auroraBoost: number) {
      uniforms.uTime.value = timeSec;
      uniforms.uAuroraBoost.value = auroraBoost;
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
      haloTex.dispose();
      haloMat.dispose();
      mtnGeo.dispose();
      mtnMat.dispose();
    },
  };
}

// ============================================================================
// Snow & Frozen Lake Terrain Mesh
// ============================================================================

export function createTerrainMesh(layout: SnowWorldLayout): {
  mesh: THREE.Mesh;
  dispose: () => void;
} {
  const extent = layout.worldRadius + 70;
  const segs = 128;
  const geo = new THREE.PlaneGeometry(extent * 2, extent * 2, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const snowCol = new THREE.Color(0xdceaff);
  const hillCol = new THREE.Color(0xf0f7ff);
  const roadCol = new THREE.Color(0x8ba2c2);
  const thickIceCol = new THREE.Color(0x69b8e6);
  const thinIceCol = new THREE.Color(0x2c6896);
  const ridgeCol = new THREE.Color(0x88a2c8);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = layout.heightAt(x, z);
    pos.setY(i, y);

    const dist = Math.hypot(x, z);
    const surf = layout.surfaceAt(x, z);
    const road = layout.roadFactorAt(x, z);

    if (layout.mode === 'lake') {
      if (surf === 'thinIce') {
        c.copy(thinIceCol);
      } else if (surf === 'thickIce') {
        c.copy(thickIceCol);
      } else if (surf === 'road') {
        c.copy(roadCol).lerp(snowCol, 0.35);
      } else {
        c.copy(snowCol).lerp(hillCol, Math.min(1, Math.max(0, y / 6)));
      }
    } else {
      c.copy(snowCol).lerp(hillCol, Math.min(1, Math.max(0, y / 12)));
      if (road > 0.05) {
        c.lerp(roadCol, road * 0.62);
      }
    }
    if (dist > layout.worldRadius) {
      c.lerp(ridgeCol, Math.min(1, (dist - layout.worldRadius) / 45) * 0.55);
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const snowTex = createSnowAlbedoTexture();
  snowTex.repeat.set(36, 36);

  const mat = new THREE.MeshStandardMaterial({
    map: snowTex,
    vertexColors: true,
    roughness: layout.mode === 'lake' ? 0.42 : 0.78,
    metalness: layout.mode === 'lake' ? 0.18 : 0.04,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;

  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      snowTex.dispose();
    },
  };
}

// ============================================================================
// 3D Snowball Character Visual (Coal Eyes + Carrot Nose + Smile + Fairy Lights)
// ============================================================================

export interface SnowballMeshHandle {
  root: THREE.Group;
  spinGroup: THREE.Group;
  hatAnchor: THREE.Group;
  flareRing: THREE.Mesh;
  crownGroup: THREE.Group;
  shieldRing: THREE.Mesh;
  bountyBeam: THREE.Mesh;
  nameSprite: THREE.Sprite | null;
  applyCosmetics: (loadout: SnowCosmeticLoadout, accentHex?: string) => void;
  updateHatAnimation: (timeSec: number, vx: number, vz: number) => void;
  updateTag: (name: string, massText: string, accentHex: string, isHuman: boolean) => void;
  dispose: () => void;
}

const skinTexCache = new Map<SnowSkinId, THREE.CanvasTexture>();

function getSkinTexture(skinId: SnowSkinId): THREE.CanvasTexture {
  const cached = skinTexCache.get(skinId);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (skinId === 'classic') {
      ctx.fillStyle = '#ecf4ff';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 1400; i++) {
        const px = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1) * size;
        const py = Math.abs((Math.sin(i * 78.233 + 1.7) * 43758.5453) % 1) * size;
        ctx.fillStyle = i % 6 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(175,204,238,0.25)';
        ctx.beginPath();
        ctx.arc(px, py, i % 6 === 0 ? 1.6 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (skinId === 'aurora') {
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#c8fff0');
      grad.addColorStop(0.35, '#49f2b0');
      grad.addColorStop(0.7, '#8a6bff');
      grad.addColorStop(1, '#7ce8ff');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      for (let w = 0; w < 6; w++) {
        ctx.strokeStyle = w % 2 === 0 ? 'rgba(255,255,255,0.42)' : 'rgba(126,247,212,0.52)';
        ctx.lineWidth = 10;
        ctx.beginPath();
        for (let x = 0; x <= size; x += 16) {
          const y = (w * 42 + Math.sin(x * 0.04 + w) * 18) % size;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else if (skinId === 'candy') {
      ctx.fillStyle = '#fff8f8';
      ctx.fillRect(0, 0, size, size);
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(-Math.PI / 5);
      for (let x = -size; x < size; x += 42) {
        ctx.fillStyle = '#e63946';
        ctx.fillRect(x, -size, 18, size * 2);
        ctx.fillStyle = '#ff94a1';
        ctx.fillRect(x + 21, -size, 5, size * 2);
      }
      ctx.restore();
    } else if (skinId === 'glacier') {
      const grad = ctx.createLinearGradient(0, 0, 0, size);
      grad.addColorStop(0, '#e3fbff');
      grad.addColorStop(0.5, '#7ad8ff');
      grad.addColorStop(1, '#3692db');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 26; i++) {
        const x0 = Math.abs((Math.sin(i * 19.3) * 43758.5) % 1) * size;
        const y0 = Math.abs((Math.cos(i * 31.7) * 29173.1) % 1) * size;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + 36, y0 + 22);
        ctx.lineTo(x0 + 12, y0 + 52);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(18,74,132,0.16)';
        ctx.fill();
        ctx.stroke();
      }
    } else if (skinId === 'knit') {
      ctx.fillStyle = '#c92a3e';
      ctx.fillRect(0, 0, size, size);
      // Cream Nordic stripe bands
      ctx.fillStyle = '#f8ecd8';
      ctx.fillRect(0, 44, size, 48);
      ctx.fillRect(0, 168, size, 48);
      // Festive pine green accent stitches
      ctx.fillStyle = '#1f5e43';
      ctx.fillRect(0, 38, size, 8);
      ctx.fillRect(0, 90, size, 8);
      ctx.fillRect(0, 162, size, 8);
      ctx.fillRect(0, 214, size, 8);
      // Diamond snowflake motifs
      for (let y of [68, 192]) {
        for (let x = 16; x < size; x += 32) {
          ctx.fillStyle = '#c92a3e';
          ctx.beginPath();
          ctx.moveTo(x, y - 12);
          ctx.lineTo(x + 10, y);
          ctx.lineTo(x, y + 12);
          ctx.lineTo(x - 10, y);
          ctx.closePath();
          ctx.fill();
        }
      }
    } else if (skinId === 'kintsugi') {
      ctx.fillStyle = '#dce9fa';
      ctx.fillRect(0, 0, size, size);
      // Porcelain shading
      for (let i = 0; i < 600; i++) {
        const px = Math.abs((Math.sin(i * 15.1) * 43758.5) % 1) * size;
        const py = Math.abs((Math.cos(i * 42.9) * 43758.5) % 1) * size;
        ctx.fillStyle = 'rgba(130,164,208,0.18)';
        ctx.fillRect(px, py, 5, 5);
      }
      // Shimmering gold veins
      ctx.strokeStyle = '#ffcf52';
      ctx.shadowColor = '#ffa800';
      ctx.shadowBlur = 4;
      for (let v = 0; v < 9; v++) {
        ctx.lineWidth = v % 3 === 0 ? 4.2 : 2.4;
        ctx.beginPath();
        let x = (v * 33) % size;
        let y = 0;
        ctx.moveTo(x, y);
        for (let step = 1; step <= 8; step++) {
          x += Math.sin(v * 2.1 + step * 1.4) * 28;
          y = (step / 8) * size;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    } else if (skinId === 'ember') {
      ctx.fillStyle = '#242942';
      ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = '#ff7b24';
      ctx.shadowColor = '#ff521b';
      ctx.shadowBlur = 8;
      for (let v = 0; v < 12; v++) {
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        let x = (v * 24) % size;
        let y = 0;
        ctx.moveTo(x, y);
        for (let step = 1; step <= 7; step++) {
          x += Math.cos(v * 3.1 + step * 1.7) * 24;
          y = (step / 7) * size;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      for (let i = 0; i < 90; i++) {
        const px = Math.abs((Math.sin(i * 22.7) * 43758.5) % 1) * size;
        const py = Math.abs((Math.cos(i * 61.3) * 43758.5) % 1) * size;
        ctx.fillStyle = i % 2 === 0 ? '#ffd166' : '#ff6b2b';
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (skinId === 'gold') {
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, '#fff7c2');
      grad.addColorStop(0.5, '#ffd24c');
      grad.addColorStop(1, '#d98f18');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      for (let i = 0; i < 80; i++) {
        const px = Math.abs((Math.sin(i * 11.7) * 43758.5) % 1) * size;
        const py = Math.abs((Math.cos(i * 29.1) * 43758.5) % 1) * size;
        ctx.beginPath();
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1.5);
  tex.colorSpace = THREE.SRGBColorSpace;
  skinTexCache.set(skinId, tex);
  return tex;
}

function disposeGroupResources(group: THREE.Group): void {
  const seenGeo = new Set<THREE.BufferGeometry>();
  const seenMat = new Set<THREE.Material>();
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
        seenGeo.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!seenMat.has(m)) {
            seenMat.add(m);
            m.dispose();
          }
        }
      }
    }
  });
}

function buildFaceGroup(faceId: SnowFaceId): THREE.Group {
  const g = new THREE.Group();
  const coalMat = new THREE.MeshStandardMaterial({ color: 0x1a1c24, roughness: 0.9 });
  const carrotMat = new THREE.MeshStandardMaterial({
    color: 0xf2761d,
    roughness: 0.56,
    emissive: 0x3a1400,
    emissiveIntensity: 0.25,
  });

  const addCarrot = (scale = 1, y = 0.04) => {
    const geo = new THREE.ConeGeometry(0.115 * scale, 0.54 * scale, 8);
    geo.rotateX(Math.PI / 2);
    const nose = new THREE.Mesh(geo, carrotMat);
    nose.position.set(0, y, 1.13);
    g.add(nose);
  };

  if (faceId === 'jolly') {
    const eyeGeo = new THREE.DodecahedronGeometry(0.115, 0);
    const eL = new THREE.Mesh(eyeGeo, coalMat);
    eL.position.set(-0.3, 0.25, 0.91);
    const eR = new THREE.Mesh(eyeGeo, coalMat);
    eR.position.set(0.3, 0.25, 0.91);
    g.add(eL, eR);
    addCarrot(1, 0.05);
    const smileGeo = new THREE.SphereGeometry(0.068, 7, 6);
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.22;
      const p = new THREE.Mesh(smileGeo, coalMat);
      p.position.set(Math.sin(a) * 0.95, -0.22 + i * i * 0.032, Math.cos(a) * 0.95);
      g.add(p);
    }
  } else if (faceId === 'cool') {
    // Sleek dark reflective sunglasses + confident smirk
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x0b1020,
      emissive: 0x1b4e78,
      emissiveIntensity: 0.5,
      metalness: 0.85,
      roughness: 0.12,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e222e, roughness: 0.35, metalness: 0.5 });
    const lensGeo = new THREE.BoxGeometry(0.34, 0.22, 0.09);
    const lL = new THREE.Mesh(lensGeo, lensMat);
    lL.position.set(-0.24, 0.24, 0.96);
    lL.rotation.y = -0.18;
    const lR = new THREE.Mesh(lensGeo, lensMat);
    lR.position.set(0.24, 0.24, 0.96);
    lR.rotation.y = 0.18;
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.08), frameMat);
    bridge.position.set(0, 0.27, 0.99);
    g.add(lL, lR, bridge);
    addCarrot(0.92, 0.02);
    const smileGeo = new THREE.SphereGeometry(0.062, 7, 6);
    for (let i = -1; i <= 2; i++) {
      const a = i * 0.2;
      const p = new THREE.Mesh(smileGeo, coalMat);
      p.position.set(Math.sin(a) * 0.95, -0.22 + (i > 0 ? i * 0.05 : 0), Math.cos(a) * 0.95);
      g.add(p);
    }
  } else if (faceId === 'grump') {
    const eyeGeo = new THREE.DodecahedronGeometry(0.115, 0);
    const eL = new THREE.Mesh(eyeGeo, coalMat);
    eL.position.set(-0.28, 0.2, 0.92);
    const eR = new THREE.Mesh(eyeGeo, coalMat);
    eR.position.set(0.28, 0.2, 0.92);
    const browGeo = new THREE.BoxGeometry(0.3, 0.09, 0.1);
    const bL = new THREE.Mesh(browGeo, coalMat);
    bL.position.set(-0.28, 0.36, 0.9);
    bL.rotation.z = -0.38;
    const bR = new THREE.Mesh(browGeo, coalMat);
    bR.position.set(0.28, 0.36, 0.9);
    bR.rotation.z = 0.38;
    g.add(eL, eR, bL, bR);
    addCarrot(1.12, 0.02);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.08), coalMat);
    mouth.position.set(0, -0.22, 0.96);
    g.add(mouth);
  } else if (faceId === 'cyclops') {
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x385878, emissiveIntensity: 0.3, roughness: 0.25 });
    const irisMat = new THREE.MeshStandardMaterial({ color: 0x20d6c7, emissive: 0x168078, emissiveIntensity: 0.65, roughness: 0.2 });
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), whiteMat);
    sclera.scale.set(1, 1, 0.55);
    sclera.position.set(0, 0.2, 0.91);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), irisMat);
    iris.scale.set(1, 1, 0.5);
    iris.position.set(0, 0.2, 1.0);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 6), coalMat);
    pupil.position.set(0, 0.2, 1.05);
    g.add(sclera, iris, pupil);
    const smileGeo = new THREE.SphereGeometry(0.072, 7, 6);
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.24;
      const p = new THREE.Mesh(smileGeo, coalMat);
      p.position.set(Math.sin(a) * 0.94, -0.24 + i * i * 0.036, Math.cos(a) * 0.94);
      g.add(p);
    }
  } else if (faceId === 'button') {
    const redBtnMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.45 });
    const blueBtnMat = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.45 });
    const blushMat = new THREE.MeshBasicMaterial({ color: 0xff8fab });
    const btnGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.07, 12);
    btnGeo.rotateX(Math.PI / 2);
    const bL = new THREE.Mesh(btnGeo, redBtnMat);
    bL.position.set(-0.3, 0.24, 0.92);
    bL.rotation.y = -0.22;
    const bR = new THREE.Mesh(btnGeo, blueBtnMat);
    bR.position.set(0.3, 0.24, 0.92);
    bR.rotation.y = 0.22;
    const blushGeo = new THREE.SphereGeometry(0.085, 7, 6);
    const cL = new THREE.Mesh(blushGeo, blushMat);
    cL.scale.set(1.2, 0.7, 0.45);
    cL.position.set(-0.46, 0.02, 0.87);
    const cR = new THREE.Mesh(blushGeo, blushMat);
    cR.scale.set(1.2, 0.7, 0.45);
    cR.position.set(0.46, 0.02, 0.87);
    g.add(bL, bR, cL, cR);
    addCarrot(0.7, 0.05);
    const smileGeo = new THREE.SphereGeometry(0.055, 6, 5);
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.17;
      const p = new THREE.Mesh(smileGeo, coalMat);
      p.position.set(Math.sin(a) * 0.96, -0.18 + i * i * 0.028, Math.cos(a) * 0.96);
      g.add(p);
    }
  } else if (faceId === 'fang') {
    const glowEyeMat = new THREE.MeshBasicMaterial({ color: 0x6beeff });
    const fangMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x8fe8ff, emissiveIntensity: 0.35 });
    const eyeGeo = new THREE.ConeGeometry(0.12, 0.22, 4);
    eyeGeo.rotateX(Math.PI / 2);
    const eL = new THREE.Mesh(eyeGeo, glowEyeMat);
    eL.position.set(-0.3, 0.24, 0.94);
    eL.rotation.z = 0.35;
    const eR = new THREE.Mesh(eyeGeo, glowEyeMat);
    eR.position.set(0.3, 0.24, 0.94);
    eR.rotation.z = -0.35;
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.12, 0.08), coalMat);
    mouth.position.set(0, -0.18, 0.95);
    const fangGeo = new THREE.ConeGeometry(0.055, 0.16, 5);
    fangGeo.rotateX(Math.PI);
    const fL = new THREE.Mesh(fangGeo, fangMat);
    fL.position.set(-0.18, -0.24, 0.98);
    const fR = new THREE.Mesh(fangGeo, fangMat);
    fR.position.set(0.18, -0.24, 0.98);
    g.add(eL, eR, mouth, fL, fR);
  }

  return g;
}

function buildHatGroup(hatId: SnowHatId): { group: THREE.Group; spinOrbiter: THREE.Group | null } {
  const g = new THREE.Group();
  let spinOrbiter: THREE.Group | null = null;
  if (hatId === 'none') return { group: g, spinOrbiter: null };

  const whiteFurMat = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.85 });
  const redVelvetMat = new THREE.MeshStandardMaterial({ color: 0xd92638, roughness: 0.65, emissive: 0x2b050a, emissiveIntensity: 0.22 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffd24c, emissive: 0x6b4300, emissiveIntensity: 0.45, metalness: 0.78, roughness: 0.2 });

  if (hatId === 'santa') {
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.13, 8, 18), whiteFurMat);
    brim.rotation.x = Math.PI / 2;
    brim.position.y = 0.06;
    const baseCone = new THREE.Mesh(new THREE.ConeGeometry(0.54, 0.85, 12), redVelvetMat);
    baseCone.position.set(0, 0.48, 0);
    baseCone.rotation.z = -0.22;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.56, 10), redVelvetMat);
    tip.position.set(0.28, 0.82, 0);
    tip.rotation.z = -1.08;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 7), whiteFurMat);
    pom.position.set(0.54, 0.72, 0);
    g.add(brim, baseCone, tip, pom);
  } else if (hatId === 'top') {
    const blackMat = new THREE.MeshStandardMaterial({ color: 0x1c202c, roughness: 0.72 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.74, 0.08, 16), blackMat);
    brim.position.y = 0.04;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.44, 0.72, 14), blackMat);
    crown.position.y = 0.42;
    const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.45, 0.14, 14), redVelvetMat);
    ribbon.position.y = 0.16;
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.06), goldMat);
    buckle.position.set(0, 0.16, 0.46);
    g.add(brim, crown, ribbon, buckle);
  } else if (hatId === 'crown') {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.44, 0.24, 12), goldMat);
    ring.position.y = 0.14;
    g.add(ring);
    const spikeGeo = new THREE.ConeGeometry(0.12, 0.34, 5);
    const gemRed = new THREE.MeshBasicMaterial({ color: 0xff4d6d });
    const gemIce = new THREE.MeshBasicMaterial({ color: 0x6beeff });
    const gemGeo = new THREE.OctahedronGeometry(0.075, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const sp = new THREE.Mesh(spikeGeo, goldMat);
      sp.position.set(Math.sin(a) * 0.46, 0.38, Math.cos(a) * 0.46);
      const gem = new THREE.Mesh(gemGeo, i % 2 === 0 ? gemIce : gemRed);
      gem.position.set(Math.sin(a) * 0.52, 0.16, Math.cos(a) * 0.52);
      g.add(sp, gem);
    }
  } else if (hatId === 'witch') {
    const purpleMat = new THREE.MeshStandardMaterial({ color: 0x4b2a7b, emissive: 0x1a0b38, emissiveIntensity: 0.3, roughness: 0.7 });
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.9, 0.06, 16), purpleMat);
    brim.position.y = 0.03;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.98, 12), purpleMat);
    cone.position.y = 0.5;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.44, 8), purpleMat);
    tip.position.set(0.12, 0.95, 0);
    tip.rotation.z = -0.55;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.12, 12), goldMat);
    band.position.y = 0.12;
    g.add(brim, cone, tip, band);
  } else if (hatId === 'party') {
    const cyanMat = new THREE.MeshStandardMaterial({ color: 0x2ee6d6, emissive: 0x0d5c5a, emissiveIntensity: 0.35, roughness: 0.4 });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.98, 12), cyanMat);
    cone.position.y = 0.48;
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 6, 14), goldMat);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.34;
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 7), redVelvetMat);
    pom.position.y = 0.98;
    g.add(cone, stripe, pom);
  } else if (hatId === 'horns') {
    const hornMat = new THREE.MeshStandardMaterial({ color: 0xc81d25, emissive: 0x420509, emissiveIntensity: 0.45, roughness: 0.38 });
    const hornGeo = new THREE.ConeGeometry(0.17, 0.68, 8);
    const hL = new THREE.Mesh(hornGeo, hornMat);
    hL.position.set(-0.42, 0.24, 0.05);
    hL.rotation.z = 0.58;
    hL.rotation.x = 0.15;
    const hR = new THREE.Mesh(hornGeo, hornMat);
    hR.position.set(0.42, 0.24, 0.05);
    hR.rotation.z = -0.58;
    hR.rotation.x = 0.15;
    g.add(hL, hR);
  } else if (hatId === 'shroom') {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.84, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), redVelvetMat);
    cap.scale.set(1, 0.72, 1);
    cap.position.y = -0.02;
    const underside = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.42, 0.14, 14), whiteFurMat);
    underside.position.y = 0.02;
    g.add(cap, underside);
    const spotGeo = new THREE.SphereGeometry(0.13, 7, 6);
    const spots: Array<[number, number, number]> = [
      [0, 0.56, 0],
      [0.44, 0.36, 0.34],
      [-0.48, 0.34, 0.26],
      [0.32, 0.34, -0.46],
      [-0.36, 0.35, -0.42],
      [0, 0.26, 0.64],
    ];
    for (const [sx, sy, sz] of spots) {
      const sp = new THREE.Mesh(spotGeo, whiteFurMat);
      sp.scale.set(1, 0.55, 1);
      sp.position.set(sx, sy, sz);
      g.add(sp);
    }
  } else if (hatId === 'kabuto') {
    const navyMat = new THREE.MeshStandardMaterial({ color: 0x203258, metalness: 0.55, roughness: 0.35 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.66, 12, 9, 0, Math.PI * 2, 0, Math.PI * 0.58), navyMat);
    dome.position.y = -0.04;
    const guardL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.56), navyMat);
    guardL.position.set(-0.62, 0.04, -0.06);
    guardL.rotation.z = 0.35;
    const guardR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.56), navyMat);
    guardR.position.set(0.62, 0.04, -0.06);
    guardR.rotation.z = -0.35;
    // Golden crescent maedate crest
    const hornGeo = new THREE.ConeGeometry(0.08, 0.62, 6);
    const cL = new THREE.Mesh(hornGeo, goldMat);
    cL.position.set(-0.24, 0.52, 0.48);
    cL.rotation.z = 0.58;
    const cR = new THREE.Mesh(hornGeo, goldMat);
    cR.position.set(0.24, 0.52, 0.48);
    cR.rotation.z = -0.58;
    const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), goldMat);
    emblem.position.set(0, 0.34, 0.56);
    g.add(dome, guardL, guardR, cL, cR, emblem);
  } else if (hatId === 'wisps') {
    spinOrbiter = new THREE.Group();
    const wispColors = [0x56f0ff, 0x49f2b0, 0xc38cff];
    const wGeo = new THREE.OctahedronGeometry(0.17, 0);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const wMat = new THREE.MeshBasicMaterial({ color: wispColors[i] });
      const orb = new THREE.Mesh(wGeo, wMat);
      orb.position.set(Math.sin(a) * 0.72, 0.38 + (i % 2) * 0.14, Math.cos(a) * 0.72);
      spinOrbiter.add(orb);
    }
    g.add(spinOrbiter);
  }

  return { group: g, spinOrbiter };
}

export function createSnowballVisual(
  accentHex: string,
  isLocal: boolean,
  initialName: string,
  isHuman: boolean,
  initialLoadout: SnowCosmeticLoadout = DEFAULT_COSMETICS
): SnowballMeshHandle {
  const root = new THREE.Group();
  const spinGroup = new THREE.Group();
  root.add(spinGroup);

  const hatAnchor = new THREE.Group();
  hatAnchor.position.set(0, 0.92, 0);
  root.add(hatAnchor);

  const disposables: Array<{ dispose: () => void }> = [];

  // Main snow sphere (radius = 1, scaled dynamically to ball.radius)
  const skinSpec = getSkinSpec(initialLoadout.skin);
  const sphereGeo = new THREE.IcosahedronGeometry(1, 3);
  const sphereMat = new THREE.MeshStandardMaterial({
    color: skinSpec.baseHex,
    map: getSkinTexture(initialLoadout.skin),
    roughness: skinSpec.roughness,
    metalness: skinSpec.metalness,
    emissive: new THREE.Color(skinSpec.emissiveHex),
    emissiveIntensity: skinSpec.emissiveIntensity,
  });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  sphere.castShadow = true;
  sphere.receiveShadow = true;
  spinGroup.add(sphere);
  disposables.push(sphereGeo, sphereMat);

  // Colored Fairy-Light Garland / Scarf Band around equator
  const bandGeo = new THREE.TorusGeometry(0.99, 0.045, 6, 20);
  bandGeo.rotateX(Math.PI / 2);
  const bandMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    emissive: new THREE.Color(accentHex),
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = -0.42;
  band.scale.set(0.91, 1, 0.91);
  spinGroup.add(band);
  disposables.push(bandGeo, bandMat);

  // Glowing holiday bulbs along the garland
  const bulbGeo = new THREE.SphereGeometry(0.075, 6, 5);
  const bulbColors = [0xffc56b, 0xd8343f, 0x8fe8ff, 0x49f2b0, 0xffd27a];
  disposables.push(bulbGeo);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bMat = new THREE.MeshBasicMaterial({ color: bulbColors[i % bulbColors.length] });
    disposables.push(bMat);
    const bulb = new THREE.Mesh(bulbGeo, bMat);
    bulb.position.set(Math.sin(a) * 0.91, -0.44, Math.cos(a) * 0.91);
    spinGroup.add(bulb);
  }

  // Dynamic Face & Hat containers (hot-swappable without recreating ball)
  let currentFaceGroup: THREE.Group | null = null;
  let currentHatGroup: THREE.Group | null = null;
  let hatOrbiter: THREE.Group | null = null;
  let activeSkin: SnowSkinId | null = null;
  let activeHat: SnowHatId | null = null;
  let activeFace: SnowFaceId | null = null;

  const applyCosmetics = (loadout: SnowCosmeticLoadout, nextAccent?: string) => {
    if (loadout.skin !== activeSkin) {
      activeSkin = loadout.skin;
      const spec = getSkinSpec(loadout.skin);
      sphereMat.color.setHex(spec.baseHex);
      sphereMat.map = getSkinTexture(loadout.skin);
      sphereMat.roughness = spec.roughness;
      sphereMat.metalness = spec.metalness;
      sphereMat.emissive.setHex(spec.emissiveHex);
      sphereMat.emissiveIntensity = spec.emissiveIntensity;
      sphereMat.needsUpdate = true;

      const resolvedAccent = nextAccent ?? spec.accentHex;
      bandMat.color.set(resolvedAccent);
      bandMat.emissive.set(resolvedAccent);
    } else if (nextAccent) {
      bandMat.color.set(nextAccent);
      bandMat.emissive.set(nextAccent);
    }

    if (loadout.face !== activeFace) {
      activeFace = loadout.face;
      if (currentFaceGroup) {
        spinGroup.remove(currentFaceGroup);
        disposeGroupResources(currentFaceGroup);
      }
      currentFaceGroup = buildFaceGroup(loadout.face);
      spinGroup.add(currentFaceGroup);
    }

    if (loadout.hat !== activeHat) {
      activeHat = loadout.hat;
      if (currentHatGroup) {
        hatAnchor.remove(currentHatGroup);
        disposeGroupResources(currentHatGroup);
      }
      const built = buildHatGroup(loadout.hat);
      currentHatGroup = built.group;
      hatOrbiter = built.spinOrbiter;
      hatAnchor.add(currentHatGroup);
    }
  };

  applyCosmetics(initialLoadout, accentHex);

  // Flare Boost Halo Ring (non-spinning, lives on root)
  const flareGeo = new THREE.RingGeometry(1.06, 1.42, 28);
  flareGeo.rotateX(-Math.PI / 2);
  const flareMat = new THREE.MeshBasicMaterial({
    color: 0xffc66b,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const flareRing = new THREE.Mesh(flareGeo, flareMat);
  flareRing.position.y = -0.78;
  root.add(flareRing);
  disposables.push(flareGeo, flareMat);

  // Safe Spawn Shield Ring (clean glowing frost ground ring)
  const shieldGeo = new THREE.RingGeometry(1.12, 1.32, 28);
  shieldGeo.rotateX(-Math.PI / 2);
  const shieldMat = new THREE.MeshBasicMaterial({
    color: 0x8fe8ff,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shieldRing = new THREE.Mesh(shieldGeo, shieldMat);
  shieldRing.position.y = -0.82;
  root.add(shieldRing);
  disposables.push(shieldGeo, shieldMat);

  // Leader Golden Crown (floats above hat when #1)
  const crownGroup = new THREE.Group();
  const crownGeo = new THREE.CylinderGeometry(0.42, 0.32, 0.3, 6, 1, true);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffd24c,
    emissive: 0xff9e1a,
    emissiveIntensity: 0.7,
    metalness: 0.75,
    roughness: 0.2,
    side: THREE.DoubleSide,
  });
  const crownMesh = new THREE.Mesh(crownGeo, crownMat);
  crownGroup.add(crownMesh);
  crownGroup.position.y = 1.98;
  crownGroup.visible = false;
  root.add(crownGroup);
  disposables.push(crownGeo, crownMat);

  // Aurora Bounty Light Beam
  const beamGeo = new THREE.CylinderGeometry(0.55, 1.35, 65, 12, 1, true);
  const beamMat = new THREE.MeshBasicMaterial({
    color: WINTER_PALETTE.auroraGreen,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const bountyBeam = new THREE.Mesh(beamGeo, beamMat);
  bountyBeam.position.y = 32;
  bountyBeam.visible = false;
  root.add(bountyBeam);
  disposables.push(beamGeo, beamMat);

  // Floating Name/Mass Sprite for rivals
  let nameSprite: THREE.Sprite | null = null;
  let tagTex: THREE.CanvasTexture | null = null;
  let tagMat: THREE.SpriteMaterial | null = null;
  let lastTagKey = '';

  if (!isLocal) {
    tagTex = createNameTagTexture(initialName, '12 kg', accentHex, isHuman);
    tagMat = new THREE.SpriteMaterial({
      map: tagTex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    nameSprite = new THREE.Sprite(tagMat);
    nameSprite.position.set(0, 2.05, 0);
    nameSprite.scale.set(2.2, 0.62, 1);
    root.add(nameSprite);
  }

  return {
    root,
    spinGroup,
    hatAnchor,
    flareRing,
    crownGroup,
    shieldRing,
    bountyBeam,
    nameSprite,
    applyCosmetics,
    updateHatAnimation(timeSec: number, vx: number, vz: number) {
      const speed = Math.hypot(vx, vz);
      if (speed > 0.35) {
        const heading = Math.atan2(vx, vz);
        hatAnchor.rotation.y = heading;
        hatAnchor.rotation.x = Math.min(0.24, speed * 0.012) + Math.sin(timeSec * 8) * 0.03;
      } else {
        hatAnchor.rotation.x *= 0.9;
      }
      if (hatOrbiter) {
        hatOrbiter.rotation.y = timeSec * 2.4;
      }
    },
    updateTag(name: string, massText: string, hex: string, human: boolean) {
      if (!nameSprite || !tagMat) return;
      const key = `${name}|${massText}|${human ? 1 : 0}`;
      if (key === lastTagKey) return;
      lastTagKey = key;
      const nextTex = createNameTagTexture(name, massText, hex, human);
      tagTex?.dispose();
      tagTex = nextTex;
      tagMat.map = nextTex;
      tagMat.needsUpdate = true;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      if (currentFaceGroup) disposeGroupResources(currentFaceGroup);
      if (currentHatGroup) disposeGroupResources(currentHatGroup);
      tagTex?.dispose();
      tagMat?.dispose();
    },
  };
}

// ============================================================================
// Procedural Fairy-Tale Winter Props (Cottages, Ice Palace, Firs, Lamps, etc.)
// ============================================================================

export class PropVisualRegistry {
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly lampGlowTex: THREE.CanvasTexture;

  private readonly matSnow: THREE.MeshStandardMaterial;
  private readonly matIce: THREE.MeshStandardMaterial;
  private readonly matIceGlow: THREE.MeshStandardMaterial;
  private readonly matWoodDark: THREE.MeshStandardMaterial;
  private readonly matWoodWarm: THREE.MeshStandardMaterial;
  private readonly matPine: THREE.MeshStandardMaterial;
  private readonly matWarmGlow: THREE.MeshBasicMaterial;
  private readonly matCrimson: THREE.MeshStandardMaterial;
  private readonly matGold: THREE.MeshStandardMaterial;
  private readonly matStone: THREE.MeshStandardMaterial;
  private readonly matCoal: THREE.MeshStandardMaterial;
  private readonly matCarrot: THREE.MeshStandardMaterial;
  private readonly matBlueCloth: THREE.MeshStandardMaterial;
  private readonly matGinger: THREE.MeshStandardMaterial;

  constructor() {
    this.lampGlowTex = createSoftGlowTexture('rgba(255,204,112,0.88)', 'rgba(255,154,60,0.22)');
    this.textures.push(this.lampGlowTex);

    const track = <T extends THREE.Material>(m: T): T => {
      this.materials.push(m);
      return m;
    };

    this.matSnow = track(
      new THREE.MeshStandardMaterial({ color: 0xf1f7ff, roughness: 0.78, metalness: 0.04 })
    );
    this.matIce = track(
      new THREE.MeshStandardMaterial({
        color: 0x9beaff,
        emissive: 0x2674b8,
        emissiveIntensity: 0.42,
        roughness: 0.18,
        metalness: 0.22,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.matIceGlow = track(
      new THREE.MeshStandardMaterial({
        color: 0xd8f8ff,
        emissive: 0x4cc4ff,
        emissiveIntensity: 1.05,
        roughness: 0.12,
        metalness: 0.3,
      })
    );
    this.matWoodDark = track(
      new THREE.MeshStandardMaterial({ color: 0x4e3528, roughness: 0.88, metalness: 0.04 })
    );
    this.matWoodWarm = track(
      new THREE.MeshStandardMaterial({ color: 0x855638, roughness: 0.82, metalness: 0.04 })
    );
    this.matPine = track(
      new THREE.MeshStandardMaterial({ color: 0x1e4e3a, roughness: 0.85, flatShading: true })
    );
    this.matWarmGlow = track(new THREE.MeshBasicMaterial({ color: 0xffd175 }));
    this.matCrimson = track(
      new THREE.MeshStandardMaterial({ color: 0xd63646, roughness: 0.55, metalness: 0.08 })
    );
    this.matGold = track(
      new THREE.MeshStandardMaterial({
        color: 0xffcc54,
        emissive: 0x5c3a00,
        emissiveIntensity: 0.35,
        roughness: 0.35,
        metalness: 0.65,
      })
    );
    this.matStone = track(
      new THREE.MeshStandardMaterial({ color: 0x586882, roughness: 0.88, flatShading: true })
    );
    this.matCoal = track(new THREE.MeshStandardMaterial({ color: 0x191b22, roughness: 0.9 }));
    this.matCarrot = track(new THREE.MeshStandardMaterial({ color: 0xf47a20, roughness: 0.6 }));
    this.matBlueCloth = track(
      new THREE.MeshStandardMaterial({ color: 0x2c5ba8, roughness: 0.6, metalness: 0.1 })
    );
    this.matGinger = track(
      new THREE.MeshStandardMaterial({ color: 0xb66c36, roughness: 0.75 })
    );
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  public buildPropMesh(prop: WorldProp, mode: SnowMapMode): THREE.Group {
    const g = new THREE.Group();
    const isLake = mode === 'lake';

    switch (prop.type) {
      case 'snowman':
        this.buildSnowman(g);
        break;
      case 'presents':
        this.buildPresents(g, prop.id);
        break;
      case 'gingerbread':
        if (isLake) this.buildPenguin(g);
        else this.buildGingerbread(g);
        break;
      case 'sprite':
        this.buildSnowSprite(g);
        break;
      case 'fence':
        this.buildFence(g, isLake);
        break;
      case 'lamp':
        this.buildStreetLamp(g);
        break;
      case 'reindeer':
        if (isLake) this.buildIceSwan(g);
        else this.buildIceReindeer(g);
        break;
      case 'fir':
        if (isLake) this.buildFishingShanty(g);
        else this.buildChristmasFir(g);
        break;
      case 'nutcracker':
        if (isLake) this.buildFrozenBoat(g);
        else this.buildNutcracker(g);
        break;
      case 'cottage':
        this.buildCottage(g);
        break;
      case 'bellTower':
        if (isLake) this.buildLighthouse(g);
        else this.buildBellTower(g);
        break;
      case 'icePalace':
        if (isLake) this.buildIceHeart(g);
        else this.buildIcePalace(g);
        break;
      case 'frostGiant':
        this.buildFrostGiant(g);
        break;
    }

    g.position.set(prop.x, prop.y, prop.z);
    g.rotation.y = prop.rot;
    g.scale.setScalar(prop.scale);
    return g;
  }

  private buildSnowman(g: THREE.Group): void {
    const b1 = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.42, 8, 7)), this.matSnow);
    b1.position.y = 0.36;
    const b2 = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.3, 8, 7)), this.matSnow);
    b2.position.y = 0.85;
    const b3 = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.21, 8, 7)), this.matSnow);
    b3.position.y = 1.24;
    const scarf = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.23, 0.25, 0.09, 8)), this.matCrimson);
    scarf.position.y = 1.06;
    const nose = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.05, 0.24, 6)), this.matCarrot);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 1.24, 0.26);
    const hat = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.14, 0.16, 0.22, 8)), this.matCoal);
    hat.position.y = 1.5;
    g.add(b1, b2, b3, scarf, nose, hat);
  }

  private buildPresents(g: THREE.Group, id: number): void {
    const boxColors = [this.matCrimson, this.matBlueCloth, this.matGold, this.matPine];
    const m1 = boxColors[id % boxColors.length];
    const m2 = boxColors[(id + 1) % boxColors.length];
    const b1 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.7, 0.56, 0.7)), m1);
    b1.position.y = 0.28;
    const r1 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.73, 0.58, 0.13)), this.matGold);
    r1.position.y = 0.28;
    const b2 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.46, 0.42, 0.46)), m2);
    b2.position.set(0.05, 0.77, -0.04);
    b2.rotation.y = 0.42;
    const r2 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.49, 0.44, 0.1)), this.matSnow);
    r2.position.copy(b2.position);
    r2.rotation.y = 0.42;
    g.add(b1, r1, b2, r2);
  }

  private buildGingerbread(g: THREE.Group): void {
    const body = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.55, 0.78, 0.22)), this.matGinger);
    body.position.y = 0.75;
    const head = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 10)), this.matGinger);
    head.rotation.x = Math.PI / 2;
    head.position.y = 1.32;
    const arms = new THREE.Mesh(this.geo(new THREE.BoxGeometry(1.05, 0.2, 0.2)), this.matGinger);
    arms.position.y = 0.92;
    const legL = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.2, 0.44, 0.2)), this.matGinger);
    legL.position.set(-0.16, 0.22, 0);
    const legR = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.2, 0.44, 0.2)), this.matGinger);
    legR.position.set(0.16, 0.22, 0);
    const btn = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.06, 6, 5)), this.matCrimson);
    btn.position.set(0, 0.82, 0.13);
    g.add(body, head, arms, legL, legR, btn);
  }

  private buildPenguin(g: THREE.Group): void {
    const body = new THREE.Mesh(this.geo(new THREE.CapsuleGeometry(0.28, 0.55, 6, 8)), this.matCoal);
    body.position.y = 0.55;
    const belly = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.24, 7, 6)), this.matSnow);
    belly.scale.set(0.85, 1.25, 0.65);
    belly.position.set(0, 0.52, 0.14);
    const beak = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.07, 0.2, 5)), this.matCarrot);
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 0.95, 0.28);
    g.add(body, belly, beak);
  }

  private buildSnowSprite(g: THREE.Group): void {
    const core = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(0.45, 0)), this.matIceGlow);
    core.position.y = 1.4;
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampGlowTex,
        color: 0x8fe8ff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.position.y = 1.4;
    halo.scale.set(2.4, 2.4, 1);
    g.add(core, halo);
  }

  private buildFence(g: THREE.Group, isLake: boolean): void {
    const mat = isLake ? this.matWoodWarm : this.matSnow;
    const rail1 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.5, 0.14, 0.12)), mat);
    rail1.position.y = 0.45;
    const rail2 = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.5, 0.14, 0.12)), mat);
    rail2.position.y = 1.0;
    g.add(rail1, rail2);
    const picketGeo = this.geo(new THREE.BoxGeometry(0.18, 1.35, 0.14));
    for (let i = -2; i <= 2; i++) {
      const p = new THREE.Mesh(picketGeo, mat);
      p.position.set(i * 0.52, 0.68, 0);
      g.add(p);
    }
  }

  private buildStreetLamp(g: THREE.Group): void {
    const pole = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.08, 0.14, 3.1, 6)), this.matCoal);
    pole.position.y = 1.55;
    const lantern = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(0.28, 0)), this.matWarmGlow);
    lantern.position.y = 3.2;
    const cap = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.32, 0.22, 6)), this.matCoal);
    cap.position.y = 3.5;
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampGlowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.position.y = 3.2;
    halo.scale.set(4.5, 4.5, 1);
    g.add(pole, lantern, cap, halo);
  }

  private buildIceReindeer(g: THREE.Group): void {
    const body = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.9, 0.85, 1.95)), this.matIce);
    body.position.y = 1.8;
    const neck = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.5, 1.3, 0.55)), this.matIce);
    neck.position.set(0, 2.65, 0.72);
    neck.rotation.x = 0.25;
    const head = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.52, 0.48, 0.92)), this.matIceGlow);
    head.position.set(0, 3.25, 1.05);
    const antlerGeo = this.geo(new THREE.ConeGeometry(0.12, 1.15, 5));
    const antL = new THREE.Mesh(antlerGeo, this.matIceGlow);
    antL.position.set(-0.34, 3.85, 0.88);
    antL.rotation.z = 0.35;
    const antR = new THREE.Mesh(antlerGeo, this.matIceGlow);
    antR.position.set(0.34, 3.85, 0.88);
    antR.rotation.z = -0.35;
    const legGeo = this.geo(new THREE.CylinderGeometry(0.13, 0.1, 1.45, 5));
    for (const [lx, lz] of [
      [-0.3, -0.68],
      [0.3, -0.68],
      [-0.3, 0.68],
      [0.3, 0.68],
    ]) {
      const leg = new THREE.Mesh(legGeo, this.matIce);
      leg.position.set(lx, 0.72, lz);
      g.add(leg);
    }
    g.add(body, neck, head, antL, antR);
  }

  private buildIceSwan(g: THREE.Group): void {
    const base = new THREE.Mesh(this.geo(new THREE.SphereGeometry(1.05, 8, 7)), this.matIce);
    base.scale.set(0.9, 0.75, 1.35);
    base.position.y = 0.95;
    const wingL = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.75, 2.2, 5)), this.matIceGlow);
    wingL.position.set(-0.75, 1.75, -0.2);
    wingL.rotation.set(-0.35, 0, 0.45);
    const wingR = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.75, 2.2, 5)), this.matIceGlow);
    wingR.position.set(0.75, 1.75, -0.2);
    wingR.rotation.set(-0.35, 0, -0.45);
    const neck = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.18, 0.26, 2.2, 6)), this.matIceGlow);
    neck.position.set(0, 2.3, 0.82);
    neck.rotation.x = 0.2;
    const head = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.28, 7, 6)), this.matIceGlow);
    head.position.set(0, 3.35, 1.12);
    g.add(base, wingL, wingR, neck, head);
  }

  private buildChristmasFir(g: THREE.Group): void {
    const trunk = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.32, 0.46, 2.0, 6)), this.matWoodDark);
    trunk.position.y = 1.0;
    const tiers = [
      { y: 2.8, r: 2.3, h: 3.1 },
      { y: 4.8, r: 1.85, h: 2.8 },
      { y: 6.5, r: 1.25, h: 2.5 },
    ];
    g.add(trunk);
    for (const t of tiers) {
      const cone = new THREE.Mesh(this.geo(new THREE.ConeGeometry(t.r, t.h, 7)), this.matPine);
      cone.position.y = t.y;
      const cap = new THREE.Mesh(this.geo(new THREE.ConeGeometry(t.r * 0.74, t.h * 0.42, 7)), this.matSnow);
      cap.position.y = t.y + t.h * 0.31;
      g.add(cone, cap);
    }
    const star = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(0.38, 0)), this.matWarmGlow);
    star.position.y = 8.1;
    g.add(star);
  }

  private buildFishingShanty(g: THREE.Group): void {
    const body = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.6, 2.4, 2.4)), this.matWoodWarm);
    body.position.y = 1.2;
    const roof = new THREE.Mesh(this.geo(new THREE.ConeGeometry(2.2, 1.6, 4)), this.matSnow);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 3.1;
    const win = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(0.75, 0.75)), this.matWarmGlow);
    win.position.set(0, 1.35, 1.22);
    g.add(body, roof, win);
  }

  private buildNutcracker(g: THREE.Group): void {
    const legs = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.55, 0.62, 1.4, 8)), this.matBlueCloth);
    legs.position.y = 0.7;
    const coat = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.68, 0.58, 1.5, 8)), this.matCrimson);
    coat.position.y = 2.05;
    const belt = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.71, 0.71, 0.2, 8)), this.matGold);
    belt.position.y = 1.5;
    const head = new THREE.Mesh(this.geo(new THREE.SphereGeometry(0.52, 8, 7)), this.matWoodWarm);
    head.position.y = 3.15;
    const crown = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.6, 0.46, 0.9, 8)), this.matCoal);
    crown.position.y = 4.0;
    const goldBand = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.55, 0.5, 0.16, 8)), this.matGold);
    goldBand.position.y = 3.65;
    g.add(legs, coat, belt, head, crown, goldBand);
  }

  private buildFrozenBoat(g: THREE.Group): void {
    const hull = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.2, 1.2, 5.2)), this.matWoodDark);
    hull.position.y = 0.75;
    hull.rotation.z = 0.18;
    const cabin = new THREE.Mesh(this.geo(new THREE.BoxGeometry(1.6, 1.5, 1.9)), this.matBlueCloth);
    cabin.position.set(0, 1.85, -0.5);
    const mast = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.1, 0.12, 3.8, 6)), this.matWoodWarm);
    mast.position.set(0, 2.8, 1.1);
    const frost = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.4, 0.35, 5.3)), this.matIce);
    frost.position.y = 1.38;
    g.add(hull, cabin, mast, frost);
  }

  private buildCottage(g: THREE.Group): void {
    // Cozy warm-lit timber cottage topped with deep fairy-tale snow roof
    const base = new THREE.Mesh(this.geo(new THREE.BoxGeometry(6.6, 4.2, 8.2)), this.matWoodWarm);
    base.position.y = 2.1;
    const roof = new THREE.Mesh(this.geo(new THREE.ConeGeometry(6.2, 4.4, 4)), this.matSnow);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(0.9, 1, 1.15);
    roof.position.y = 6.2;
    const chimney = new THREE.Mesh(this.geo(new THREE.BoxGeometry(1.0, 2.6, 1.0)), this.matStone);
    chimney.position.set(1.9, 6.4, -1.6);
    g.add(base, roof, chimney);

    // Glowing warm amber windows on all 4 faces
    const winGeo = this.geo(new THREE.PlaneGeometry(1.15, 1.25));
    const frontWins: Array<[number, number, number, number]> = [
      [-1.7, 2.2, 4.13, 0],
      [1.7, 2.2, 4.13, 0],
      [-1.7, 2.2, -4.13, Math.PI],
      [1.7, 2.2, -4.13, Math.PI],
      [3.33, 2.2, -1.8, Math.PI / 2],
      [3.33, 2.2, 1.8, Math.PI / 2],
      [-3.33, 2.2, -1.8, -Math.PI / 2],
      [-3.33, 2.2, 1.8, -Math.PI / 2],
    ];
    for (const [wx, wy, wz, ry] of frontWins) {
      const w = new THREE.Mesh(winGeo, this.matWarmGlow);
      w.position.set(wx, wy, wz);
      w.rotation.y = ry;
      g.add(w);
    }
    const door = new THREE.Mesh(this.geo(new THREE.BoxGeometry(1.3, 2.3, 0.2)), this.matWoodDark);
    door.position.set(0, 1.15, 4.12);
    g.add(door);
  }

  private buildBellTower(g: THREE.Group): void {
    const shaft = new THREE.Mesh(this.geo(new THREE.BoxGeometry(4.8, 12.2, 4.8)), this.matStone);
    shaft.position.y = 6.1;
    const belfry = new THREE.Mesh(this.geo(new THREE.BoxGeometry(4.2, 2.6, 4.2)), this.matWoodDark);
    belfry.position.y = 13.0;
    const bell = new THREE.Mesh(this.geo(new THREE.ConeGeometry(0.95, 1.4, 8)), this.matGold);
    bell.position.y = 12.8;
    const spire = new THREE.Mesh(this.geo(new THREE.ConeGeometry(3.7, 5.4, 4)), this.matSnow);
    spire.rotation.y = Math.PI / 4;
    spire.position.y = 16.8;
    const clock = new THREE.Mesh(this.geo(new THREE.CircleGeometry(1.15, 12)), this.matWarmGlow);
    clock.position.set(0, 9.6, 2.44);
    const clockBack = clock.clone();
    clockBack.position.set(0, 9.6, -2.44);
    clockBack.rotation.y = Math.PI;
    g.add(shaft, belfry, bell, spire, clock, clockBack);
  }

  private buildLighthouse(g: THREE.Group): void {
    const tower = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.7, 2.7, 13.5, 10)), this.matSnow);
    tower.position.y = 6.75;
    const stripe = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(2.05, 2.35, 3.2, 10)), this.matCrimson);
    stripe.position.y = 7.4;
    const lantern = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.5, 1.5, 2.2, 8)), this.matWarmGlow);
    lantern.position.y = 14.5;
    const cap = new THREE.Mesh(this.geo(new THREE.ConeGeometry(2.0, 2.4, 8)), this.matCrimson);
    cap.position.y = 16.7;
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampGlowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.position.y = 14.5;
    halo.scale.set(16, 16, 1);
    g.add(tower, stripe, lantern, cap, halo);
  }

  private buildIcePalace(g: THREE.Group): void {
    // Grand Glowing Crystalline Ice Palace atop the central mountain (og.jpg centerpiece!)
    const plinth = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(11.5, 13.0, 2.4, 8)), this.matIce);
    plinth.position.y = 1.2;
    const hall = new THREE.Mesh(this.geo(new THREE.BoxGeometry(13.5, 9.5, 16.5)), this.matIce);
    hall.position.y = 6.8;
    const centralSpire = new THREE.Mesh(this.geo(new THREE.ConeGeometry(4.6, 16.5, 6)), this.matIceGlow);
    centralSpire.position.y = 18.8;
    const coreCrystal = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(3.6, 0)), this.matIceGlow);
    coreCrystal.position.y = 12.2;
    g.add(plinth, hall, centralSpire, coreCrystal);

    // 4 flanking crystal towers
    const towerGeo = this.geo(new THREE.CylinderGeometry(1.8, 2.4, 13.5, 6));
    const spireGeo = this.geo(new THREE.ConeGeometry(2.5, 8.5, 6));
    for (const [tx, tz] of [
      [-6.8, -7.2],
      [6.8, -7.2],
      [-6.8, 7.2],
      [6.8, 7.2],
    ]) {
      const t = new THREE.Mesh(towerGeo, this.matIce);
      t.position.set(tx, 7.5, tz);
      const s = new THREE.Mesh(spireGeo, this.matIceGlow);
      s.position.set(tx, 18.0, tz);
      g.add(t, s);
    }

    // Glowing icy portal & vertical aurora beacon so players always see their ultimate target
    const gate = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(4.2, 6.2)), this.matWarmGlow);
    gate.position.set(0, 5.2, 8.32);
    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampGlowTex,
        color: 0x70ddff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    beacon.position.y = 16;
    beacon.scale.set(34, 34, 1);
    g.add(gate, beacon);
  }

  private buildIceHeart(g: THREE.Group): void {
    // Frozen Lake Centerpiece: Pulsing Giant Crystal Heart + Encircling Ice Pillars
    const base = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(9.5, 11.5, 2.2, 8)), this.matIce);
    base.position.y = 1.1;
    const heart = new THREE.Mesh(this.geo(new THREE.OctahedronGeometry(7.2, 1)), this.matIceGlow);
    heart.scale.set(0.95, 1.45, 0.95);
    heart.position.y = 11.5;
    g.add(base, heart);

    const shardGeo = this.geo(new THREE.ConeGeometry(1.8, 12.0, 5));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const shard = new THREE.Mesh(shardGeo, this.matIce);
      shard.position.set(Math.sin(a) * 8.2, 6.4, Math.cos(a) * 8.2);
      shard.rotation.z = -Math.sin(a) * 0.22;
      shard.rotation.x = Math.cos(a) * 0.22;
      g.add(shard);
    }
    const beacon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.lampGlowTex,
        color: 0x56f0ff,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    beacon.position.y = 12;
    beacon.scale.set(34, 34, 1);
    g.add(beacon);
  }

  private buildFrostGiant(g: THREE.Group): void {
    const pedestal = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(5.5, 6.4, 3.0, 8)), this.matStone);
    pedestal.position.y = 1.5;
    const torso = new THREE.Mesh(this.geo(new THREE.BoxGeometry(6.2, 11.0, 4.4)), this.matIce);
    torso.position.y = 9.0;
    const head = new THREE.Mesh(this.geo(new THREE.DodecahedronGeometry(2.8, 0)), this.matIceGlow);
    head.position.y = 17.0;
    const crown = new THREE.Mesh(this.geo(new THREE.ConeGeometry(3.2, 4.6, 6)), this.matIceGlow);
    crown.position.y = 21.0;
    g.add(pedestal, torso, head, crown);
  }

  public dispose(): void {
    for (const m of this.materials) m.dispose();
    for (const g of this.geometries) g.dispose();
    for (const t of this.textures) t.dispose();
  }
}

export function propColorForDebris(type: PropType): number {
  switch (type) {
    case 'snowman':
      return 0xf0f7ff;
    case 'presents':
      return 0xd63646;
    case 'gingerbread':
      return 0xc67c40;
    case 'sprite':
      return 0x8fe8ff;
    case 'fence':
      return 0xdce6f5;
    case 'lamp':
      return 0xffd175;
    case 'reindeer':
      return 0x8fe8ff;
    case 'fir':
      return 0x2a694c;
    case 'nutcracker':
      return 0xd63646;
    case 'cottage':
      return 0x996542;
    case 'bellTower':
      return 0x70829e;
    case 'icePalace':
    case 'frostGiant':
      return 0x96efff;
  }
}
