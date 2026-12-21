import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Les jetons de rôle sont lus dans la feuille de style elle-même : changer une couleur
// qui casse un contraste fait échouer ce test, sans copie des valeurs à tenir à jour.
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');
const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
const tokens = new Map([...root.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], (m[2] ?? '').trim()]));

type Rgba = [number, number, number, number];

function parse(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+)(%?))?\s*\)$/.exec(value);
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1);
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a];
  }
  throw new Error(`couleur illisible : ${value}`);
}

function token(name: string): Rgba {
  const value = tokens.get(name);
  if (!value) throw new Error(`jeton --${name} absent de :root (src/index.css)`);
  return parse(value);
}

function over(top: Rgba, below: Rgba): Rgba {
  const a = top[3];
  const mix = (t: number, b: number) => t * a + b * (1 - a);
  return [mix(top[0], below[0]), mix(top[1], below[1]), mix(top[2], below[2]), 1];
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// Pire cas pour du texte clair : le haut du dégradé d'eau sous un faisceau de lumière,
// le point le plus clair du fond.
const lightest = over(token('beam'), token('water-top'));

// Fond d'un rôle tel qu'il se voit, composé sur le point le plus clair. canvas est le fond
// de page : peint en dégradé, sa valeur pleine n'est qu'un repli, on prend donc l'eau elle-même.
const composited = (name: string) => (name === 'canvas' ? lightest : over(token(name), lightest));

function assertContrast(fg: string, bg: string, min: number) {
  const back = composited(bg);
  const got = ratio(over(token(fg), back), back);
  assert.ok(got >= min, `${fg} sur ${bg} : ${got.toFixed(2)}:1, il faut ${min}:1`);
}

const text: [string, string][] = [
  ...['ink', 'muted'].flatMap((fg) => ['canvas', 'surface', 'raised', 'tint'].map((bg): [string, string] => [fg, bg])),
  ...['ok', 'warn', 'danger'].flatMap((fg) => ['surface', 'raised'].map((bg): [string, string] => [fg, bg])),
  ['on-fill', 'fill'],
  ['on-accent', 'accent'],
  ['brand', 'surface'],
  ['on-bar', 'bar'],
  ['on-band', 'band'],
  ['ink', 'sheet'],
  ['muted', 'sheet'],
];

for (const [fg, bg] of text) {
  test(`contraste texte ≥ 4,5:1 : ${fg} sur ${bg}`, () => assertContrast(fg, bg, 4.5));
}

const shapes: [string, string][] = [
  ['field-border', 'field'],
  ['field-border', 'surface'],
  ['focus', 'canvas'],
];

for (const [fg, bg] of shapes) {
  test(`contraste de contour ≥ 3:1 : ${fg} sur ${bg}`, () => assertContrast(fg, bg, 3));
}

// Impression : les rôles repassent en clair, le papier est blanc.
const printRoot = /@media print\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
const printTokens = new Map([...printRoot.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], (m[2] ?? '').trim()]));
const paper = parse('#ffffff');

for (const fg of ['ink', 'muted', 'brand', 'ok', 'warn', 'danger']) {
  test(`impression, contraste texte ≥ 4,5:1 : ${fg} sur papier`, () => {
    const value = printTokens.get(fg);
    assert.ok(value, `jeton --${fg} absent du bloc d'impression (src/index.css)`);
    const got = ratio(over(parse(value), paper), paper);
    assert.ok(got >= 4.5, `${fg} à l'impression : ${got.toFixed(2)}:1, il faut 4.5:1`);
  });
}
