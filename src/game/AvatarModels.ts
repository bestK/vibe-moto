import * as THREE from 'three';
import { AVATAR_COUNT } from './PixelAvatars';

export interface BoxSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  color: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

export interface AvatarOutfit {
  jacket: string;
  pants: string;
  stripe: string;
  bikePrimary: string;
  bikeAccent: string;
  visor: string;
  hasFloatingMarks?: boolean;
}

export interface AvatarCharacterModel {
  upperWithArmsGeo: THREE.BufferGeometry;
  upperNoArmsGeo: THREE.BufferGeometry;
  floatGeo: THREE.BufferGeometry | null;
  outfit: AvatarOutfit;
}

/**
 * Merges an array of colored box primitives into a single zero-overhead vertex-colored BufferGeometry.
 */
export function mergeColoredBoxes(parts: readonly BoxSpec[]): THREE.BufferGeometry {
  const boxVerts = 24;
  const boxIndices = 36;
  const totalVerts = parts.length * boxVerts;
  const totalIndices = parts.length * boxIndices;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint16Array(totalIndices);
  const tmpColor = new THREE.Color();

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const g = new THREE.BoxGeometry(part.w, part.h, part.d);
    if (part.rx) g.rotateX(part.rx);
    if (part.ry) g.rotateY(part.ry);
    if (part.rz) g.rotateZ(part.rz);
    g.translate(part.x, part.y, part.z);

    const posArr = g.attributes.position.array as Float32Array;
    const normArr = g.attributes.normal.array as Float32Array;
    const idxArr = g.index!.array;

    const vOff = p * boxVerts;
    positions.set(posArr, vOff * 3);
    normals.set(normArr, vOff * 3);

    tmpColor.setHex(part.color);
    for (let v = 0; v < boxVerts; v++) {
      const ci = (vOff + v) * 3;
      colors[ci] = tmpColor.r;
      colors[ci + 1] = tmpColor.g;
      colors[ci + 2] = tmpColor.b;
    }

    const iOff = p * boxIndices;
    for (let k = 0; k < boxIndices; k++) {
      indices[iOff + k] = idxArr[k] + vOff;
    }

    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// One shared Lambert material for ALL character heads, accessories & merged rider parts (1 program bind!)
let _sharedVertexMat: THREE.MeshLambertMaterial | null = null;
export function getSharedVertexColorMat(): THREE.MeshLambertMaterial {
  if (!_sharedVertexMat) {
    _sharedVertexMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      flatShading: true,
    });
  }
  return _sharedVertexMat;
}

// One shared emissive/unlit material for floating pixel badges ('???', glowing phone screen, etc.)
let _sharedBasicVertexMat: THREE.MeshBasicMaterial | null = null;
export function getSharedBasicVertexMat(): THREE.MeshBasicMaterial {
  if (!_sharedBasicVertexMat) {
    _sharedBasicVertexMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
    });
  }
  return _sharedBasicVertexMat;
}

/**
 * 9 handcrafted 3D voxel character specs directly matching PIXEL_AVATARS (0..8):
 * 0: PENGUIN   — Jet-black penguin + orange beak + fluttering crimson scarf tails
 * 1: LAUGH     — Oversized golden laughing emoji head + orange-gold hood
 * 2: SHOCK CAT — Orange tabby cat + tall striped ears + wide mint eyes + curled tabby tail
 * 3: NOODLE    — Black bowl-cut hair + fluttering ramen headband + ramen bowl & chopsticks pack
 * 4: LOG       — Tall wooden bark log head + wood grain crown + green leaf sprout
 * 5: WHAT?     — Buzzcut grumpy toddler + dark charcoal zip-up hoodie + red undershirt + white sneakers
 * 6: PHONE     — Yellow chick tuft + beak + glowing purple smartphone backpack
 * 7: ALIEN CAT — Yellow cat ears + twin glowing alien antennae + silver astro space pack
 * 8: COWBOY    — Wide-brimmed brown cowboy hat + white cat ears + red bandana + fluffy cat tail
 *
 * Head coordinate space: centered at (0, 0.70, -0.22) inside torsoGroup (-Z is forward, +Z is back!).
 */
