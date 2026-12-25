import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'public', 'icons');
await mkdir(outDir, { recursive: true });

function logoSvg({ maskable = false } = {}) {
  const scale = maskable ? 0.82 : 1;
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#143d33"/>
      <stop offset="0.55" stop-color="#1f5a4a"/>
      <stop offset="1" stop-color="#2f7561"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.78" cy="0.16" r="0.7">
      <stop offset="0" stop-color="#f3c98b" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#f3c98b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="pageLeft" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffaf0"/>
      <stop offset="1" stop-color="#eadfc8"/>
    </linearGradient>
    <linearGradient id="pageRight" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffdf7"/>
      <stop offset="1" stop-color="#f3e8d2"/>
    </linearGradient>
    <linearGradient id="ribbon" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f0b46c"/>
      <stop offset="1" stop-color="#d4873e"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#071c16" flood-opacity="0.38"/>
    </filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
  <circle cx="92" cy="420" r="170" fill="#0d2c25" opacity="0.28"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" filter="url(#shadow)">
    <path d="M256 191 C214 164 166 154 121 160 L121 351 C166 345 214 355 256 382 Z" fill="url(#pageLeft)"/>
    <path d="M256 191 C298 164 346 154 391 160 L391 351 C346 345 298 355 256 382 Z" fill="url(#pageRight)"/>
    <path d="M256 191 L256 382" stroke="#143d33" stroke-opacity="0.38" stroke-width="7" stroke-linecap="round"/>
    <path d="M156 210 C181 207 204 212 225 223" fill="none" stroke="#1f5a4a" stroke-opacity="0.38" stroke-width="8" stroke-linecap="round"/>
    <path d="M156 244 C181 241 204 246 225 257" fill="none" stroke="#1f5a4a" stroke-opacity="0.28" stroke-width="8" stroke-linecap="round"/>
    <path d="M287 223 C308 212 331 207 356 210" fill="none" stroke="#1f5a4a" stroke-opacity="0.38" stroke-width="8" stroke-linecap="round"/>
    <path d="M287 257 C308 246 331 241 356 244" fill="none" stroke="#1f5a4a" stroke-opacity="0.28" stroke-width="8" stroke-linecap="round"/>
    <path d="M320 158 L356 155 L356 250 L338 234 L320 247 Z" fill="url(#ribbon)"/>
  </g>
</svg>`;
}

const svg = logoSvg();
await writeFile(path.join(outDir, 'favicon.svg'), svg, 'utf8');

const targets = [
  { name: 'icon-192.png', size: 192, svg },
  { name: 'icon-512.png', size: 512, svg },
  { name: 'icon-maskable-512.png', size: 512, svg: logoSvg({ maskable: true }) },
  { name: 'apple-touch-icon.png', size: 180, svg },
  { name: 'favicon-32.png', size: 32, svg },
];

for (const target of targets) {
  await sharp(Buffer.from(target.svg)).resize(target.size, target.size).png().toFile(path.join(outDir, target.name));
  console.log(`gerado icons/${target.name}`);
}
