import {
  AdditiveBlending,
  FogExp2,
  type Object3D,
  type Scene,
  type Fog,
  DataTexture,
  DataUtils,
  HalfFloatType,
  IcosahedronGeometry,
  LinearFilter,
  MeshLambertMaterial,
  RedFormat,
  RGBAFormat,
  type Material,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  Sprite,
  SpriteMaterial,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { HABITAT, heightAt, type Terrain } from '../../lib/diveRoute';

/*
 * L'immersion : tout ce qui fait qu'on se sent sous l'eau, sans texture à télécharger.
 * Le fond est peint par le shader à partir du relief Litto3D (roche, sable, herbier de posidonie,
 * coralligène des tombants), éclairé par une lumière qui perd son rouge avec la profondeur, avec
 * les reflets de la houle (caustiques) près de la surface. L'eau autour : un dôme dont la couleur
 * suit la profondeur du plongeur, des rais de lumière vers la surface, de la neige marine, et la
 * surface vue d'en dessous (fenêtre de Snell). Les gorgones sont posées sur les tombants profonds.
 */

/**
 * Densité du voile d'eau (formule FogExp2 de three.js). C'est une maquette pour se repérer, pas une
 * eau réelle : le relief reste lisible à plus de 100 m, le voile ne fait que situer le lointain.
 */
export const WATER_DENSITY = 0.0065;

/**
 * Couleur de l'eau à l'horizontale selon la profondeur du plongeur (bleu clair en surface, sombre au
 * fond), en valeurs d'écran : nos shaders écrivent leurs couleurs telles quelles. Pour le brouillard
 * de three.js (gorgones), passer `linear` : la couleur est alors convertie comme il l'attend.
 */
export function waterColor(depth: number, out: Color, linear = false): Color {
  const k = Math.exp(-Math.max(depth, 0) / 40);
  const r = 0.3 + 0.2 * k;
  const g = 0.58 + 0.2 * k;
  const b = 0.7 + 0.16 * k;
  return linear ? out.setRGB(r, g, b, SRGBColorSpace) : out.setRGB(r, g, b);
}

const NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 4; i++) {
      s += a * noise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return s;
  }
`;

// Reflets de la houle sur le fond (motif classique de caustiques tuilables).
const CAUSTIC = /* glsl */ `
  float caustic(vec2 uv, float time) {
    vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
    vec2 i = p;
    float c = 1.0;
    float inten = 0.005;
    for (int n = 0; n < 4; n++) {
      float t = time * (1.0 - (3.5 / float(n + 1)));
      i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
    }
    c /= 4.0;
    c = 1.17 - pow(c, 1.4);
    return pow(abs(c), 8.0);
  }
`;

const FOG = /* glsl */ `
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  vec3 underwater(vec3 col, float dist) {
    // Le rouge disparaît d'abord, puis le vert ; au loin, il ne reste que la couleur de l'eau.
    col *= exp(-dist * vec3(0.006, 0.0025, 0.0015));
    float f = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
    return mix(col, uFogColor, f);
  }