const AVATAR_CHARACTER_SPECS: readonly {
  head: readonly BoxSpec[];
  torsoExtra?: readonly BoxSpec[];
  hideBackStripe?: boolean;
  floatParts?: readonly BoxSpec[];
  outfit: AvatarOutfit;
}[] = [
  // 0: PENGUIN (QQ / tuxedo penguin with red scarf & orange beak)
  {
    head: [
      // Round penguin head
      { w: 0.40, h: 0.38, d: 0.40, x: 0, y: 0.02, z: 0, color: 0x131722 },
      // Soft rounded crown cap
      { w: 0.34, h: 0.06, d: 0.34, x: 0, y: 0.22, z: 0, color: 0x1a2030 },
      // White lower face & cheek patches (visible from side & front)
      { w: 0.32, h: 0.22, d: 0.08, x: 0, y: -0.02, z: -0.18, color: 0xffffff },
      { w: 0.42, h: 0.14, d: 0.16, x: 0, y: -0.04, z: -0.06, color: 0xffffff },
      // Crisp bright eyes
      { w: 0.07, h: 0.08, d: 0.04, x: -0.09, y: 0.05, z: -0.21, color: 0x0b0d12 },
      { w: 0.07, h: 0.08, d: 0.04, x: 0.09, y: 0.05, z: -0.21, color: 0x0b0d12 },
      { w: 0.03, h: 0.03, d: 0.04, x: -0.08, y: 0.07, z: -0.22, color: 0xffffff },
      { w: 0.03, h: 0.03, d: 0.04, x: 0.10, y: 0.07, z: -0.22, color: 0xffffff },
      // Iconic bright orange penguin beak
      { w: 0.16, h: 0.08, d: 0.14, x: 0, y: -0.03, z: -0.25, color: 0xf68908 },
      { w: 0.12, h: 0.04, d: 0.10, x: 0, y: -0.08, z: -0.23, color: 0xd96b04 },
      // Crimson scarf collar around neck + 2 wider fluttering tails streaming behind!
      { w: 0.46, h: 0.11, d: 0.44, x: 0, y: -0.18, z: 0.02, color: 0xe31b3a },
      { w: 0.12, h: 0.09, d: 0.30, x: -0.14, y: -0.15, z: 0.31, color: 0xff2a4b },
      { w: 0.11, h: 0.08, d: 0.25, x: 0.14, y: -0.20, z: 0.29, color: 0xc81230 },
    ],
    torsoExtra: [
      // White belly front + crisp white tuxedo tail-trim & bright cyan crest on back (pops on dark asphalt!)
      { w: 0.34, h: 0.44, d: 0.12, x: 0, y: 0.24, z: -0.17, color: 0xffffff },
      { w: 0.20, h: 0.12, d: 0.11, x: 0, y: 0.45, z: 0.05, color: 0xff2a4b },
      { w: 0.32, h: 0.11, d: 0.10, x: 0, y: 0.16, z: 0.15, color: 0x00b4ff },
      { w: 0.22, h: 0.08, d: 0.10, x: 0, y: 0.06, z: 0.17, color: 0xf4f7fc },
    ],
    outfit: {
      jacket: '#141822',
      pants: '#1a2030',
      stripe: '#e31b3a',
      bikePrimary: '#00a8ff',
      bikeAccent: '#e31b3a',
      visor: '#ffffff',
    },
  },

  // 1: LAUGH (Bright yellow laughing meme head + amber hoodie)
  {
    head: [
      // Plump golden-yellow round pixel head (slightly larger for iconic emoji silhouette)
      { w: 0.44, h: 0.42, d: 0.42, x: 0, y: 0.03, z: 0, color: 0xffe014 },
      { w: 0.36, h: 0.06, d: 0.36, x: 0, y: 0.25, z: 0, color: 0xfcd000 },
      // Cheeky crown cowlick / brow ridge on back & sides
      { w: 0.14, h: 0.06, d: 0.08, x: 0, y: 0.28, z: -0.02, color: 0xff9f1c },
      // Iconic squinting laugh eyes + huge white-toothed grin
      { w: 0.11, h: 0.04, d: 0.04, x: -0.10, y: 0.09, z: -0.21, color: 0x16120b },
      { w: 0.11, h: 0.04, d: 0.04, x: 0.10, y: 0.09, z: -0.21, color: 0x16120b },
      { w: 0.24, h: 0.11, d: 0.05, x: 0, y: -0.05, z: -0.21, color: 0x5d4213 },
      { w: 0.20, h: 0.04, d: 0.05, x: 0, y: -0.02, z: -0.22, color: 0xffffff },
      // Warm blush cheeks + orange hoodie collar
      { w: 0.08, h: 0.06, d: 0.04, x: -0.16, y: -0.01, z: -0.20, color: 0xff9f1c },
      { w: 0.08, h: 0.06, d: 0.04, x: 0.16, y: -0.01, z: -0.20, color: 0xff9f1c },
      { w: 0.44, h: 0.08, d: 0.44, x: 0, y: -0.17, z: 0.02, color: 0xff9f1c },
    ],
    torsoExtra: [
      // Folded vibrant orange-amber hoodie hood + dark rim sitting flush on upper back (pops in Chase Cam!)
      { w: 0.44, h: 0.22, d: 0.20, x: 0, y: 0.47, z: 0.07, color: 0xff7b00 },
      { w: 0.32, h: 0.12, d: 0.10, x: 0, y: 0.45, z: 0.15, color: 0xffe828 },
      { w: 0.36, h: 0.05, d: 0.08, x: 0, y: 0.36, z: 0.14, color: 0x3a2d18 },
    ],
    outfit: {
      jacket: '#f5c400',
      pants: '#3a2d18',
      stripe: '#ff9f1c',
      bikePrimary: '#ffbe0b',
      bikeAccent: '#ff7b00',
      visor: '#14141c',
    },
  },

  // 2: SHOCK CAT (Orange tabby cat with tall ears, tabby stripes & curled tail)
  {
    head: [
      // Orange tabby cat head
      { w: 0.40, h: 0.36, d: 0.38, x: 0, y: 0.01, z: 0, color: 0xf29405 },
      // Tall pointed cat ears (outer orange + dark inner/tip)
      { w: 0.12, h: 0.18, d: 0.10, x: -0.14, y: 0.26, z: -0.02, color: 0xf29405 },
      { w: 0.12, h: 0.18, d: 0.10, x: 0.14, y: 0.26, z: -0.02, color: 0xf29405 },
      { w: 0.06, h: 0.10, d: 0.06, x: -0.14, y: 0.25, z: -0.06, color: 0xfad580 },
      { w: 0.06, h: 0.10, d: 0.06, x: 0.14, y: 0.25, z: -0.06, color: 0xfad580 },
      { w: 0.08, h: 0.05, d: 0.10, x: -0.14, y: 0.35, z: -0.02, color: 0x8a3b1a },
      { w: 0.08, h: 0.05, d: 0.10, x: 0.14, y: 0.35, z: -0.02, color: 0x8a3b1a },
      // Tabby tiger stripes across back & crown of head (clearly visible from behind!)
      { w: 0.34, h: 0.05, d: 0.06, x: 0, y: 0.16, z: 0.17, color: 0x8a3b1a },
      { w: 0.38, h: 0.05, d: 0.06, x: 0, y: 0.05, z: 0.18, color: 0xa64618 },
      { w: 0.32, h: 0.05, d: 0.06, x: 0, y: -0.06, z: 0.17, color: 0x8a3b1a },
      { w: 0.06, h: 0.05, d: 0.30, x: 0, y: 0.19, z: 0, color: 0x8a3b1a },
      // Giant shocked mint-teal eyes + wide open 'O' shocked mouth
      { w: 0.11, h: 0.12, d: 0.04, x: -0.09, y: 0.05, z: -0.19, color: 0xa5ddd4 },
      { w: 0.11, h: 0.12, d: 0.04, x: 0.09, y: 0.05, z: -0.19, color: 0xa5ddd4 },
      { w: 0.05, h: 0.06, d: 0.04, x: -0.09, y: 0.05, z: -0.20, color: 0x0b0d12 },
      { w: 0.05, h: 0.06, d: 0.04, x: 0.09, y: 0.05, z: -0.20, color: 0x0b0d12 },
      { w: 0.22, h: 0.14, d: 0.05, x: 0, y: -0.08, z: -0.19, color: 0xfad580 },
      { w: 0.11, h: 0.11, d: 0.05, x: 0, y: -0.09, z: -0.21, color: 0x160a08 },
    ],
    torsoExtra: [
      // Tabby stripes flush on back + bouncy curled orange-brown cat tail!
      { w: 0.44, h: 0.07, d: 0.10, x: 0, y: 0.42, z: 0.06, color: 0x8a3b1a },
      { w: 0.44, h: 0.07, d: 0.10, x: 0, y: 0.26, z: 0.13, color: 0x8a3b1a },
      { w: 0.11, h: 0.11, d: 0.34, x: 0.02, y: 0.05, z: 0.29, color: 0xf29405 },
      { w: 0.11, h: 0.26, d: 0.11, x: 0.04, y: 0.19, z: 0.44, color: 0xf29405 },
      { w: 0.12, h: 0.08, d: 0.12, x: 0.04, y: 0.33, z: 0.44, color: 0x8a3b1a },
    ],
    outfit: {
      jacket: '#e88810',
      pants: '#1a439c',
      stripe: '#fad580',
      bikePrimary: '#ff881a',
      bikeAccent: '#1a439c',
      visor: '#a5ddd4',
    },
  },

  // 3: NOODLE (Black-haired ramen enthusiast + white/red headband + ramen bowl pack!)
  {
    head: [
      // Warm skin face base
      { w: 0.36, h: 0.34, d: 0.36, x: 0, y: 0, z: 0, color: 0xd0a17e },
      // Thick jet-black shaggy hair dome covering top, back & sides
      { w: 0.42, h: 0.18, d: 0.42, x: 0, y: 0.14, z: 0.01, color: 0x11131a },
      { w: 0.42, h: 0.24, d: 0.14, x: 0, y: 0.01, z: 0.16, color: 0x11131a },
      { w: 0.08, h: 0.18, d: 0.24, x: -0.18, y: 0.02, z: 0.04, color: 0x11131a },
      { w: 0.08, h: 0.18, d: 0.24, x: 0.18, y: 0.02, z: 0.04, color: 0x11131a },
      // Crisp white ramen headband + red center knot + 2 streaming rear headband tails!
      { w: 0.44, h: 0.07, d: 0.44, x: 0, y: 0.12, z: 0.01, color: 0xf8fafc },
      { w: 0.10, h: 0.07, d: 0.06, x: 0, y: 0.12, z: -0.21, color: 0xe44a2a },
      { w: 0.09, h: 0.06, d: 0.26, x: -0.07, y: 0.09, z: 0.31, color: 0xf8fafc },
      { w: 0.08, h: 0.06, d: 0.22, x: 0.08, y: 0.05, z: 0.29, color: 0xe2e8f0 },
      // Expressive eyes + happy slurping mouth
      { w: 0.07, h: 0.05, d: 0.04, x: -0.08, y: 0.02, z: -0.18, color: 0x11131a },
      { w: 0.07, h: 0.05, d: 0.04, x: 0.08, y: 0.02, z: -0.18, color: 0x11131a },
      { w: 0.10, h: 0.08, d: 0.04, x: 0, y: -0.08, z: -0.18, color: 0x812e1c },
      { w: 0.04, h: 0.12, d: 0.05, x: 0.02, y: -0.13, z: -0.20, color: 0xfcdf95 }, // dangling noodle!
    ],
    torsoExtra: [
      // Steaming ramen bowl backpack strapped flush to back (super recognizable from behind!)
      { w: 0.36, h: 0.24, d: 0.24, x: 0, y: 0.30, z: 0.17, color: 0xe44a2a },
      { w: 0.38, h: 0.06, d: 0.26, x: 0, y: 0.42, z: 0.17, color: 0xffffff },
      { w: 0.30, h: 0.07, d: 0.18, x: 0, y: 0.46, z: 0.17, color: 0xfcdf95 }, // golden noodles
      // Pair of chopsticks sticking up out of the ramen bowl!
      { w: 0.04, h: 0.30, d: 0.04, x: 0.10, y: 0.56, z: 0.18, color: 0xd4a373 },
      { w: 0.04, h: 0.28, d: 0.04, x: 0.16, y: 0.54, z: 0.16, color: 0xb57a44 },
    ],
    outfit: {
      jacket: '#265e54',
      pants: '#1a2b28',
      stripe: '#f7c931',
      bikePrimary: '#2a9d6f',
      bikeAccent: '#f7c931',
      visor: '#fcdf95',
    },
  },

  // 4: LOG (Wooden Log Character — tall bark cylinder head, wood rings & green sprout!)
  {
    head: [
      // Tall blocky bark log head
      { w: 0.38, h: 0.50, d: 0.38, x: 0, y: 0.08, z: 0, color: 0xab6f44 },
      // Vertical dark wood bark ridges on back & sides
      { w: 0.06, h: 0.48, d: 0.06, x: -0.12, y: 0.08, z: 0.18, color: 0x6b3210 },
      { w: 0.06, h: 0.48, d: 0.06, x: 0.04, y: 0.08, z: 0.18, color: 0x893d0d },
      { w: 0.06, h: 0.48, d: 0.06, x: 0.14, y: 0.08, z: 0.16, color: 0x6b3210 },
      // Cut pale wood cross-section ring on top
      { w: 0.32, h: 0.05, d: 0.32, x: 0, y: 0.34, z: 0, color: 0xe7ad6f },
      { w: 0.16, h: 0.06, d: 0.16, x: 0, y: 0.345, z: 0, color: 0xc98245 },
      // Cute green leafy twig sprouting out of the top of the log!
      { w: 0.05, h: 0.16, d: 0.05, x: 0.04, y: 0.43, z: 0, color: 0x6b3210 },
      { w: 0.16, h: 0.08, d: 0.10, x: 0.13, y: 0.49, z: 0, color: 0x46d97c },
      { w: 0.12, h: 0.07, d: 0.09, x: -0.04, y: 0.46, z: 0.02, color: 0x2ca85c },
      // Funny mismatched blue & amber meme eyes
      { w: 0.11, h: 0.11, d: 0.04, x: -0.09, y: 0.12, z: -0.19, color: 0xa9ccd6 },
      { w: 0.11, h: 0.11, d: 0.04, x: 0.09, y: 0.12, z: -0.19, color: 0xeb9f14 },
      { w: 0.05, h: 0.06, d: 0.05, x: -0.09, y: 0.12, z: -0.20, color: 0x0b0d12 },
      { w: 0.05, h: 0.06, d: 0.05, x: 0.09, y: 0.12, z: -0.20, color: 0x0b0d12 },
      { w: 0.18, h: 0.05, d: 0.04, x: 0, y: -0.02, z: -0.19, color: 0x4b1908 },
    ],
    torsoExtra: [
      // Bark knot + wooden log pack flush on back
      { w: 0.14, h: 0.14, d: 0.10, x: -0.10, y: 0.36, z: 0.09, color: 0x6b3210 },
      { w: 0.12, h: 0.22, d: 0.12, x: 0.13, y: 0.24, z: 0.14, color: 0xdf8c44 },
    ],
    outfit: {
      jacket: '#9e5e32',
      pants: '#4b2812',
      stripe: '#e7ad6f',
      bikePrimary: '#cb5817',
      bikeAccent: '#46d97c',
      visor: '#eada33',
    },
  },

  // 5: WHAT? (Buzzcut grumpy toddler — dark charcoal zip-up hoodie, red undershirt & white sneakers!)
  {
    head: [
      // Warm chubby toddler head
      { w: 0.38, h: 0.39, d: 0.38, x: 0, y: 0.01, z: 0, color: 0xe1a585 },
      // Close-cropped cool-charcoal buzzcut crown & back
      { w: 0.39, h: 0.11, d: 0.39, x: 0, y: 0.17, z: 0.01, color: 0x363130 },
      { w: 0.39, h: 0.22, d: 0.12, x: 0, y: 0.05, z: 0.15, color: 0x2d2828 },
      // Prominent toddler ears
      { w: 0.44, h: 0.10, d: 0.07, x: 0, y: -0.01, z: 0.01, color: 0xd99b7b },
      // Knitted furrowed brows + squinting eyes + rosy cheeks + downturned pouty mouth
      { w: 0.10, h: 0.03, d: 0.03, x: -0.08, y: 0.04, z: -0.19, rz: -0.18, color: 0x352b27 },
      { w: 0.10, h: 0.03, d: 0.03, x: 0.08, y: 0.04, z: -0.19, rz: 0.18, color: 0x352b27 },
      { w: 0.07, h: 0.03, d: 0.03, x: -0.08, y: 0.0, z: -0.19, color: 0x1a120e },
      { w: 0.07, h: 0.03, d: 0.03, x: 0.08, y: 0.0, z: -0.19, color: 0x1a120e },
      { w: 0.12, h: 0.04, d: 0.05, x: 0, y: -0.10, z: -0.19, color: 0xc57061 },
    ],
    torsoExtra: [
      // Red undershirt peek + yellow stripe at open hoodie V-neck
      { w: 0.18, h: 0.16, d: 0.05, x: 0, y: 0.49, z: -0.20, rx: -0.42, color: 0xca2328 },
      { w: 0.12, h: 0.04, d: 0.05, x: 0, y: 0.42, z: -0.22, rx: -0.42, color: 0xe8b923 },
      // Silver front metal zipper & light-grey horizontal pocket piping
      { w: 0.03, h: 0.38, d: 0.05, x: 0, y: 0.22, z: -0.21, rx: -0.42, color: 0xd0d5dc },
      { w: 0.42, h: 0.025, d: 0.05, x: 0, y: 0.19, z: -0.21, rx: -0.42, color: 0xb8bec6 },
      // Draped charcoal hood on upper back
      { w: 0.36, h: 0.22, d: 0.14, x: 0, y: 0.48, z: 0.13, rx: -0.25, color: 0x2e3238 },
    ],
    outfit: {
      jacket: '#2d3137',
      pants: '#262a30',
      stripe: '#ca2328',
      bikePrimary: '#2d3137',
      bikeAccent: '#ca2328',
      visor: '#f4f5f7',
      hasFloatingMarks: false,
    },
  },

  // 6: PHONE (Yellow chick/duck staring at phone + glowing purple smartphone backpack!)
  {
    head: [
      // Round sunny-yellow chick/duck head
      { w: 0.38, h: 0.36, d: 0.38, x: 0, y: 0.01, z: 0, color: 0xf9de31 },
      // Cute 3-block yellow duck feather tuft on top
      { w: 0.08, h: 0.12, d: 0.08, x: 0, y: 0.24, z: 0, color: 0xf8ed77 },
      { w: 0.07, h: 0.08, d: 0.07, x: -0.07, y: 0.22, z: 0.02, color: 0xf9de31 },
      // Cute eyes + small orange beak
      { w: 0.06, h: 0.07, d: 0.04, x: -0.09, y: 0.04, z: -0.19, color: 0x0b0d12 },
      { w: 0.06, h: 0.07, d: 0.04, x: 0.09, y: 0.04, z: -0.19, color: 0x0b0d12 },
      { w: 0.14, h: 0.07, d: 0.10, x: 0, y: -0.03, z: -0.22, color: 0xdea115 },
      // Lavender-purple headphones band over head!
      { w: 0.44, h: 0.06, d: 0.10, x: 0, y: 0.19, z: 0, color: 0x826aa7 },
      { w: 0.08, h: 0.16, d: 0.14, x: -0.22, y: 0.04, z: 0, color: 0xb185ff },
      { w: 0.08, h: 0.16, d: 0.14, x: 0.22, y: 0.04, z: 0, color: 0xb185ff },
    ],
    torsoExtra: [
      // Giant purple smartphone strapped flush on back with bright lavender screen!
      { w: 0.28, h: 0.42, d: 0.14, x: 0, y: 0.32, z: 0.13, color: 0x5c4680 },
      { w: 0.22, h: 0.34, d: 0.06, x: 0, y: 0.32, z: 0.19, color: 0xc4a4ff },
      { w: 0.08, h: 0.04, d: 0.04, x: 0, y: 0.46, z: 0.21, color: 0x1a1526 },
    ],
    outfit: {
      jacket: '#f2d429',
      pants: '#45345c',
      stripe: '#b185ff',
      bikePrimary: '#9f6ef5',
      bikeAccent: '#f9de31',
      visor: '#b185ff',
    },
  },

  // 7: ALIEN CAT (Yellow cat with twin glowing alien antennae + silver astro space suit!)
  {
    head: [
      // Bright yellow alien cat head
      { w: 0.40, h: 0.36, d: 0.38, x: 0, y: 0.01, z: 0, color: 0xfceb00 },
      // Pointy cat ears on sides
      { w: 0.11, h: 0.14, d: 0.09, x: -0.15, y: 0.24, z: 0.0, color: 0xfceb00 },
      { w: 0.11, h: 0.14, d: 0.09, x: 0.15, y: 0.24, z: 0.0, color: 0xfceb00 },
      { w: 0.06, h: 0.08, d: 0.05, x: -0.15, y: 0.24, z: -0.04, color: 0xeb9d5a },
      { w: 0.06, h: 0.08, d: 0.05, x: 0.15, y: 0.24, z: -0.04, color: 0xeb9d5a },
      // Twin tall alien antennae stalks!
      { w: 0.04, h: 0.24, d: 0.04, x: -0.08, y: 0.30, z: 0.01, color: 0x0b0d12 },
      { w: 0.04, h: 0.24, d: 0.04, x: 0.08, y: 0.30, z: 0.01, color: 0x0b0d12 },
      // Big dark alien oval eyes + cream muzzle
      { w: 0.11, h: 0.12, d: 0.04, x: -0.09, y: 0.03, z: -0.19, color: 0x0b0d12 },
      { w: 0.11, h: 0.12, d: 0.04, x: 0.09, y: 0.03, z: -0.19, color: 0x0b0d12 },
      { w: 0.18, h: 0.09, d: 0.05, x: 0, y: -0.08, z: -0.19, color: 0xfefb87 },
    ],
    // Glowing antenna orbs (unlit BasicMaterial so they pop in Storm/Fog/Sunset!)
    floatParts: [
      { w: 0.10, h: 0.10, d: 0.10, x: -0.09, y: 0.44, z: 0.01, color: 0xfefb87 },
      { w: 0.10, h: 0.10, d: 0.10, x: 0.09, y: 0.44, z: 0.01, color: 0xfefb87 },
    ],
    torsoExtra: [
      // Silver astro jetpack flush on back with glowing yellow stripe & dark thrusters!
      { w: 0.36, h: 0.38, d: 0.22, x: 0, y: 0.32, z: 0.13, color: 0x9aa6b5 },
      { w: 0.10, h: 0.28, d: 0.08, x: 0, y: 0.32, z: 0.22, color: 0xffea00 },
      { w: 0.09, h: 0.08, d: 0.09, x: -0.10, y: 0.11, z: 0.15, color: 0x262e3d },
      { w: 0.09, h: 0.08, d: 0.09, x: 0.10, y: 0.11, z: 0.15, color: 0x262e3d },
    ],
    outfit: {
      jacket: '#9da9b8',
      pants: '#465263',
      stripe: '#ffea00',
      bikePrimary: '#ffea00',
      bikeAccent: '#7f93ad',
      visor: '#0b0d12',
      hasFloatingMarks: false,
    },
  },

  // 8: COWBOY (White/silver cat wearing a big wide-brimmed brown Cowboy Hat!)
  {
    head: [
      // Crisp white & silver cat head
      { w: 0.38, h: 0.34, d: 0.36, x: 0, y: -0.01, z: 0, color: 0xf5f7fa },
      { w: 0.38, h: 0.12, d: 0.36, x: 0, y: -0.12, z: 0.01, color: 0xc4c4c3 },
      // Pointy cat ears peeking under the hat brim
      { w: 0.10, h: 0.12, d: 0.08, x: -0.17, y: 0.15, z: -0.02, color: 0xc4c4c3 },
      { w: 0.10, h: 0.12, d: 0.08, x: 0.17, y: 0.15, z: -0.02, color: 0xc4c4c3 },
      // Iconic wide-brimmed brown leather Cowboy Hat!
      { w: 0.72, h: 0.06, d: 0.62, x: 0, y: 0.19, z: 0.0, color: 0x74411f },
      { w: 0.10, h: 0.08, d: 0.54, x: -0.33, y: 0.23, z: 0.0, color: 0x5c301b }, // curled left brim
      { w: 0.10, h: 0.08, d: 0.54, x: 0.33, y: 0.23, z: 0.0, color: 0x5c301b }, // curled right brim
      { w: 0.42, h: 0.22, d: 0.40, x: 0, y: 0.32, z: 0.0, color: 0xbd6b2f }, // tall hat crown
      { w: 0.44, h: 0.06, d: 0.42, x: 0, y: 0.24, z: 0.0, color: 0x3b1e0e }, // dark leather hatband
      { w: 0.10, h: 0.06, d: 0.04, x: 0, y: 0.24, z: -0.21, color: 0xffbe3b }, // gold belt buckle
      // Cat face details
      { w: 0.06, h: 0.06, d: 0.04, x: -0.09, y: 0.02, z: -0.18, color: 0x0b0d12 },
      { w: 0.06, h: 0.06, d: 0.04, x: 0.09, y: 0.02, z: -0.18, color: 0x0b0d12 },
      { w: 0.06, h: 0.04, d: 0.05, x: 0, y: -0.03, z: -0.19, color: 0xc68e88 },
      // Red western bandana collar
      { w: 0.42, h: 0.08, d: 0.40, x: 0, y: -0.19, z: 0.01, color: 0xd63848 },
    ],
    torsoExtra: [
      // Red cowboy bandana triangle flush on upper back + fluffy silver-white cat tail!
      { w: 0.28, h: 0.16, d: 0.10, x: 0, y: 0.44, z: 0.07, color: 0xd63848 },
      { w: 0.11, h: 0.11, d: 0.32, x: 0, y: 0.05, z: 0.27, color: 0xdfe3e8 },
      { w: 0.11, h: 0.24, d: 0.11, x: 0, y: 0.18, z: 0.41, color: 0xffffff },
    ],
    outfit: {
      jacket: '#8f5126',
      pants: '#344c6e',
      stripe: '#f0f2f5',
      bikePrimary: '#bd6b2f',
      bikeAccent: '#ffbe3b',
      visor: '#d63848',
    },
  },

  // 9: DOUBAO (豆包 — Chestnut bob hair + airy bangs + blue/mint hairclips + white collar + sky-blue knit sweater!)
  {
    head: [
      // Soft porcelain face
      { w: 0.36, h: 0.34, d: 0.34, x: 0, y: -0.01, z: 0, color: 0xfce1cf },
      // Chestnut bob hair canopy (crown + back + inward side curtains)
      { w: 0.42, h: 0.14, d: 0.40, x: 0, y: 0.14, z: 0.01, color: 0x35262c },
      { w: 0.42, h: 0.36, d: 0.14, x: 0, y: 0.0, z: 0.15, color: 0x35262c },
      { w: 0.09, h: 0.36, d: 0.32, x: -0.19, y: -0.01, z: 0.03, color: 0x35262c },
      { w: 0.09, h: 0.36, d: 0.32, x: 0.19, y: -0.01, z: 0.03, color: 0x35262c },
      // Airy bangs & crown ahoge
      { w: 0.34, h: 0.10, d: 0.06, x: 0, y: 0.12, z: -0.17, color: 0x35262c },
      { w: 0.06, h: 0.08, d: 0.05, x: 0.02, y: 0.23, z: 0.0, color: 0x4a363e },
      // Twin iconic Doubao blue & mint-cyan hairclips
      { w: 0.10, h: 0.03, d: 0.04, x: 0.13, y: 0.11, z: -0.19, color: 0x1e5bff },
      { w: 0.09, h: 0.03, d: 0.04, x: 0.15, y: 0.07, z: -0.19, color: 0x37e1be },
      // Sparkling sky-blue-glint eyes, rosy blush & warm smile
      { w: 0.07, h: 0.08, d: 0.04, x: -0.08, y: 0.01, z: -0.17, color: 0x221728 },
      { w: 0.07, h: 0.08, d: 0.04, x: 0.08, y: 0.01, z: -0.17, color: 0x221728 },
      { w: 0.05, h: 0.03, d: 0.04, x: -0.08, y: -0.01, z: -0.18, color: 0x4ac0ff },
      { w: 0.05, h: 0.03, d: 0.04, x: 0.08, y: -0.01, z: -0.18, color: 0x4ac0ff },
      { w: 0.05, h: 0.03, d: 0.03, x: -0.13, y: -0.05, z: -0.17, color: 0xff90a8 },
      { w: 0.05, h: 0.03, d: 0.03, x: 0.13, y: -0.05, z: -0.17, color: 0xff90a8 },
      { w: 0.08, h: 0.03, d: 0.03, x: 0, y: -0.09, z: -0.18, color: 0xe26c7c },
      // White Peter-Pan collar + blue/mint ribbon
      { w: 0.36, h: 0.07, d: 0.36, x: 0, y: -0.18, z: 0.0, color: 0xffffff },
      { w: 0.11, h: 0.06, d: 0.05, x: 0, y: -0.20, z: -0.18, color: 0x1e5bff },
    ],
    torsoExtra: [
      // White & Doubao blue AI mini-backpack with glowing mint emblem
      { w: 0.28, h: 0.32, d: 0.16, x: 0, y: 0.28, z: 0.18, rx: -0.42, color: 0xf5f9ff },
      { w: 0.29, h: 0.13, d: 0.17, x: 0, y: 0.38, z: 0.15, rx: -0.42, color: 0x2b7fff },
      { w: 0.11, h: 0.11, d: 0.04, x: 0, y: 0.23, z: 0.26, rx: -0.42, color: 0x37e1be },
    ],
    outfit: {
      jacket: '#3b96ff',
      pants: '#22345a',
      stripe: '#ffffff',
      bikePrimary: '#2b7fff',
      bikeAccent: '#37e1be',
      visor: '#4ac0ff',
    },
  },

  // 10: FAN DEBIAO (范德彪 — crew cut, forehead shades and the skull sweatshirt)
  {
    head: [
      { w: 0.33, h: 0.36, d: 0.33, x: 0, y: 0, z: 0, color: 0xce9675 },
      { w: 0.33, h: 0.10, d: 0.33, x: 0, y: 0.14, z: 0.01, color: 0x211a19 },
      { w: 0.34, h: 0.12, d: 0.09, x: 0, y: 0.09, z: 0.13, color: 0x211a19 },
      { w: 0.26, h: 0.029, d: 0.031, x: 0, y: 0.081, z: -0.166, color: 0x343643 },
      { w: 0.103, h: 0.050, d: 0.034, x: -0.067, y: 0.081, z: -0.177, color: 0x181921 },
      { w: 0.103, h: 0.050, d: 0.034, x: 0.067, y: 0.081, z: -0.177, color: 0x181921 },
      { w: 0.043, h: 0.013, d: 0.014, x: -0.066, y: 0.017, z: -0.166, color: 0x4e3129 },
      { w: 0.043, h: 0.013, d: 0.014, x: 0.066, y: 0.017, z: -0.166, color: 0x4e3129 },
      { w: 0.10, h: 0.013, d: 0.014, x: 0.005, y: -0.09, z: -0.167, color: 0x824637 },
    ],
    torsoExtra: [
      // Wrap the horizontal color blocks around the same torso as the red shoulders.
      { w: 0.484, h: 0.204, d: 0.325, x: 0, y: 0.212, z: -0.019, rx: -0.42, color: 0xeda72b },
      { w: 0.484, h: 0.124, d: 0.326, x: 0, y: 0.070, z: 0.044, rx: -0.42, color: 0x202126 },
      { w: 0.012, h: 0.125, d: 0.022, x: -0.048, y: 0.417, z: -0.265, rx: -0.42, rz: 0.6, color: 0xdfae52 },
      { w: 0.012, h: 0.125, d: 0.022, x: 0.048, y: 0.417, z: -0.265, rx: -0.42, rz: -0.6, color: 0xdfae52 },
      { w: 0.027, h: 0.030, d: 0.022, x: 0, y: 0.350, z: -0.240, rx: -0.42, color: 0xf8cf7c },
      { w: 0.36, h: 0.027, d: 0.014, x: 0, y: 0.217, z: -0.195, rx: -0.42, rz: -0.37, color: 0xefe4d5 },
      { w: 0.36, h: 0.027, d: 0.014, x: 0, y: 0.217, z: -0.196, rx: -0.42, rz: 0.37, color: 0xefe4d5 },
      { w: 0.153, h: 0.130, d: 0.022, x: 0, y: 0.239, z: -0.205, rx: -0.42, color: 0xefe4d5 },
      { w: 0.088, h: 0.058, d: 0.020, x: 0, y: 0.162, z: -0.177, rx: -0.42, color: 0xefe4d5 },
      { w: 0.041, h: 0.028, d: 0.014, x: -0.040, y: 0.226, z: -0.219, color: 0x9e1d25 },
      { w: 0.041, h: 0.028, d: 0.014, x: 0.040, y: 0.226, z: -0.219, color: 0x9e1d25 },
      { w: 0.055, h: 0.015, d: 0.014, x: 0, y: 0.169, z: -0.191, color: 0x252021 },
    ],
    hideBackStripe: true,
    outfit: {
      jacket: '#ba2426',
      pants: '#222228',
      stripe: '#eda72b',
      bikePrimary: '#7b1b2e',
      bikeAccent: '#ffd04a',
      visor: '#0b0e16',
    },
  },

  // 11: MA DASHUAI (马大帅 — Deep navy-slate vintage flat cap + 90s olive-khaki work jacket + twin chest pockets!)
  {
    head: [
      // Honest tanned working-man face
      { w: 0.36, h: 0.38, d: 0.36, x: 0, y: -0.01, z: 0, color: 0xd89d76 },
      // Trim short dark hair peeking under cap at back & sides
      { w: 0.38, h: 0.16, d: 0.14, x: 0, y: 0.0, z: 0.13, color: 0x221f1e },
      { w: 0.06, h: 0.10, d: 0.12, x: -0.18, y: 0.02, z: 0.02, color: 0x221f1e },
      { w: 0.06, h: 0.10, d: 0.12, x: 0.18, y: 0.02, z: 0.02, color: 0x221f1e },
      // Classic navy-slate 90s flat cap (前进帽) crown + pressed visor brim!
      { w: 0.42, h: 0.14, d: 0.44, x: 0, y: 0.16, z: -0.02, color: 0x2f4058 },
      { w: 0.36, h: 0.05, d: 0.38, x: 0, y: 0.23, z: -0.01, color: 0x3b4f6b },
      { w: 0.36, h: 0.04, d: 0.16, x: 0, y: 0.10, z: -0.24, rx: 0.18, color: 0x253348 },
      // Thick earnest eyebrows + warm friendly eyes + honest smile
      { w: 0.10, h: 0.03, d: 0.04, x: -0.08, y: 0.05, z: -0.18, color: 0x201b19 },
      { w: 0.10, h: 0.03, d: 0.04, x: 0.08, y: 0.05, z: -0.18, color: 0x201b19 },
      { w: 0.06, h: 0.05, d: 0.04, x: -0.08, y: 0.0, z: -0.18, color: 0x18120e },
      { w: 0.06, h: 0.05, d: 0.04, x: 0.08, y: 0.0, z: -0.18, color: 0x18120e },
      { w: 0.12, h: 0.03, d: 0.04, x: 0, y: -0.10, z: -0.18, color: 0x52271d },
      // Vintage work-jacket turn-down collar + plain crewneck undershirt peek
      { w: 0.38, h: 0.08, d: 0.36, x: 0, y: -0.19, z: 0.0, color: 0x7a7e61 },
      { w: 0.16, h: 0.07, d: 0.06, x: 0, y: -0.20, z: -0.16, color: 0xece5d4 },
    ],
    torsoExtra: [
      // Center button placket + twin buttoned work-jacket chest pockets
      { w: 0.06, h: 0.46, d: 0.05, x: 0, y: 0.28, z: -0.21, rx: -0.42, color: 0x62664d },
      { w: 0.12, h: 0.12, d: 0.05, x: -0.13, y: 0.38, z: -0.21, rx: -0.42, color: 0x62664d },
      { w: 0.12, h: 0.12, d: 0.05, x: 0.13, y: 0.38, z: -0.21, rx: -0.42, color: 0x62664d },
    ],
    outfit: {
      jacket: '#7a7e61',
      pants: '#2c323b',
      stripe: '#62664d',
      bikePrimary: '#6a7254',
      bikeAccent: '#2f4058',
      visor: '#ece5d4',
    },
  },

  // 12: CYBER NEKO (赛博猫耳 — Navy cat-ear hood + lavender-black bangs + neon green cropped jacket + purple cyber suit)
  {
    head: [
      // Stylized anime face
      { w: 0.34, h: 0.36, d: 0.34, x: 0, y: -0.01, z: 0, color: 0xf4d3c5 },
      // Split black & neon-lavender bangs + back hair
      { w: 0.18, h: 0.16, d: 0.10, x: -0.09, y: 0.08, z: -0.15, color: 0x1e1926 },
      { w: 0.19, h: 0.18, d: 0.10, x: 0.09, y: 0.08, z: -0.15, color: 0xd682f8 },
      // Deep navy cyber hood wrap
      { w: 0.44, h: 0.42, d: 0.42, x: 0, y: 0.04, z: 0.05, color: 0x1e2749 },
      { w: 0.40, h: 0.06, d: 0.10, x: 0, y: 0.21, z: -0.14, color: 0xef3b4a },
      // Twin gold-lined cat ears atop the hood
      { w: 0.12, h: 0.15, d: 0.10, x: -0.15, y: 0.29, z: 0.02, rz: 0.24, color: 0x1e2749 },
      { w: 0.12, h: 0.15, d: 0.10, x: 0.15, y: 0.29, z: 0.02, rz: -0.24, color: 0x1e2749 },
      { w: 0.06, h: 0.09, d: 0.05, x: -0.15, y: 0.28, z: -0.02, rz: 0.24, color: 0xe5c158 },
      { w: 0.06, h: 0.09, d: 0.05, x: 0.15, y: 0.28, z: -0.02, rz: -0.24, color: 0xe5c158 },
      // Teal cyber eyes + black choker
      { w: 0.06, h: 0.06, d: 0.04, x: -0.08, y: 0.0, z: -0.17, color: 0x24d2c6 },
      { w: 0.06, h: 0.06, d: 0.04, x: 0.08, y: 0.0, z: -0.17, color: 0x24d2c6 },
      { w: 0.22, h: 0.05, d: 0.22, x: 0, y: -0.19, z: 0.0, color: 0x14171f },
    ],
    torsoExtra: [
      // Neon-green bolero shoulder harness + cyber cat tail behind
      { w: 0.52, h: 0.16, d: 0.36, x: 0, y: 0.48, z: -0.08, rx: -0.42, color: 0x7cff6b },
      { w: 0.06, h: 0.06, d: 0.52, x: 0, y: 0.04, z: 0.34, rx: -0.35, color: 0x1e6b6b },
      { w: 0.10, h: 0.10, d: 0.10, x: 0, y: -0.05, z: 0.60, color: 0xe5c158 },
    ],
    outfit: {
      jacket: '#7d4cd8',
      pants: '#7d4cd8',
      stripe: '#7cff6b',
      bikePrimary: '#7d4cd8',
      bikeAccent: '#7cff6b',
      visor: '#24d2c6',
    },
  },

  // 13: OFFICER (酷飒女警 — Blue peaked police cap + silver bob hair + blue tactical shirt + black tie & belt)
  {
    head: [
      // Stylized anime face
      { w: 0.34, h: 0.36, d: 0.34, x: 0, y: -0.01, z: 0, color: 0xf4cfc0 },
      // Silver-white wavy bob hair
      { w: 0.42, h: 0.26, d: 0.38, x: 0, y: 0.04, z: 0.05, color: 0xdce4ee },
      { w: 0.09, h: 0.22, d: 0.18, x: -0.19, y: -0.04, z: -0.02, color: 0xdce4ee },
      { w: 0.09, h: 0.22, d: 0.18, x: 0.19, y: -0.04, z: -0.02, color: 0xdce4ee },
      // Blue peaked police cap + glossy black visor + gold emblem badge
      { w: 0.44, h: 0.14, d: 0.44, x: 0, y: 0.21, z: 0.0, color: 0x1864ab },
      { w: 0.38, h: 0.05, d: 0.18, x: 0, y: 0.14, z: -0.23, rx: 0.22, color: 0x14171f },
      { w: 0.10, h: 0.09, d: 0.04, x: 0, y: 0.22, z: -0.22, color: 0xf5c451 },
      // Crisp crimson-dark eyes
      { w: 0.06, h: 0.06, d: 0.04, x: -0.08, y: 0.0, z: -0.17, color: 0x2a161b },
      { w: 0.06, h: 0.06, d: 0.04, x: 0.08, y: 0.0, z: -0.17, color: 0x2a161b },
    ],
    torsoExtra: [
      // Black necktie + gold-buckled tactical utility belt
      { w: 0.08, h: 0.26, d: 0.05, x: 0, y: 0.40, z: -0.22, rx: -0.42, color: 0x14171f },
      { w: 0.52, h: 0.11, d: 0.36, x: 0, y: 0.05, z: -0.02, color: 0x1c2029 },
      { w: 0.12, h: 0.09, d: 0.06, x: 0, y: 0.05, z: -0.20, color: 0xf5c451 },
    ],
    outfit: {
      jacket: '#1864ab',
      pants: '#1c2029',
      stripe: '#38bdf8',
      bikePrimary: '#1864ab',
      bikeAccent: '#f5c451',
      visor: '#38bdf8',
    },
  },
];