`;

/**
 * Le fond. uDive = 0 : la carte (couleurs de profondeur, isobathes, non relevé hachuré).
 * uDive = 1 : l'immersion.
 */
export function seabedMaterial() {
  return new ShaderMaterial({
    uniforms: {
      uHabitat: { value: null as DataTexture | null },
      uHeight: { value: null as DataTexture | null },
      uCell: { value: 1 / 512 },
      uHalf: { value: 256 },
      uDive: { value: 0 },
      uTime: { value: 0 },
      uCam: { value: new Vector3() },
      uFogColor: { value: new Color() },
      uFogDensity: { value: WATER_DENSITY },
    },
    vertexShader: /* glsl */ `
      attribute float surveyed;
      varying float vSurveyed;
      varying vec3 vNormal;
      varying vec3 vPos;
      void main() {
        vSurveyed = surveyed;
        vNormal = normal;
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDive;
      uniform float uTime;
      uniform vec3 uCam;
      uniform sampler2D uHabitat;
      uniform sampler2D uHeight;
      uniform float uCell;
      uniform float uHalf;
      varying float vSurveyed;
      varying vec3 vNormal;
      varying vec3 vPos;
      ${NOISE}
      ${CAUSTIC}
      ${FOG}

      vec3 seabed(float d) {
        vec3 c0 = vec3(0.66, 0.88, 0.90);
        vec3 c1 = vec3(0.36, 0.74, 0.80);
        vec3 c2 = vec3(0.05, 0.54, 0.64);
        vec3 c3 = vec3(0.07, 0.36, 0.58);
        vec3 c4 = vec3(0.04, 0.20, 0.45);
        vec3 c5 = vec3(0.01, 0.12, 0.33);
        if (d < 10.0) return mix(c0, c1, d / 10.0);
        if (d < 20.0) return mix(c1, c2, (d - 10.0) / 10.0);
        if (d < 30.0) return mix(c2, c3, (d - 20.0) / 10.0);
        if (d < 45.0) return mix(c3, c4, (d - 30.0) / 15.0);
        return mix(c4, c5, clamp((d - 45.0) / 15.0, 0.0, 1.0));
      }

      float contour(float h, float step) {
        float f = h / step;
        float w = fwidth(f);
        return 1.0 - smoothstep(0.0, w * 1.5, abs(fract(f - 0.5) - 0.5));
      }
      // Trait d'épaisseur fixe à l'écran (px pixels environ), lisible sur le plat comme sur les parois.
      float contourPx(float h, float step, float px) {
        float f = h / step;
        float w = max(fwidth(f), 1e-4);
        float dist = abs(fract(f - 0.5) - 0.5) / w;
        return 1.0 - smoothstep(px * 0.5, px * 0.5 + 1.0, dist);
      }

      // Relief fin (fissures, blocs) qui n'existe pas dans le maillage à 1 m : il bosselle la lumière.
      vec3 bump(vec3 n, float h) {
        vec3 dpdx = dFdx(vPos);
        vec3 dpdy = dFdy(vPos);
        float dhdx = dFdx(h);
        float dhdy = dFdy(h);
        vec3 r1 = cross(dpdy, n);
        vec3 r2 = cross(n, dpdx);
        float det = dot(dpdx, r1);
        vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
        return normalize(abs(det) * n - grad);
      }

      vec3 mapColor(vec3 n) {
        float d = -vPos.y;
        vec3 base = d > 0.0 ? seabed(d) : mix(vec3(0.80, 0.77, 0.70), vec3(0.60, 0.57, 0.52), clamp(vPos.y / 120.0, 0.0, 1.0));
        // Carte des fonds : coralligène et herbier teintés par-dessus la profondeur (légende de l'écran).
        vec4 hab = texture2D(uHabitat, (vPos.xz + uHalf) / (2.0 * uHalf));
        if (d > 0.0) {
          base = mix(base, vec3(0.70, 0.40, 0.86), hab.b * 0.6);
          base = mix(base, vec3(0.25, 0.60, 0.28), hab.r * hab.a * 0.5);
        }
        float light = 0.55 + 0.45 * max(dot(n, normalize(vec3(-0.5, 0.8, -0.35))), 0.0);
        vec3 col = base * light;
        if (d > 0.0) {
          float minor = contour(vPos.y, 5.0);
          float major = contour(vPos.y, 10.0);
          col = mix(col, col * 0.62, max(minor * 0.45, major * 0.85));
        }
        // Fond approché (au-delà de la portée du lidar) : hachures claires par-dessus le relief.
        float stripe = step(0.5, fract((vPos.x + vPos.z) / 6.0));
        col = mix(col, mix(col, vec3(0.92, 0.94, 0.96), 0.4), stripe * (1.0 - vSurveyed));
        return col;
      }

      // Normale lue dans la grille d'un mètre elle-même : lisse et indépendante des triangles du maillage.
      vec3 gridNormal() {
        vec2 uv = (vPos.xz + uHalf) / (2.0 * uHalf);
        float hx = texture2D(uHeight, uv + vec2(uCell, 0.0)).r - texture2D(uHeight, uv - vec2(uCell, 0.0)).r;
        float hz = texture2D(uHeight, uv + vec2(0.0, uCell)).r - texture2D(uHeight, uv - vec2(0.0, uCell)).r;
        return normalize(vec3(-hx, 2.0 * uCell * 2.0 * uHalf, -hz));
      }

      // 1 sur les grandes étendues sans relief (moins de 1,5 m d'écart sur 15 m alentour), 0 dès qu'une
      // paroi ou un tombant est proche : de quoi séparer le sable des replats rocheux.
      float plainness() {
        vec2 uv = (vPos.xz + uHalf) / (2.0 * uHalf);
        float h0 = texture2D(uHeight, uv).r;
        float lo = h0, hi = h0;
        for (int i = 0; i < 8; i++) {
          vec2 dir = vec2(cos(float(i) * 0.7854), sin(float(i) * 0.7854)) / (2.0 * uHalf);
          float a = texture2D(uHeight, uv + dir * 7.0).r;
          float b = texture2D(uHeight, uv + dir * 15.0).r;
          lo = min(lo, min(a, b));
          hi = max(hi, max(a, b));
        }
        return 1.0 - smoothstep(1.5, 3.5, hi - lo);
      }

      vec3 diveColor(vec3 meshNormal) {
        vec3 n0 = gridNormal();
        float d = max(-vPos.y, 0.0);
        float slope = 1.0 - clamp(n0.y, 0.0, 1.0);
        float h1 = fbm(vPos * 0.45);
        float h2 = noise(vPos * 2.3);
        vec3 n = bump(n0, h1 * 1.4 + h2 * 0.3);

        // Pierre brun foncé : grain, creux plus sombres, algues sur les faces tournées vers la lumière près de la surface.
        float grain = fbm(vPos * 1.3);
        vec3 stone = mix(vec3(0.30, 0.23, 0.16), vec3(0.50, 0.40, 0.29), grain);
        vec3 rock = stone;
        rock *= 0.7 + 0.55 * smoothstep(0.3, 0.7, h1);
        vec3 algae = vec3(0.36, 0.38, 0.18) * (0.8 + 0.4 * grain);
        rock = mix(rock, algae, smoothstep(0.55, 0.95, n.y) * (1.0 - smoothstep(6.0, 18.0, d)) * 0.75);

        // Carte des fonds (r : herbier, g : roche, b : coralligène, a : cartographié).
        vec4 hab = texture2D(uHabitat, (vPos.xz + uHalf) / (2.0 * uHalf));
        float known = hab.a;

        // Coralligène : sur les tombants profonds, ou là où la carte le place (encroûtements rose-violet,
        // taches rouges et jaunes).
        float corSlope = smoothstep(16.0, 26.0, d) * smoothstep(0.25, 0.55, slope);
        float cor = mix(corSlope, max(corSlope * hab.g, hab.b * smoothstep(6.0, 14.0, d)), known) * 0.35;
        vec3 corCol = mix(vec3(0.58, 0.36, 0.43), vec3(0.42, 0.30, 0.47), noise(vPos * 0.8));
        // Taches sur un repère tourné et déformé : pas de carrés alignés sur la grille du bruit, vus de près.
        vec3 q = vec3(vPos.x * 0.8 - vPos.z * 0.6, vPos.y, vPos.x * 0.6 + vPos.z * 0.8);
        q += noise(q * 0.7) * 1.5;
        corCol = mix(corCol, vec3(0.80, 0.20, 0.14), smoothstep(0.74, 0.84, noise(q * 2.6)));
        corCol = mix(corCol, vec3(0.88, 0.70, 0.22), smoothstep(0.8, 0.9, noise(q * 3.9 + 13.0)));
        rock = mix(rock, corCol, cor);

        // Fonds plats : sable ridé, ou pierre des parois 30 % plus claire sur les replats rocheux ; herbier de
        // posidonie par taches entre 3 et 30 m. Le sable suit la carte des fonds (CARTHAM : sédiment ou herbier,
        // pas roche ni coralligène) là où elle existe, sinon les grandes étendues sans relief du Litto3D.
        float sandy = mix(plainness(), 1.0 - hab.g, known);
        vec3 sand = mix(stone * 1.3, vec3(0.94, 0.82, 0.55), sandy) * (0.88 + 0.2 * noise(vPos * vec3(3.0, 0.5, 3.0)));
        sand *= 0.93 + 0.07 * sin(vPos.x * 2.2 + vPos.z * 0.8 + noise(vPos * 0.3) * 6.0);
        float meadow = hab.r;
        vec3 posi = mix(vec3(0.09, 0.16, 0.07), vec3(0.21, 0.30, 0.12), noise(vPos * vec3(7.0, 1.0, 7.0)));
        vec3 soft = mix(sand, posi, meadow * 0.8);
        // Couleurs de base lisibles : le plat en sable ou pierre claire, les pentes en pierre (le relief seul en décide) ;
        // la carte des fonds ne fait que teinter (herbier, coralligène) et poser blocs et gorgones.
        float rocky = smoothstep(0.14, 0.36, slope);
        vec3 albedo = mix(soft, rock, rocky);
        float sandW = sandy * (1.0 - rocky) * (1.0 - meadow * 0.8);
        // Les taches de coralligène se lisent aussi sur le plat, discrètement.
        albedo = mix(albedo, corCol, hab.b * known * 0.25 * (1.0 - rocky));
        if (vPos.y > 0.0) albedo = mix(vec3(0.62, 0.58, 0.52), vec3(0.78, 0.74, 0.67), grain);

        // La lumière vient de la surface et s'éteint avec la profondeur, le rouge en premier.
        // Soleil un peu rasant (nord-ouest) pour que le relief se lise ; ombre douce des creux.
        // Le sable perd deux fois moins son rouge : il reste jaune en profondeur au lieu de virer au gris-bleu.
        vec3 down = exp(-d * mix(vec3(0.012, 0.005, 0.003), vec3(0.006, 0.004, 0.003), sandW));
        // Sous l'eau la lumière est diffuse : éclairage « enveloppant », les parois ne sont jamais noires.
        vec3 L = normalize(vec3(-0.35, 1.0, -0.25));
        float diff = pow(dot(n, L) * 0.5 + 0.5, 1.6);
        float amb = 0.3 + 0.15 * n.y;
        float cavity = 0.55 + 0.45 * smoothstep(0.25, 0.7, h1);
        float ca = caustic(vPos.xz * 0.16, uTime * 0.45) * max(n.y, 0.0) * exp(-d / 8.0);
        vec3 lit = albedo * down * (amb + diff * 1.15) * cavity + vec3(0.8, 0.95, 1.0) * ca * 0.3;
        // Isobathes blanches tous les 5 m (un peu plus épaisses tous les 10 m), cotées par des étiquettes.
        if (vPos.y < 0.0) {
          float minor = contourPx(vPos.y, 5.0, 2.5);
          float major = contourPx(vPos.y, 10.0, 3.5);
          lit = mix(lit, vec3(1.0), max(minor * 0.75, major * 0.9));
        }
        return underwater(lit, length(vPos - uCam));
      }

      void main() {
        vec3 n = normalize(vNormal);
        if (uDive > 0.5) {
          gl_FragColor = vec4(diveColor(n), 1.0);
        } else {
          gl_FragColor = vec4(mapColor(n), 1.0);
        }
      }
    `,
  });
}

/** L'eau tout autour : sombre vers le bas, claire vers la surface, avec des rais de lumière. */
export function waterDomeMaterial() {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { uFogColor: { value: new Color() }, uCamDepth: { value: 10 }, uTime: { value: 0 }, uAbove: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform float uCamDepth;
      uniform float uTime;
      uniform float uAbove;
      varying vec3 vDir;
      ${NOISE}
      void main() {
        vec3 d = normalize(vDir);
        if (uAbove > 0.5) {
          // Au-dessus de l'eau : le ciel, clair à l'horizon ; la mer au loin sous l'horizon.
          vec3 sky = mix(vec3(0.86, 0.93, 0.96), vec3(0.45, 0.70, 0.88), smoothstep(0.0, 0.6, d.y));
          gl_FragColor = vec4(d.y < 0.0 ? vec3(0.16, 0.44, 0.56) : sky, 1.0);
          return;
        }
        float near = exp(-uCamDepth / 25.0);
        vec3 deep = uFogColor * 0.3;
        vec3 up = mix(uFogColor * 1.5, vec3(0.62, 0.9, 0.98), near * 0.7);
        vec3 col = d.y < 0.0 ? mix(uFogColor, deep, smoothstep(0.0, -0.7, d.y)) : mix(uFogColor, up, smoothstep(0.0, 0.95, d.y));
        float ang = atan(d.z, d.x);
        float rays = noise(vec3(ang * 9.0, uTime * 0.12, 0.0)) * noise(vec3(ang * 23.0, uTime * 0.2, 4.0));
        col += vec3(0.55, 0.8, 0.85) * smoothstep(0.25, 0.6, rays) * smoothstep(0.05, 0.85, d.y) * (0.12 + 0.3 * near);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/** La surface vue d'en dessous : le ciel dans la fenêtre de Snell (48,6°), un miroir sombre au-delà. */
export function surfaceMaterial() {
  return new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCam: { value: new Vector3() },
      uTime: { value: 0 },
      uFogColor: { value: new Color() },
      uFogDensity: { value: WATER_DENSITY },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos;
      void main() {
        vPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCam;
      uniform float uTime;
      varying vec3 vPos;
      ${NOISE}
      ${FOG}
      void main() {
        vec3 v = vPos - uCam;
        float dist = length(v);
        float cosA = v.y / dist;
        if (uCam.y > 0.0) {
          // Vue d'en haut : transparente sous soi (on voit le fond), plus bleue et plus réfléchissante au loin.
          float r = noise(vec3(vPos.xz * 0.5, uTime * 0.5)) * 0.6 + noise(vec3(vPos.xz * 1.9, uTime * 0.8)) * 0.4;
          vec3 sea = mix(vec3(0.12, 0.45, 0.58), vec3(0.62, 0.82, 0.9), smoothstep(0.55, 0.0, -cosA) * 0.6 + (r - 0.5) * 0.15);
          float a = mix(0.92, 0.3, smoothstep(0.0, 0.8, -cosA));
          gl_FragColor = vec4(mix(sea, uFogColor, 1.0 - exp(-pow(uFogDensity * dist, 2.0))), a);
          return;
        }
        float ripple = noise(vec3(vPos.xz * 0.6, uTime * 0.6)) * 0.6 + noise(vec3(vPos.xz * 2.1, uTime * 0.9)) * 0.4;
        float window = smoothstep(0.62, 0.7, cosA + (ripple - 0.5) * 0.08);
        vec3 sky = mix(vec3(0.7, 0.9, 0.97), vec3(0.97, 1.0, 1.0), ripple);
        vec3 mirror = uFogColor * (0.9 + 0.3 * ripple);
        vec3 col = mix(mirror, sky, window);
        // Une surface présente mais transparente : on devine le ciel et les rides sans qu'elle cache rien.
        float alpha = mix(0.38, 0.62, window) * (0.85 + 0.15 * ripple);
        gl_FragColor = vec4(mix(col, uFogColor, 1.0 - exp(-pow(uFogDensity * dist * 0.7, 2.0))), alpha);
      }
    `,
  });
}