function parseCssHex(cssHex: string): number {
  return Number.parseInt(cssHex.startsWith('#') ? cssHex.slice(1) : cssHex, 16) || 0xffffff;
}

const _modelCache = new Map<number, AvatarCharacterModel>();

/**
 * Lazily constructs and caches a SINGLE-DRAW-CALL merged upper-body 3D character model for avatar 0..8
 * (combines torso + back stripe + character head + backpack/tail/hood accessories + idle arms into 1 mesh!).
 * Zero per-rider geometry allocation — all players/bots wearing the same avatar share exact GPU buffers.
 */
export function getAvatarCharacterModel(avatarIdx: number): AvatarCharacterModel {
  const safe = Number.isFinite(avatarIdx)
    ? ((Math.floor(avatarIdx) % AVATAR_COUNT) + AVATAR_COUNT) % AVATAR_COUNT
    : 0;
  const cached = _modelCache.get(safe);
  if (cached) return cached;

  const spec = AVATAR_CHARACTER_SPECS[safe];
  const jacketHex = parseCssHex(spec.outfit.jacket);

  // Base torso + translated head + torso accessories (in torsoGroup space)
  const baseParts: BoxSpec[] = [
    { w: 0.48, h: 0.58, d: 0.32, x: 0, y: 0.28, z: -0.05, rx: -0.42, color: jacketHex },
  ];
  if (!spec.hideBackStripe) {
    baseParts.push({ w: 0.16, h: 0.5, d: 0.05, x: 0, y: 0.28, z: 0.11, rx: -0.42, color: parseCssHex(spec.outfit.stripe) });
  }
  for (let i = 0; i < spec.head.length; i++) {
    const h = spec.head[i];
    baseParts.push({
      ...h,
      y: h.y + 0.7,
      z: h.z - 0.22,
    });
  }
  if (spec.torsoExtra) {
    for (let i = 0; i < spec.torsoExtra.length; i++) {
      baseParts.push(spec.torsoExtra[i]);
    }
  }

  // Idle riding arms baked directly into upperWithArmsGeo (saves 2 extra draw calls per bike when not swinging!)
  const withArmsParts: BoxSpec[] = [
    ...baseParts,
    { w: 0.15, h: 0.46, d: 0.15, x: -0.29, y: 0.3, z: -0.26, rx: 0.92, color: jacketHex },
    { w: 0.15, h: 0.46, d: 0.15, x: 0.29, y: 0.3, z: -0.26, rx: 0.92, color: jacketHex },
  ];

  const model: AvatarCharacterModel = {
    upperWithArmsGeo: mergeColoredBoxes(withArmsParts),
    upperNoArmsGeo: mergeColoredBoxes(baseParts),
    floatGeo: spec.floatParts ? mergeColoredBoxes(spec.floatParts) : null,
    outfit: spec.outfit,
  };
  _modelCache.set(safe, model);
  return model;
}