/** Neige marine : des particules qui dérivent dans un cube de 40 m qui suit le plongeur. */
export function marineSnow(count = 1400) {
  const seed = new Float32Array(count * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(seed, 3));
  const m = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uCam: { value: new Vector3() }, uTime: { value: 0 }, uScale: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform vec3 uCam;
      uniform float uTime;
      uniform float uScale;
      varying float vAlpha;
      void main() {
        vec3 s = position;
        vec3 p = s * 40.0 + vec3(sin(uTime * 0.2 + s.y * 6.0) * 0.6, -uTime * 0.05, cos(uTime * 0.17 + s.x * 6.0) * 0.6);
        p = mod(p - uCam + 20.0, 40.0) - 20.0 + uCam;
        float dist = length(p - uCam);
        vAlpha = (1.0 - smoothstep(6.0, 19.0, dist)) * step(p.y, -0.3) * (0.35 + 0.4 * s.z);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(uScale * 7.0 / max(dist, 0.5), 1.0, 7.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(vec3(0.85, 0.95, 1.0), vAlpha * (1.0 - smoothstep(0.2, 0.5, r)));
      }
    `,
  });
  return { geometry: g, material: m };
}

/**
 * Les deux gorgones des tombants de Marseille. Rouge (Paramuricea clavata) : grands éventails.
 * Jaune (Eunicella cavolini) : petits buissons, relevés jusqu'à 43 m sur les stations de suivi du
 * coralligène du Frioul à Riou (réseau RECOR, consulté en 12/2026), et plus haut que la rouge : des
 * gorgones sont signalées sur des sites de 18 à 20 m de fond à l'île Plane (fiches OFB 2021).
 * Tailles de maquette, plus grandes que nature pour rester lisibles (jaunes relevées : 20 à 35 cm).
 * depth : bande sur les parois ; mapped : bande sur le coralligène de la carte des fonds.
 */
const GORGONS = {
  red: { base: '#9c1c22', mid: '#c8302c', tip: '#e8b23a', seed: 11, depth: [-22, -45], mapped: [-12, -60], size: [0.8, 1.6] },
  yellow: { base: '#b08a12', mid: '#f2cf2e', tip: '#fff3a6', seed: 23, depth: [-15, -43], mapped: [-15, -43], size: [0.4, 0.7] },
} as const;

/** Un éventail de gorgone, dessiné une fois par espèce : branches sombres au pied, pointes claires. */
function gorgonTexture({ base, mid, tip }: { base: string; mid: string; tip: string }) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.lineCap = 'round';
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
    const x2 = x + Math.cos(a) * len;
    const y2 = y - Math.sin(a) * len;
    const g = ctx.createLinearGradient(x, y, x2, y2);
    g.addColorStop(0, base);
    g.addColorStop(1, depth > 4 ? tip : mid);
    ctx.strokeStyle = g;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (depth > 6) return;
    const n = depth < 2 ? 3 : 2;
    for (let i = 0; i < n; i++) branch(x2, y2, a + (rnd() - 0.5) * 1.1, len * (0.68 + rnd() * 0.15), Math.max(1.2, w * 0.7), depth + 1);
  };
  branch(128, 252, Math.PI / 2, 52, 9, 0);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/**
 * Les gorgones d'une espèce : sur les tombants (pente > 40°) dans sa bande de profondeur, un éventail
 * tous les 2 m environ, planté perpendiculairement à la paroi (tombants redressés compris) ; et sur le
 * coralligène de la carte des fonds, d'autant plus serrées que le fond est pentu (clairsemées sur le plat).
 * Pas sur l'herbier ni sur le sable cartographiés, sauf au pied d'une paroi : la carte des fonds trace la
 * limite roche/sable au milieu de la paroi. Un seul maillage par espèce (instances).
 */
export function gorgons(t: Terrain, species: keyof typeof GORGONS = 'red', maxCount = 3500): InstancedMesh | null {
  const kindOf = GORGONS[species];
  const half = ((t.size - 1) * t.spacing) / 2;
  const spots: { p: Vector3; out: Vector3; size: number }[] = [];
  let s: number = kindOf.seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rocky = (r: number, c: number) => {
    const v = r < 0 || c < 0 || r >= t.size || c >= t.size ? HABITAT.none : t.habitat?.[r * t.size + c];
    return v === HABITAT.rock || v === HABITAT.coralligenous;
  };
  for (let row = 2; row < t.size - 2; row += 2) {
    for (let col = 2; col < t.size - 2; col += 2) {
      const k = row * t.size + col;
      const h = t.heights[k]!;
      const kind = t.habitat?.[k] ?? HABITAT.none;
      const mapped = kind === HABITAT.coralligenous && h < kindOf.mapped[0] && h > kindOf.mapped[1];
      if (Number.isNaN(h) || kind === HABITAT.posidonia) continue;
      // Le relief approché compte aussi : il porte les tombants redressés (pente forte exigée plus bas).
      if (!mapped && (h > kindOf.depth[0] || h < kindOf.depth[1])) continue;
      const e = t.heights[row * t.size + col + 1]!;
      const w = t.heights[row * t.size + col - 1]!;
      const so = t.heights[(row + 1) * t.size + col]!;
      const no = t.heights[(row - 1) * t.size + col]!;
      if ([e, w, so, no].some(Number.isNaN)) continue;
      const gx = (e - w) / (2 * t.spacing);
      const gz = (so - no) / (2 * t.spacing);
      const g = Math.hypot(gx, gz);
      if (!mapped && g < 0.85) continue;
      // Paroi classée sable : elle compte si la roche est cartographiée juste au-dessus (à 6 m au plus, en montant).
      if (kind === HABITAT.sediment && ![2, 4, 6].some((d) => rocky(Math.round(row + ((gz / g) * d) / t.spacing), Math.round(col + ((gx / g) * d) / t.spacing)))) continue;
      // De 15 % des emplacements sur le plat à 55 % sur une paroi : les gorgones sont surtout sur les pentes.
      if (rnd() > 0.15 + 0.4 * Math.min(1, g / 0.85)) continue;
      // Vers le large : à l'opposé de la montée du relief (au hasard sur un fond presque plat).
      const a = rnd() * Math.PI * 2;
      const out = g > 0.05 ? new Vector3(-gx / g, 0, -gz / g) : new Vector3(Math.cos(a), 0, Math.sin(a));
      const x = col * t.spacing - half + (rnd() - 0.5) * 1.5;
      const z = row * t.spacing - half + (rnd() - 0.5) * 1.5;
      const y = heightAt(t, { x, y: -z });
      if (y === null) continue;
      spots.push({ p: new Vector3(x, y - 0.15, z).addScaledVector(out, 0.25), out, size: kindOf.size[0] + rnd() * (kindOf.size[1] - kindOf.size[0]) });
    }
  }
  if (!spots.length) return null;
  const pick = spots.length > maxCount ? spots.filter((_, i) => i % Math.ceil(spots.length / maxCount) === 0) : spots;
  const geo = new PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0);
  const mat = new MeshBasicMaterial({ map: gorgonTexture(kindOf), alphaTest: 0.45, side: DoubleSide, fog: true });
  const mesh = new InstancedMesh(geo, mat, pick.length);
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const color = new Color();
  pick.forEach(({ p, out, size }, i) => {
    // Plan de l'éventail : contient la verticale et la direction du large, légèrement penché vers le haut.
    const tangent = new Vector3().crossVectors(up, out).normalize();
    const basis = new Matrix4().makeBasis(out, up, tangent);
    q.setFromRotationMatrix(basis);
    q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.35));
    m.compose(p, q, new Vector3(size, size, size));
    mesh.setMatrixAt(i, m);
    // La couleur se ternit un peu avec la profondeur, sans disparaître : la maquette reste lisible.
    const k = Math.exp(p.y * 0.012);
    mesh.setColorAt(i, color.setRGB(0.45 + 0.55 * k, 0.55 + 0.45 * k, 0.65 + 0.35 * k));
  });
  mesh.frustumCulled = false;
  return mesh;
}

/* ---------- Habitats : herbier de posidonie et blocs, calculés une fois depuis le relief ---------- */

// Bruit de valeur 2D déterministe (le même à chaque chargement).
function hash2(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function noise2(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm2(x: number, y: number) {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    s += a * noise2(x, y);
    x = x * 2.03 + 1.7;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Pente (tangente) du relief en une case de la grille, NaN sur un trou. */
function slopeAt(t: Terrain, row: number, col: number) {
  const at = (r: number, c: number) => t.heights[Math.min(t.size - 1, Math.max(0, r)) * t.size + Math.min(t.size - 1, Math.max(0, c))]!;
  const gx = (at(row, col + 1) - at(row, col - 1)) / (2 * t.spacing);
  const gz = (at(row + 1, col) - at(row - 1, col)) / (2 * t.spacing);
  return { gx, gz, slope: Math.hypot(gx, gz) };
}

/**
 * La nature du fond, une valeur par mètre : r herbier, g roche, b coralligène, a cartographié.
 * Avec la carte des fonds du site (t.habitat), elle la suit ; sans carte, la posidonie est
 * illustrée sur les fonds meubles presque plats, entre 3 et 30 m, par grandes taches séparées de
 * sable (les « intermattes »), et roche et coralligène se déduisent de la pente dans le shader.
 */
export function habitatTexture(t: Terrain): DataTexture {
  const data = new Uint8Array(t.size * t.size * 4);
  const half = ((t.size - 1) * t.spacing) / 2;
  for (let row = 0; row < t.size; row++) {
    for (let col = 0; col < t.size; col++) {
      const k = row * t.size + col;
      const h = t.heights[k]!;
      if (Number.isNaN(h)) continue;
      const d = -h;
      const kind = t.habitat?.[k] ?? HABITAT.none;
      if (kind !== HABITAT.none) {
        data[4 * k] = kind === HABITAT.posidonia && d > 0.5 ? 255 : 0;
        data[4 * k + 1] = kind === HABITAT.rock || kind === HABITAT.coralligenous ? 255 : 0;
        data[4 * k + 2] = kind === HABITAT.coralligenous ? 255 : 0;
        data[4 * k + 3] = 255;
        continue;
      }
      if (t.approx?.[k]) continue;
      const { slope } = slopeAt(t, row, col);
      const x = col * t.spacing - half;
      const z = row * t.spacing - half;
      const m = smooth(0.47, 0.55, fbm2(x * 0.035, z * 0.035)) * (1 - smooth(26, 33, d)) * smooth(1.5, 4, d) * (1 - smooth(0.12, 0.3, slope));
      data[4 * k] = Math.round(m * 255);
    }
  }
  const tex = new DataTexture(data, t.size, t.size, RGBAFormat);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Les hauteurs du relief en texture (demi-flottants, filtrables partout), pour les normales du shader. */
export function heightTexture(t: Terrain): DataTexture {
  let deepest = Infinity;
  for (const h of t.heights) if (!Number.isNaN(h)) deepest = Math.min(deepest, h);
  const data = new Uint16Array(t.heights.length);
  for (let i = 0; i < data.length; i++) data[i] = DataUtils.toHalfFloat(Number.isNaN(t.heights[i]!) ? deepest : t.heights[i]!);
  const tex = new DataTexture(data, t.size, t.size, RedFormat, HalfFloatType);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * L'herbier en volume : la même surface répétée en couches (0 à 70 cm) qui ne gardent que des
 * rubans de feuilles, balancés par la houle. Une couche = un tracé du fond, seulement là où il y a
 * de l'herbier.
 */
export function posidoniaMaterials(habitat: DataTexture, half: number, layers = 6): ShaderMaterial[] {
  return Array.from({ length: layers }, (_, i) => {
    const layer = (i + 1) / layers;
    return new ShaderMaterial({
      transparent: false,
      uniforms: {
        uLayer: { value: layer },
        uHabitat: { value: habitat },
        uHalf: { value: half },
        uTime: { value: 0 },
        uCam: { value: new Vector3() },
        uFogColor: { value: new Color() },
        uFogDensity: { value: WATER_DENSITY },
      },
      vertexShader: /* glsl */ `
        uniform float uLayer;
        uniform float uTime;
        uniform sampler2D uHabitat;
        uniform float uHalf;
        varying vec3 vPos;
        varying float vMeadow;
        void main() {
          vec3 p = position;
          vMeadow = texture2D(uHabitat, (p.xz + uHalf) / (2.0 * uHalf)).r;
          float sway = sin(uTime * 0.9 + p.x * 0.35 + p.z * 0.2) * 0.18 + sin(uTime * 1.7 + p.z * 0.9) * 0.05;
          p += vec3(0.0, 1.0, 0.0) * uLayer * 0.7 + vec3(sway, 0.0, sway * 0.6) * uLayer * uLayer;
          vPos = p;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uLayer;
        uniform vec3 uCam;
        varying vec3 vPos;
        varying float vMeadow;
        ${NOISE}
        ${FOG}
        void main() {
          if (vMeadow < 0.45 || vPos.y > -0.5) discard;
          float dist = length(vPos - uCam);
          // Au-delà d'une trentaine de mètres, l'herbier n'est plus qu'une teinte du fond (sans moiré).
          if (dist > 30.0 + hash(vec3(floor(vPos.xz * 11.0), 7.0)) * 8.0) discard;
          // Des touffes de rubans : chaque cellule de 9 cm porte une feuille, plus ou moins longue.
          vec2 cell = floor(vPos.xz * 11.0);
          vec2 f = fract(vPos.xz * 11.0) - 0.5;
          float h = hash(vec3(cell, 3.0));
          float tuft = noise(vec3(vPos.xz * 1.3, 1.0));
          float len = h * (0.55 + 0.6 * tuft) * smoothstep(0.45, 0.8, vMeadow);
          if (uLayer > len || abs(f.x) > 0.32 * (1.0 - uLayer * 0.5) || abs(f.y) > 0.42) discard;
          float d = max(-vPos.y, 0.0);
          vec3 col = mix(vec3(0.07, 0.13, 0.06), vec3(0.26, 0.36, 0.15), uLayer) * (0.8 + 0.4 * h);
          col = mix(col, vec3(0.45, 0.4, 0.25), smoothstep(0.8, 1.0, uLayer / max(len, 0.01)) * 0.5);
          col *= exp(-d * vec3(0.012, 0.005, 0.003)) * 1.1;
          gl_FragColor = vec4(underwater(col, dist), 1.0);
        }
      `,
    });
  });
}

/**
 * Des blocs et galets sur les fonds rocheux, de 30 cm à 1,8 m : le relief à l'échelle du plongeur,
 * que la grille d'un mètre ne peut pas montrer. Un seul maillage pour tous (instances).
 */
export function boulders(t: Terrain, maxCount = 9000): InstancedMesh | null {
  const half = ((t.size - 1) * t.spacing) / 2;
  let s = 23;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const spots: { p: Vector3; size: number }[] = [];
  for (let row = 1; row < t.size - 1; row++) {
    for (let col = 1; col < t.size - 1; col++) {
      const k = row * t.size + col;
      const h = t.heights[k]!;
      const kind = t.habitat?.[k] ?? HABITAT.none;
      // Roche et coralligène de la carte : des blocs, même sur le relief approché (trop lisse pour les montrer).
      const outcrop = kind === HABITAT.rock || kind === HABITAT.coralligenous;
      if (Number.isNaN(h) || h > -0.8 || (t.approx?.[k] && !outcrop)) continue;
      const { slope } = slopeAt(t, row, col);
      // Éboulis au pied des pentes et sur les fonds rocheux ; presque rien sur le sable plat.
      const x = col * t.spacing - half + (rnd() - 0.5);
      const z = row * t.spacing - half + (rnd() - 0.5);
      let rocky = smooth(0.15, 0.6, slope) + 0.25 * smooth(0.55, 0.7, fbm2(x * 0.05 + 40, z * 0.05));
      if (outcrop) rocky = Math.max(rocky, 0.55);
      else if (kind !== HABITAT.none) rocky *= 0.3;
      if (rnd() > rocky * 0.28) continue;
      const y = heightAt(t, { x, y: -z });
      if (y === null) continue;
      spots.push({ p: new Vector3(x, y, z), size: 0.3 + Math.pow(rnd(), 2.2) * (outcrop ? 2 : 1.5) });
    }
  }
  if (!spots.length) return null;
  const pick = spots.length > maxCount ? spots.filter((_, i) => i % Math.ceil(spots.length / maxCount) === 0) : spots;
  const geo = new IcosahedronGeometry(0.5, 2);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const k = 0.78 + 0.3 * noise2(pos.getX(i) * 3.1 + pos.getZ(i) * 1.7, pos.getY(i) * 3.3) + 0.08 * hash2(pos.getX(i) * 13.1, pos.getZ(i) * 7.7);
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.7, pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  const mat = new MeshLambertMaterial({ color: '#8c7054' });
  const mesh = new InstancedMesh(geo, mat, pick.length);
  const m = new Matrix4();
  const q = new Quaternion();
  const e = new Vector3();
  const color = new Color();
  pick.forEach(({ p, size }, i) => {
    q.setFromAxisAngle(e.set(rnd() - 0.5, 1, rnd() - 0.5).normalize(), rnd() * Math.PI * 2);
    m.compose(p.clone().setY(p.y + size * 0.12), q, new Vector3(size * (0.8 + rnd() * 0.5), size, size * (0.8 + rnd() * 0.5)));
    mesh.setMatrixAt(i, m);
    // Même lumière que le fond : elle perd son rouge avec la profondeur.
    const d = Math.max(0, -p.y);
    const v = 0.75 + rnd() * 0.4;
    mesh.setColorAt(i, color.setRGB(v * Math.exp(-d * 0.012), v * Math.exp(-d * 0.005), v * Math.exp(-d * 0.003), SRGBColorSpace));
  });
  mesh.frustumCulled = false;
  return mesh;
}

/** Libère un maillage d'instances (géométrie, matériau et sa texture). */
export function disposeMesh(mesh: InstancedMesh | null) {
  if (!mesh) return;
  mesh.geometry.dispose();
  const mat = mesh.material as Material & { map?: { dispose(): void } | null };
  mat.map?.dispose();
  mat.dispose();
}

/* ---------- Branchement dans la scène (hors des composants : three.js vit de mutations) ---------- */

export function bindTerrain(seabed: ShaderMaterial, habitat: DataTexture, heights: DataTexture, half: number, size: number) {
  seabed.uniforms.uHabitat!.value = habitat;
  seabed.uniforms.uHeight!.value = heights;
  seabed.uniforms.uCell!.value = 1 / (size - 1);
  seabed.uniforms.uHalf!.value = half;
}

/** Immersion : le voile d'eau de three.js (pour les gorgones et les blocs) et le fond peint en mode plongée. */
export function setDiveMode(scene: Scene, seabed: ShaderMaterial, dive: boolean) {
  scene.fog = dive ? new FogExp2(0x000000, WATER_DENSITY) : null;
  seabed.uniforms.uDive!.value = dive ? 1 : 0;
  return () => {
    scene.fog = null;
  };
}

const water = new Color();

/** À chaque image : le temps, la position de la caméra et la couleur de l'eau à sa profondeur. */
export function tickWater(
  m: { seabed: ShaderMaterial; dome: ShaderMaterial; surface: ShaderMaterial; snow: ShaderMaterial; meadow: ShaderMaterial[]; dome3d: Object3D | null; snow3d: Object3D | null; fog: Fog | FogExp2 | null },
  cam: Vector3,
  t: number,
  pixelHeight: number,
  dive: boolean,
) {
  m.seabed.uniforms.uTime!.value = t;
  m.seabed.uniforms.uCam!.value.copy(cam);
  if (!dive) return;
  const depth = Math.max(0, -cam.y);
  // Au-dessus de l'eau, le voile devient celui de l'air : clair et très léger.
  const above = cam.y > 0.02;
  if (above) water.setRGB(0.86, 0.93, 0.96);
  else waterColor(depth, water);
  const density = above ? 0.002 : WATER_DENSITY;
  for (const x of [m.seabed, m.surface, ...m.meadow]) x.uniforms.uFogDensity!.value = density;
  m.dome.uniforms.uAbove!.value = above ? 1 : 0;
  if (m.snow3d) m.snow3d.visible = !above;
  if (m.fog instanceof FogExp2) m.fog.density = density;
  m.seabed.uniforms.uFogColor!.value.copy(water);
  for (const x of [m.dome, m.surface, ...m.meadow]) x.uniforms.uFogColor?.value.copy(water);
  for (const x of [m.dome, m.surface, m.snow, ...m.meadow]) if (x.uniforms.uTime) x.uniforms.uTime.value = t;
  for (const x of [m.surface, m.snow, ...m.meadow]) x.uniforms.uCam?.value.copy(cam);
  m.dome.uniforms.uCamDepth!.value = depth;
  m.snow.uniforms.uScale!.value = (pixelHeight / 2) * 0.12;
  if (m.fog) {
    if (above) m.fog.color.setRGB(0.86, 0.93, 0.96, SRGBColorSpace);
    else waterColor(depth, m.fog.color, true);
  }
  m.dome3d?.position.copy(cam);
}

/* ---------- Cotes des isobathes en immersion ---------- */

/**
 * Des points sur chaque isobathe de `step` mètres, espacés d'au moins `gap` mètres sur une même
 * courbe (et de 10 m de toute autre cote), en coordonnées du site (x est, y nord).
 */
export function contourLabelSpots(t: Terrain, step = 5, gap = 45, max = 400): { depth: number; x: number; y: number; z: number }[] {
  const half = ((t.size - 1) * t.spacing) / 2;
  const spots: { depth: number; x: number; y: number; z: number }[] = [];
  const stride = 2;
  const far = (x: number, y: number, depth: number) =>
    spots.every((s) => {
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      return d2 > (s.depth === depth ? gap * gap : 100);
    });
  for (let row = 0; row + stride < t.size && spots.length < max; row += stride) {
    for (let col = 0; col + stride < t.size && spots.length < max; col += stride) {
      const h0 = t.heights[row * t.size + col]!;
      // Vers l'est puis vers le sud : les courbes de toutes orientations sont croisées.
      for (const [dr, dc] of [[0, stride], [stride, 0]] as const) {
        const h1 = t.heights[(row + dr) * t.size + col + dc]!;
        if (Number.isNaN(h0) || Number.isNaN(h1) || Math.max(h0, h1) >= 0) continue;
        const lo = Math.min(h0, h1);
        const hi = Math.max(h0, h1);
        for (let level = Math.ceil(lo / step) * step; level < hi; level += step) {
          if (level >= 0) continue;
          const k = (level - h0) / (h1 - h0);
          const x = (col + k * dc) * t.spacing - half;
          const y = half - (row + k * dr) * t.spacing;
          if (far(x, y, -level)) spots.push({ depth: -level, x, y, z: level });
        }
      }
    }
  }
  return spots;
}

function labelTexture(text: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = '700 64px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 12;
  ctx.strokeStyle = 'rgba(1, 35, 98, 0.85)';
  ctx.strokeText(text, 128, 50);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 128, 50);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** Les cotes (« 20 m ») posées sur les isobathes blanches du fond, un peu au-dessus de la ligne. */
export function contourLabels(t: Terrain): Group {
  const group = new Group();
  const materials = new Map<number, SpriteMaterial>();
  for (const s of contourLabelSpots(t)) {
    let mat = materials.get(s.depth);
    if (!mat) {
      mat = new SpriteMaterial({ map: labelTexture(`${s.depth} m`), transparent: true, depthWrite: false, fog: true });
      materials.set(s.depth, mat);
    }
    const sprite = new Sprite(mat);
    sprite.position.set(s.x, s.z + 1.1, -s.y);
    sprite.scale.set(3.2, 1.2, 1);
    group.add(sprite);
  }
  return group;
}

export function disposeLabels(group: Group) {
  const seen = new Set<SpriteMaterial>();
  group.traverse((o) => {
    if (o instanceof Sprite && !seen.has(o.material)) {
      seen.add(o.material);
      o.material.map?.dispose();
      o.material.dispose();
    }
  });
}
