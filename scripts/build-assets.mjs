#!/usr/bin/env node
/**
 * CloutChaser (Viral Vic — Victoria <-> Victor) Multi-Theme Visual Brand Asset Generator
 * (`scripts/build-assets.mjs`)
 *
 * Pure zero-dependency Node.js generator using ONLY built-in Node modules and `lib/fs-safe.js`.
 * Deterministically emits 36 brand assets across both alter-egos (`victoria` default + `victor`)
 * and both themes of CloutChaser's Multi-Theme / Platform-Adaptive posture:
 *   - Daylight Studio Light (Studio Ivory `#FAF8F5`)
 *   - Native Dark Feed Dark (Native Dark `#0B0E1A`)
 * Harmonized with the Crew Universe Didot `C✦` / `Crew✦` house typography system and
 * Viral Vic accents: Editorial Rose-Crimson `#E11D48` and Broadcast Violet `#8B5CF6`.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  writeAtomicNoFollow,
} = require('../lib/fs-safe.js');

function resolveScriptPath() {
  let p = decodeURIComponent(new URL(import.meta.url).pathname);
  if (process.platform === 'win32' && /^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return path.resolve(p);
}

const SCRIPT_PATH = resolveScriptPath();
const ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..');
const CANVAS = 1024;

// ---------------------------------------------------------------------------
// 1. Multi-Theme / Platform-Adaptive Palettes (Daylight Studio + Native Dark Feed)
// ---------------------------------------------------------------------------

export const PALETTES = {
  victoriaLight: {
    id: 'victoria-light',
    theme: 'light',
    alterEgo: 'victoria',
    displayName: 'VIRAL VIC · VICTORIA',
    shortTag: 'VICTORIA',
    subtitle: 'VIRAL VIC (VICTORIA) · DAYLIGHT STUDIO',
    bg0: '#FAF8F5',
    bg1: '#F3ECE6',
    surface: '#FFFFFF',
    border: '#E4D9D2',
    ink: '#141118',
    inkMuted: '#5C5266',
    primary: '#E11D48',   // Editorial Rose-Crimson
    secondary: '#8B5CF6', // Broadcast Violet
    star: '#E11D48',
    softBg: '#FFE4E8',
    capBg: '#141118',
    capFg: '#FAF8F5',
    skin: '#F3C9B2',
    hair: '#221426',
    garment: '#E11D48',
    lapel: '#8B5CF6',
    glowAlpha: 0.30,
  },
  victoriaDark: {
    id: 'victoria-dark',
    theme: 'dark',
    alterEgo: 'victoria',
    displayName: 'VIRAL VIC · VICTORIA',
    shortTag: 'VICTORIA',
    subtitle: 'VIRAL VIC (VICTORIA) · NATIVE DARK FEED',
    bg0: '#111629',
    bg1: '#0B0E1A',
    surface: '#14192E',
    border: '#2A3150',
    ink: '#FAF8F5',
    inkMuted: '#A7B0CA',
    primary: '#E11D48',
    secondary: '#8B5CF6',
    star: '#FB7185',
    softBg: '#2A1424',
    capBg: '#E11D48',
    capFg: '#FAF8F5',
    skin: '#E8BC9F',
    hair: '#1A1128',
    garment: '#E11D48',
    lapel: '#A78BFA',
    glowAlpha: 0.46,
  },
  victorLight: {
    id: 'victor-light',
    theme: 'light',
    alterEgo: 'victor',
    displayName: 'VIRAL VIC · VICTOR',
    shortTag: 'VICTOR',
    subtitle: 'VIRAL VIC (VICTOR) · DAYLIGHT STUDIO',
    bg0: '#FAF8F5',
    bg1: '#EEEBF8',
    surface: '#FFFFFF',
    border: '#DDD6EE',
    ink: '#12121D',
    inkMuted: '#53516E',
    primary: '#8B5CF6',   // Broadcast Violet primary for Victor
    secondary: '#E11D48', // Editorial Rose-Crimson secondary accent
    star: '#8B5CF6',
    softBg: '#EDE9FE',
    capBg: '#12121D',
    capFg: '#FAF8F5',
    skin: '#E6B89C',
    hair: '#1B182A',
    garment: '#231D3A',
    lapel: '#8B5CF6',
    glowAlpha: 0.28,
  },
  victorDark: {
    id: 'victor-dark',
    theme: 'dark',
    alterEgo: 'victor',
    displayName: 'VIRAL VIC · VICTOR',
    shortTag: 'VICTOR',
    subtitle: 'VIRAL VIC (VICTOR) · NATIVE DARK FEED',
    bg0: '#13162B',
    bg1: '#0B0E1A',
    surface: '#161B33',
    border: '#2E345A',
    ink: '#FAF8F5',
    inkMuted: '#A8B1CE',
    primary: '#8B5CF6',
    secondary: '#E11D48',
    star: '#A78BFA',
    softBg: '#22193F',
    capBg: '#8B5CF6',
    capFg: '#FAF8F5',
    skin: '#DDA98B',
    hair: '#151225',
    garment: '#1F1A36',
    lapel: '#E11D48',
    glowAlpha: 0.46,
  },
};

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function hexToRgba(hex, alpha = 255) {
  const [r, g, b] = hexToRgb(hex);
  return [r, g, b, alpha];
}

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// ---------------------------------------------------------------------------
// 2. Canonical Didot C✦ + Viral Vic Broadcast Wave Geometry (1024x1024)
// ---------------------------------------------------------------------------

function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return [
    mt2 * mt * p0[0] + 3 * mt2 * t * p1[0] + 3 * mt * t2 * p2[0] + t2 * t * p3[0],
    mt2 * mt * p0[1] + 3 * mt2 * t * p1[1] + 3 * mt * t2 * p2[1] + t2 * t * p3[1],
  ];
}

function sampleCubicSegments(segments, stepsPerSeg = 18) {
  const pts = [];
  for (let s = 0; s < segments.length; s++) {
    const [p0, p1, p2, p3] = segments[s];
    const start = s === 0 ? 0 : 1;
    for (let i = start; i <= stepsPerSeg; i++) {
      pts.push(evalCubic(p0, p1, p2, p3, i / stepsPerSeg));
    }
  }
  return pts;
}

function buildNorthStarPolygon(cx, cy, boxSize) {
  const scale = boxSize / 24;
  const tx = cx - 12 * scale;
  const ty = cy - 12 * scale;
  const pt = (x, y) => [tx + x * scale, ty + y * scale];
  return sampleCubicSegments(
    [
      [pt(12, 1), pt(13.5, 8.5), pt(15.5, 10.5), pt(21.5, 12)],
      [pt(21.5, 12), pt(15.5, 13.5), pt(13.5, 15.5), pt(12, 23)],
      [pt(12, 23), pt(10.5, 15.5), pt(8.5, 13.5), pt(2.5, 12)],
      [pt(2.5, 12), pt(8.5, 10.5), pt(10.5, 8.5), pt(12, 1)],
    ],
    18
  );
}

function buildDidotCPolygon(opticalSmall = false) {
  const cxOut = 480;
  const cyOut = 512;
  const rxOut = 274;
  const ryOut = 304;

  const cxIn = opticalSmall ? 538 : 526;
  const cyIn = 512;
  const rxIn = opticalSmall ? 180 : 196;
  const ryIn = opticalSmall ? 244 : 268;

  const pts = [];
  const serifRightX = 704;
  const serifLeftX = opticalSmall ? 674 : 686;
  const serifTopY = 216;
  const serifBottomY = opticalSmall ? 404 : 392;

  const startOuter = (-52 * Math.PI) / 180;
  const endOuter = (-304 * Math.PI) / 180;
  const outerSteps = 136;

  pts.push([serifRightX, serifBottomY]);
  pts.push([serifRightX, serifTopY]);
  pts.push([serifLeftX, serifTopY]);

  const pOuterStart = [
    cxOut + rxOut * Math.cos(startOuter),
    cyOut + ryOut * Math.sin(startOuter),
  ];
  const joinTop = sampleCubicSegments(
    [[[serifLeftX, serifTopY], [680, 248], [666, 262], pOuterStart]],
    12
  );
  for (let i = 1; i < joinTop.length; i++) pts.push(joinTop[i]);

  for (let i = 1; i <= outerSteps; i++) {
    const a = startOuter + (endOuter - startOuter) * (i / outerSteps);
    pts.push([cxOut + rxOut * Math.cos(a), cyOut + ryOut * Math.sin(a)]);
  }

  const endInner = (-300 * Math.PI) / 180;
  const startInner = (-44 * Math.PI) / 180;
  const pOuterEnd = pts[pts.length - 1];
  const pInnerStart = [
    cxIn + rxIn * Math.cos(endInner),
    cyIn + ryIn * Math.sin(endInner),
  ];
  const lowerTerm = sampleCubicSegments(
    [[pOuterEnd, [pOuterEnd[0] + 6, pOuterEnd[1] - 10], [pInnerStart[0] + 5, pInnerStart[1] + 5], pInnerStart]],
    8
  );
  for (let i = 1; i < lowerTerm.length; i++) pts.push(lowerTerm[i]);

  const innerSteps = 124;
  for (let i = 1; i <= innerSteps; i++) {
    const a = endInner + (startInner - endInner) * (i / innerSteps);
    pts.push([cxIn + rxIn * Math.cos(a), cyIn + ryIn * Math.sin(a)]);
  }

  const pInnerEnd = pts[pts.length - 1];
  const serifFillet = sampleCubicSegments(
    [[pInnerEnd, [682, 346], [696, 370], [serifRightX, serifBottomY]]],
    12
  );
  for (let i = 1; i < serifFillet.length; i++) pts.push(serifFillet[i]);

  return pts;
}

/**
 * Viral Vic Megaphone / Signal Bolt nestled cleanly inside the Didot C counter.
 * Victoria uses a crisp ascending broadcast horn; Victor uses an angular twin-wave chevron.
 */
function buildBroadcastHornPolygon(alterEgo = 'victoria') {
  if (alterEgo === 'victor') {
    return [
      [446, 540],
      [626, 424],
      [626, 514],
      [536, 560],
      [626, 600],
      [626, 650],
      [446, 580],
    ];
  }
  return [
    [442, 548],
    [624, 412],
    [640, 616],
    [452, 594],
  ];
}

function polygonToSvgPath(pts) {
  if (pts.length === 0) return '';
  const parts = [`M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`];
  for (let i = 1; i < pts.length; i++) {
    parts.push(`L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// 3. Anti-Aliased Polygon Scanline + SDF Rasterizers (Pure Node)
// ---------------------------------------------------------------------------

function squircleMetric(x, y, halfSize, exponent = 4.6) {
  const dx = Math.abs(x - CANVAS / 2) / halfSize;
  const dy = Math.abs(y - CANVAS / 2) / halfSize;
  return Math.pow(dx, exponent) + Math.pow(dy, exponent);
}

function computePolygonCoverage(poly, size) {
  const cov = new Float32Array(size * size);
  const scale = CANVAS / size;
  const sub = 4;
  const invSub2 = 1 / (sub * sub);
  const n = poly.length;

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const py = poly[i][1];
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const rowStart = Math.max(0, Math.floor(minY / scale) - 1);
  const rowEnd = Math.min(size - 1, Math.ceil(maxY / scale) + 1);

  const xs = [];
  for (let py = rowStart; py <= rowEnd; py++) {
    const rowOffset = py * size;
    for (let sy = 0; sy < sub; sy++) {
      const y = (py + (sy + 0.5) / sub) * scale;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const y0 = poly[j][1];
        const y1 = poly[i][1];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          const t = (y - y0) / (y1 - y0);
          xs.push(poly[j][0] + t * (poly[i][0] - poly[j][0]));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);

      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xStartPx = xs[k] / scale;
        const xEndPx = xs[k + 1] / scale;
        const ix0 = Math.max(0, Math.floor(xStartPx));
        const ix1 = Math.min(size - 1, Math.floor(xEndPx));
        for (let px = ix0; px <= ix1; px++) {
          const left = Math.max(px, xStartPx);
          const right = Math.min(px + 1, xEndPx);
          if (right > left) {
            cov[rowOffset + px] += (right - left) * (1 / sub);
          }
        }
      }
    }
    for (let px = 0; px < size; px++) {
      const idx = rowOffset + px;
      if (cov[idx] > 1) cov[idx] = 1;
      if (cov[idx] < invSub2 * 0.01) cov[idx] = 0;
    }
  }
  return cov;
}

function blendPixel(buf, width, x, y, color, coverage) {
  if (coverage <= 0.001) return;
  const idx = (y * width + x) * 4;
  const sa = (color[3] / 255) * clamp01(coverage);
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0.0001) return;
  const invOutA = 1 / outA;
  buf[idx] = clampByte((color[0] * sa + buf[idx] * da * (1 - sa)) * invOutA);
  buf[idx + 1] = clampByte((color[1] * sa + buf[idx + 1] * da * (1 - sa)) * invOutA);
  buf[idx + 2] = clampByte((color[2] * sa + buf[idx + 2] * da * (1 - sa)) * invOutA);
  buf[idx + 3] = clampByte(outA * 255);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function sdFourPointStar(px, py, cx, cy, outerR, pinch = 0.44) {
  const x = Math.abs(px - cx) / outerR;
  const y = Math.abs(py - cy) / outerR;
  return (Math.pow(x, pinch) + Math.pow(y, pinch) - 1.0) * outerR * 0.52;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay || 1));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function paintShape(buf, width, height, bounds, color, sdfFn) {
  const minX = Math.max(0, Math.floor(bounds.minX));
  const maxX = Math.min(width - 1, Math.ceil(bounds.maxX));
  const minY = Math.max(0, Math.floor(bounds.minY));
  const maxY = Math.min(height - 1, Math.ceil(bounds.maxY));
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const d = sdfFn(x + 0.5, py);
      if (d < 0.75) {
        blendPixel(buf, width, x, y, color, clamp01(0.5 - d));
      }
    }
  }
}

function renderMarkRgba(size, palette, cPoly, hornPoly, starPoly, starCenter, enableGlow = true) {
  const rgba = new Uint8Array(size * size * 4);
  const cCov = computePolygonCoverage(cPoly, size);
  const hornCov = computePolygonCoverage(hornPoly, size);
  const starCov = computePolygonCoverage(starPoly, size);

  const halfSquircle = 466;
  const innerRimHalf = 454;
  const scale = CANVAS / size;
  const aaWidth = Math.max(0.016, (2.2 * scale) / halfSquircle);

  const [bg0R, bg0G, bg0B] = hexToRgb(palette.bg0);
  const [bg1R, bg1G, bg1B] = hexToRgb(palette.bg1);
  const [rimR, rimG, rimB] = hexToRgb(palette.border);
  const [inkR, inkG, inkB] = hexToRgb(palette.ink);
  const [priR, priG, priB] = hexToRgb(palette.primary);
  const [secR, secG, secB] = hexToRgb(palette.secondary);
  const [stR, stG, stB] = hexToRgb(palette.star);

  for (let py = 0; py < size; py++) {
    const cy = (py + 0.5) * scale;
    const rowOff = py * size;
    for (let px = 0; px < size; px++) {
      const cx = (px + 0.5) * scale;
      const idx = rowOff + px;

      const m = squircleMetric(cx, cy, halfSquircle);
      const sqAlpha = Math.max(0, Math.min(1, (1 + aaWidth - m) / (2 * aaWidth)));
      if (sqAlpha <= 0) continue;

      const gradT = clamp01((cx * 0.4226 + cy * 0.9063 - 140) / 1080);
      let r = bg0R * (1 - gradT) + bg1R * gradT;
      let g = bg0G * (1 - gradT) + bg1G * gradT;
      let b = bg0B * (1 - gradT) + bg1B * gradT;

      // Dual subtle broadcast corner aura (Rose-Crimson + Broadcast Violet)
      if (enableGlow) {
        const d1 = Math.hypot(cx - 260, cy - 260);
        if (d1 < 340) {
          const t1 = 1 - d1 / 340;
          const a1 = t1 * t1 * 0.14;
          r = r * (1 - a1) + priR * a1;
          g = g * (1 - a1) + priG * a1;
          b = b * (1 - a1) + priB * a1;
        }
        const d2 = Math.hypot(cx - starCenter[0], cy - starCenter[1]);
        if (d2 < 200) {
          const t2 = 1 - d2 / 200;
          const a2 = t2 * t2 * t2 * palette.glowAlpha;
          r = r * (1 - a2) + secR * a2;
          g = g * (1 - a2) + secG * a2;
          b = b * (1 - a2) + secB * a2;
        }
      }

      // Inner studio rim
      const mInner = squircleMetric(cx, cy, innerRimHalf);
      if (mInner >= 1 - aaWidth && m <= 1 + aaWidth) {
        const rimAlpha = 0.55 * Math.min(1, (mInner - (1 - aaWidth)) / (aaWidth * 1.4));
        if (rimAlpha > 0) {
          r = r * (1 - rimAlpha) + rimR * rimAlpha;
          g = g * (1 - rimAlpha) + rimG * rimAlpha;
          b = b * (1 - rimAlpha) + rimB * rimAlpha;
        }
      }

      // Broadcast pulse arcs behind horn inside the Didot C counter
      const arcDist = Math.hypot(cx - 560, cy - 512);
      const arcAngle = Math.atan2(cy - 512, cx - 560);
      if (arcAngle > -0.82 && arcAngle < 0.82) {
        for (const radius of [126, 178]) {
          const dRing = Math.abs(arcDist - radius);
          if (dRing < 13) {
            const w = clamp01(1 - dRing / 13) * 0.72;
            r = r * (1 - w) + secR * w;
            g = g * (1 - w) + secG * w;
            b = b * (1 - w) + secB * w;
          }
        }
      }

      // Viral Vic Broadcast Horn / Signal Chevron
      const ha = hornCov[idx];
      if (ha > 0) {
        const blend = ha * 0.94;
        r = r * (1 - blend) + priR * blend;
        g = g * (1 - blend) + priG * blend;
        b = b * (1 - blend) + priB * blend;
      }

      // Didot C architectural spine
      const ca = cCov[idx];
      if (ca > 0) {
        r = r * (1 - ca) + inkR * ca;
        g = g * (1 - ca) + inkG * ca;
        b = b * (1 - ca) + inkB * ca;
      }

      // Polaris 4-point North Star ✦
      const sa = starCov[idx];
      if (sa > 0) {
        r = r * (1 - sa) + stR * sa;
        g = g * (1 - sa) + stG * sa;
        b = b * (1 - sa) + stB * sa;
      }

      const out = idx * 4;
      rgba[out] = clampByte(r);
      rgba[out + 1] = clampByte(g);
      rgba[out + 2] = clampByte(b);
      rgba[out + 3] = clampByte(sqAlpha * 255);
    }
  }
  return rgba;
}

function renderPortraitRgba(size, palette) {
  const buf = new Uint8Array(size * size * 4);
  const full = { minX: 0, maxX: size - 1, minY: 0, maxY: size - 1 };
  const cx = size * 0.5;
  const cy = size * 0.5;

  const cBg0 = hexToRgba(palette.bg0);
  const cBg1 = hexToRgba(palette.bg1);
  const cSurface = hexToRgba(palette.surface);
  const cBorder = hexToRgba(palette.border);
  const cPrimary = hexToRgba(palette.primary);
  const cSecondary = hexToRgba(palette.secondary);
  const cStar = hexToRgba(palette.star);
  const cHair = hexToRgba(palette.hair);
  const cSkin = hexToRgba(palette.skin);
  const cGarment = hexToRgba(palette.garment);
  const cLapel = hexToRgba(palette.lapel);
  const cInk = hexToRgba(palette.ink);

  // Rounded studio portrait card with subtle vertical gradient
  const hw = size * 0.46;
  const cornerR = size * 0.14;
  for (let y = 0; y < size; y++) {
    const t = y / Math.max(1, size - 1);
    const col = [
      clampByte(cBg0[0] * (1 - t) + cBg1[0] * t),
      clampByte(cBg0[1] * (1 - t) + cBg1[1] * t),
      clampByte(cBg0[2] * (1 - t) + cBg1[2] * t),
      255,
    ];
    for (let x = 0; x < size; x++) {
      const d = sdRoundedRect(x + 0.5, y + 0.5, cx, cy, hw, hw, cornerR);
      if (d < 0.75) {
        blendPixel(buf, size, x, y, col, clamp01(0.5 - d));
      }
    }
  }

  // Soft studio backdrop halo ring
  paintShape(buf, size, size, full, hexToRgba(palette.primary, 36), (px, py) => Math.hypot(px - cx, py - cy * 0.92) - size * 0.34);
  paintShape(buf, size, size, full, cSurface, (px, py) => Math.hypot(px - cx, py - cy * 0.96) - size * 0.31);
  paintShape(buf, size, size, full, cPrimary, (px, py) => Math.abs(Math.hypot(px - cx, py - cy * 0.96) - size * 0.325) - size * 0.009);
  paintShape(buf, size, size, full, cSecondary, (px, py) => Math.abs(Math.hypot(px - cx, py - cy * 0.96) - size * 0.352) - size * 0.005);

  const isVictoria = palette.alterEgo === 'victoria';

  // Studio portrait bust clipped inside circular portrait aperture
  const clipRadius = size * 0.308;
  const clipCy = cy * 0.96;
  const inAperture = (px, py, d) => Math.max(d, Math.hypot(px - cx, py - clipCy) - clipRadius);

  // Back hair silhouette (Victoria sweeping wave vs Victor cropped angular fade)
  if (isVictoria) {
    paintShape(buf, size, size, full, cHair, (px, py) =>
      inAperture(px, py, sdRoundedRect(px, py, cx, cy * 0.90, size * 0.145, size * 0.165, size * 0.11))
    );
  } else {
    paintShape(buf, size, size, full, cHair, (px, py) =>
      inAperture(px, py, sdRoundedRect(px, py, cx, cy * 0.76, size * 0.125, size * 0.085, size * 0.06))
    );
  }

  // Shoulders / Editorial blazer
  paintShape(buf, size, size, full, cGarment, (px, py) =>
    inAperture(px, py, sdRoundedRect(px, py, cx, cy * 1.24, size * 0.25, size * 0.14, size * 0.10))
  );

  // Accent lapel stripe
  paintShape(buf, size, size, full, cLapel, (px, py) =>
    inAperture(px, py, sdSegment(px, py, cx - size * 0.08, cy * 1.07, cx, cy * 1.23) - size * 0.018)
  );
  paintShape(buf, size, size, full, cLapel, (px, py) =>
    inAperture(px, py, sdSegment(px, py, cx + size * 0.08, cy * 1.07, cx, cy * 1.23) - size * 0.018)
  );

  // Neck
  paintShape(buf, size, size, full, cSkin, (px, py) =>
    inAperture(px, py, sdRoundedRect(px, py, cx, cy * 1.04, size * 0.042, size * 0.06, size * 0.02))
  );

  // Head
  paintShape(buf, size, size, full, cSkin, (px, py) =>
    inAperture(px, py, Math.hypot((px - cx) * 1.08, (py - cy * 0.85) * 0.94) - size * 0.105)
  );

  // Hair crown / bangs
  if (isVictoria) {
    paintShape(buf, size, size, full, cHair, (px, py) =>
      inAperture(px, py, Math.hypot((px - (cx - size * 0.02)) * 0.95, (py - cy * 0.74) * 1.35) - size * 0.10)
    );
  } else {
    paintShape(buf, size, size, full, cHair, (px, py) =>
      inAperture(px, py, sdRoundedRect(px, py, cx, cy * 0.72, size * 0.105, size * 0.045, size * 0.03))
    );
  }

  // Editorial frames / glasses & confident smile cue
  paintShape(buf, size, size, full, cInk, (px, py) =>
    inAperture(px, py, Math.abs(Math.hypot(px - (cx - size * 0.036), py - cy * 0.86) - size * 0.024) - size * 0.005)
  );
  paintShape(buf, size, size, full, cInk, (px, py) =>
    inAperture(px, py, Math.abs(Math.hypot(px - (cx + size * 0.036), py - cy * 0.86) - size * 0.024) - size * 0.005)
  );
  paintShape(buf, size, size, full, cInk, (px, py) =>
    inAperture(px, py, sdSegment(px, py, cx - size * 0.012, cy * 0.86, cx + size * 0.012, cy * 0.86) - size * 0.004)
  );
  paintShape(buf, size, size, full, cPrimary, (px, py) =>
    inAperture(px, py, sdSegment(px, py, cx - size * 0.028, cy * 0.935, cx + size * 0.028, cy * 0.930) - size * 0.005)
  );

  // Corner Crew North Star ✦ beacon (top-right) & broadcast signal arcs (bottom-left)
  paintShape(buf, size, size, full, cStar, (px, py) => sdFourPointStar(px, py, size * 0.80, size * 0.20, size * 0.09, 0.44));
  paintShape(buf, size, size, full, cSecondary, (px, py) => {
    const dist = Math.hypot(px - size * 0.18, py - size * 0.82);
    const r1 = Math.abs(dist - size * 0.075) - size * 0.007;
    const r2 = Math.abs(dist - size * 0.115) - size * 0.006;
    const clip = sdRoundedRect(px, py, cx, cy, hw - 4, hw - 4, cornerR);
    return Math.max(clip, Math.min(r1, r2));
  });

  // Outer frame border
  paintShape(buf, size, size, full, cBorder, (px, py) => {
    const d = sdRoundedRect(px, py, cx, cy, hw, hw, cornerR);
    return Math.abs(d) - Math.max(1.5, size * 0.008);
  });

  return buf;
}

function renderBadgeRgba(width, height, palette) {
  const buf = new Uint8Array(width * height * 4);
  const full = { minX: 0, maxX: width - 1, minY: 0, maxY: height - 1 };
  const cSurface = hexToRgba(palette.surface);
  const cCapBg = hexToRgba(palette.capBg);
  const cBorder = hexToRgba(palette.border);
  const cPrimary = hexToRgba(palette.primary);
  const cSecondary = hexToRgba(palette.secondary);
  const cStar = hexToRgba(palette.star);
  const cInk = hexToRgba(palette.ink);
  const cCapFg = hexToRgba(palette.capFg);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const hw = width * 0.5 - 1.5;
  const hh = height * 0.5 - 1.5;
  const r = 9;
  const capW = Math.round(width * 0.34);

  // Full pill base
  paintShape(buf, width, height, full, cSurface, (px, py) => sdRoundedRect(px, py, cx, cy, hw, hh, r));

  // Left cap panel
  paintShape(buf, width, height, full, cCapBg, (px, py) => {
    const pill = sdRoundedRect(px, py, cx, cy, hw, hh, r);
    return Math.max(pill, px - capW);
  });

  // North Star ✦ inside left cap
  paintShape(buf, width, height, full, cStar, (px, py) => sdFourPointStar(px, py, 24, cy, 11, 0.44));

  // Cap structural bar (clean typographic rhythm blocks)
  paintShape(buf, width, height, full, cCapFg, (px, py) => sdRoundedRect(px, py, 108, cy, 60, 4.5, 2.2));

  // Three gate status indicator pills (Human-Voice · Platform-Native · Safe-to-Publish)
  const gateColors = [cPrimary, cSecondary, cInk];
  const startX = capW + 58;
  const stepX = Math.floor((width - capW - 40) / 3);
  for (let i = 0; i < 3; i++) {
    const gx = startX + i * stepX;
    paintShape(buf, width, height, full, gateColors[i], (px, py) => Math.hypot(px - (gx - 34), py - cy) - 5);
    paintShape(buf, width, height, full, cInk, (px, py) => sdRoundedRect(px, py, gx + 14, cy, 34, 4, 2));
  }

  // Outer border
  paintShape(buf, width, height, full, cBorder, (px, py) => Math.abs(sdRoundedRect(px, py, cx, cy, hw, hh, r)) - 1.1);
  return buf;
}

function renderSealRgba(size, palette, cPoly, hornPoly, starPoly) {
  const buf = new Uint8Array(size * size * 4);
  const full = { minX: 0, maxX: size - 1, minY: 0, maxY: size - 1 };
  const cx = size * 0.5;
  const cy = size * 0.5;

  const cBg0 = hexToRgba(palette.bg0);
  const cSurface = hexToRgba(palette.surface);
  const cPrimary = hexToRgba(palette.primary);
  const cSecondary = hexToRgba(palette.secondary);
  const cBorder = hexToRgba(palette.border);
  const cInk = hexToRgba(palette.ink);
  const cStar = hexToRgba(palette.star);

  paintShape(buf, size, size, full, cBg0, (px, py) => Math.hypot(px - cx, py - cy) - size * 0.475);
  paintShape(buf, size, size, full, cSurface, (px, py) => Math.hypot(px - cx, py - cy) - size * 0.41);
  paintShape(buf, size, size, full, cPrimary, (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - size * 0.468) - size * 0.013);
  paintShape(buf, size, size, full, cBorder, (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - size * 0.422) - size * 0.007);

  // 24 perimeter verification dots alternating Rose-Crimson and Broadcast Violet
  for (let i = 0; i < 24; i++) {
    const ang = (i * Math.PI * 2) / 24;
    const dx = cx + Math.cos(ang) * size * 0.445;
    const dy = cy + Math.sin(ang) * size * 0.445;
    const col = i % 2 === 0 ? cPrimary : cSecondary;
    paintShape(buf, size, size, full, col, (px, py) => Math.hypot(px - dx, py - dy) - size * 0.0085);
  }

  // Stamp centered Didot C✦ mark scaled into the inner medallion
  const markSize = Math.round(size * 0.64);
  const markOffset = Math.round((size - markSize) / 2);
  const cCov = computePolygonCoverage(cPoly, markSize);
  const hornCov = computePolygonCoverage(hornPoly, markSize);
  const starCov = computePolygonCoverage(starPoly, markSize);

  for (let my = 0; my < markSize; my++) {
    for (let mx = 0; mx < markSize; mx++) {
      const mIdx = my * markSize + mx;
      const gx = markOffset + mx;
      const gy = markOffset + my;
      if (hornCov[mIdx] > 0) blendPixel(buf, size, gx, gy, cPrimary, hornCov[mIdx] * 0.94);
      if (cCov[mIdx] > 0) blendPixel(buf, size, gx, gy, cInk, cCov[mIdx]);
      if (starCov[mIdx] > 0) blendPixel(buf, size, gx, gy, cStar, starCov[mIdx]);
    }
  }

  return buf;
}

function downsampleRgba(src, srcSize, dstSize) {
  if (srcSize === dstSize) return src;
  const dst = new Uint8Array(dstSize * dstSize * 4);
  const ratio = srcSize / dstSize;

  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = dy * ratio;
    const sy1 = (dy + 1) * ratio;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcSize, Math.ceil(sy1));
    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = dx * ratio;
      const sx1 = (dx + 1) * ratio;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcSize, Math.ceil(sx1));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;

      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          const off = (sy * srcSize + sx) * 4;
          const a = src[off + 3] / 255;
          rSum += src[off] * a * w;
          gSum += src[off + 1] * a * w;
          bSum += src[off + 2] * a * w;
          aSum += a * w;
          wSum += w;
        }
      }

      const out = (dy * dstSize + dx) * 4;
      const finalA = wSum > 0 ? aSum / wSum : 0;
      if (aSum > 1e-6) {
        dst[out] = clampByte(rSum / aSum);
        dst[out + 1] = clampByte(gSum / aSum);
        dst[out + 2] = clampByte(bSum / aSum);
      }
      dst[out + 3] = clampByte(finalA * 255);
    }
  }
  return dst;
}

// ---------------------------------------------------------------------------
// 4. Standards-Compliant Binary Encoders (RGBA PNG + Multi-Resolution ICO)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // Truecolor + Alpha (RGBA)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (stride + 1);
    const srcRow = y * stride;
    raw[dstRow] = 1; // PNG Sub filter
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[srcRow + x - 4] : 0;
      raw[dstRow + 1 + x] = (rgba[srcRow + x] - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIcoDib(size, rgba) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andRowStride = Math.ceil(size / 32) * 4;
  const andSize = andRowStride * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(xorSize + andSize, 20);

  let pos = headerSize;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      buf[pos++] = rgba[src + 2];
      buf[pos++] = rgba[src + 1];
      buf[pos++] = rgba[src];
      buf[pos++] = rgba[src + 3];
    }
  }

  const andBase = headerSize + xorSize;
  for (let y = size - 1; y >= 0; y--) {
    const maskRow = andBase + (size - 1 - y) * andRowStride;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[(y * size + x) * 4 + 3];
      if (alpha < 128) {
        buf[maskRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function encodeIco(frames) {
  const count = frames.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  const payloads = [];
  let offset = 6 + count * 16;

  for (const frame of frames) {
    const payload = frame.size >= 256 ? frame.png : encodeIcoDib(frame.size, frame.rgba);
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(payload.length, 8);
    entry.writeUInt32LE(offset, 12);

    dirEntries.push(entry);
    payloads.push(payload);
    offset += payload.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

// ---------------------------------------------------------------------------
// 5. Crisp Vector SVG Builders (Logo, Portraits, Badges, Verification Seals)
// ---------------------------------------------------------------------------

const NORTH_STAR_24 =
  'M12 1 C13.5 8.5 15.5 10.5 21.5 12 C15.5 13.5 13.5 15.5 12 23 C10.5 15.5 8.5 13.5 2.5 12 C8.5 10.5 10.5 8.5 12 1 Z';

export const UI_FONT_STACK =
  "Inter, 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Liberation Sans', 'DejaVu Sans', sans-serif";
export const SERIF_FONT_STACK =
  "'Didot', 'Bodoni MT', 'Playfair Display', Georgia, 'Times New Roman', serif";

export function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function assertSafeXmlComment(comment) {
  const text = String(comment);
  if (text.includes('--') || text.endsWith('-')) {
    throw new Error('Invalid XML comment: must not contain "--" or end with "-"');
  }
  return text;
}

export function buildLogoSvg(palette, cPathD, hornPathD, starPathD, subtitleOverride) {
  const subtitle = subtitleOverride || palette.subtitle;
  const gradId = escapeXml(`cc-bg-${palette.id}`);
  const ariaLabel = escapeXml(`CloutChaser — ${subtitle}`);
  const titleText = escapeXml(`CloutChaser (${palette.displayName} · ${palette.theme})`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 132" width="540" height="132" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <defs>
    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXml(palette.bg1)}" />
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="536" height="128" rx="18" fill="url(#${gradId})" stroke="${escapeXml(palette.border)}" stroke-width="2" />
  <rect x="20" y="20" width="92" height="92" rx="22" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.border)}" stroke-width="1.5" />
  <g transform="translate(20, 20) scale(0.0898)">
    <path d="${escapeXml(hornPathD)}" fill="${escapeXml(palette.primary)}" opacity="0.94" />
    <path d="${escapeXml(cPathD)}" fill="${escapeXml(palette.ink)}" />
    <path d="${escapeXml(starPathD)}" fill="${escapeXml(palette.star)}" />
  </g>
  <text x="132" y="64" fill="${escapeXml(palette.ink)}" font-family="${SERIF_FONT_STACK}" font-size="43" font-weight="700" letter-spacing="-0.6">${escapeXml('CloutChaser')}</text>
  <g transform="translate(384, 34) scale(1.1)">
    <path d="${NORTH_STAR_24}" fill="${escapeXml(palette.star)}" />
  </g>
  <line x1="132" y1="78" x2="512" y2="78" stroke="${escapeXml(palette.primary)}" stroke-width="1.5" stroke-opacity="0.78" />
  <text x="132" y="100" fill="${escapeXml(palette.inkMuted)}" font-family="${UI_FONT_STACK}" font-size="11" font-weight="600" letter-spacing="1.4">${escapeXml(subtitle)}</text>
  <text x="512" y="100" text-anchor="end" fill="${escapeXml(palette.secondary)}" font-family="${SERIF_FONT_STACK}" font-size="12.5" font-weight="700" letter-spacing="0.8">${escapeXml('Crew✦')}</text>
</svg>
`;
}

export function buildPortraitSvg(palette) {
  const gradId = escapeXml(`cc-port-${palette.id}`);
  const clipId = escapeXml(`cc-clip-${palette.id}`);
  const isVictoria = palette.alterEgo === 'victoria';
  const ariaLabel = escapeXml(`CloutChaser — ${palette.displayName} (${palette.theme})`);
  const titleText = escapeXml(`${palette.displayName} (${palette.theme})`);
  const hairBack = isVictoria
    ? `<rect x="180" y="148" width="152" height="196" rx="72" fill="${escapeXml(palette.hair)}" />`
    : `<rect x="190" y="148" width="132" height="100" rx="46" fill="${escapeXml(palette.hair)}" />`;
  const hairTop = isVictoria
    ? `<path d="M188 214 C194 146 318 142 324 214 C296 184 226 184 188 214 Z" fill="${escapeXml(palette.hair)}" />`
    : `<path d="M196 196 C206 154 306 154 316 196 C284 176 228 176 196 196 Z" fill="${escapeXml(palette.hair)}" />`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <defs>
    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXml(palette.bg1)}" />
    </linearGradient>
    <clipPath id="${clipId}">
      <circle cx="256" cy="242" r="158" />
    </clipPath>
  </defs>
  <rect x="20" y="20" width="472" height="472" rx="72" fill="url(#${gradId})" stroke="${escapeXml(palette.border)}" stroke-width="4" />
  <circle cx="256" cy="242" r="180" fill="none" stroke="${escapeXml(palette.secondary)}" stroke-width="2.5" stroke-dasharray="8 6" opacity="0.65" />
  <circle cx="256" cy="242" r="166" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.primary)}" stroke-width="5" />
  <g clip-path="url(#${clipId})">
    ${hairBack}
    <rect x="128" y="308" width="256" height="156" rx="74" fill="${escapeXml(palette.garment)}" />
    <path d="M214 310 L256 382 L298 310" fill="none" stroke="${escapeXml(palette.lapel)}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" />
    <rect x="234" y="264" width="44" height="58" rx="18" fill="${escapeXml(palette.skin)}" />
    <ellipse cx="256" cy="222" rx="54" ry="62" fill="${escapeXml(palette.skin)}" />
    ${hairTop}
    <circle cx="236" cy="222" r="13" fill="none" stroke="${escapeXml(palette.ink)}" stroke-width="3.2" />
    <circle cx="276" cy="222" r="13" fill="none" stroke="${escapeXml(palette.ink)}" stroke-width="3.2" />
    <line x1="249" y1="222" x2="263" y2="222" stroke="${escapeXml(palette.ink)}" stroke-width="3" />
    <path d="M240 252 Q256 262 272 250" fill="none" stroke="${escapeXml(palette.primary)}" stroke-width="3.6" stroke-linecap="round" />
  </g>
  <g transform="translate(384, 58) scale(2.6)">
    <path d="${NORTH_STAR_24}" fill="${escapeXml(palette.star)}" />
  </g>
  <rect x="112" y="420" width="288" height="40" rx="20" fill="${escapeXml(palette.capBg)}" />
  <text x="256" y="445" text-anchor="middle" fill="${escapeXml(palette.capFg)}" font-family="${UI_FONT_STACK}" font-size="14" font-weight="700" letter-spacing="2">${escapeXml(palette.displayName)}</text>
</svg>
`;
}

export function buildBadgeSvg(palette, labelOverride) {
  const capLabel = labelOverride || `CLOUTCHASER · ${palette.shortTag}`;
  const ariaLabel = escapeXml(`${capLabel} — HUMAN-VOICE · PLATFORM-NATIVE · SAFE-TO-PUBLISH`);
  const titleText = escapeXml(`${capLabel} · Gates Badge (${palette.theme})`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 620 46" width="620" height="46" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <rect x="1" y="1" width="618" height="44" rx="9" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.border)}" stroke-width="1.5" />
  <path d="M10 1 H214 V45 H10 Q1 45 1 36 V10 Q1 1 10 1 Z" fill="${escapeXml(palette.capBg)}" />
  <g transform="translate(13, 13) scale(0.84)">
    <path d="${NORTH_STAR_24}" fill="${escapeXml(palette.star)}" />
  </g>
  <text x="40" y="27" fill="${escapeXml(palette.capFg)}" font-family="${UI_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.1">${escapeXml(capLabel)}</text>
  <text x="417" y="27" text-anchor="middle" fill="${escapeXml(palette.ink)}" font-family="${UI_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.0">${escapeXml('HUMAN-VOICE · PLATFORM-NATIVE · SAFE-TO-PUBLISH')}</text>
</svg>
`;
}

export function buildSealSvg(palette, cPathD, hornPathD, starPathD, personaTagOverride) {
  const personaTag = personaTagOverride || palette.displayName;
  const gradId = escapeXml(`cc-seal-${palette.id}`);
  const ariaLabel = escapeXml(`CloutChaser Verified Seal — ${personaTag}`);
  const titleText = escapeXml(`CloutChaser Verification Seal (${personaTag} · ${palette.theme})`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <defs>
    <linearGradient id="${gradId}" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="${escapeXml(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXml(palette.bg1)}" />
    </linearGradient>
  </defs>
  <circle cx="120" cy="120" r="114" fill="url(#${gradId})" stroke="${escapeXml(palette.primary)}" stroke-width="3" />
  <circle cx="120" cy="120" r="102" fill="none" stroke="${escapeXml(palette.secondary)}" stroke-width="1.5" stroke-dasharray="4 3" />
  <circle cx="120" cy="120" r="92" fill="none" stroke="${escapeXml(palette.ink)}" stroke-opacity="0.2" stroke-width="1" />
  <text x="120" y="50" text-anchor="middle" fill="${escapeXml(palette.inkMuted)}" font-family="${UI_FONT_STACK}" font-size="9.5" font-weight="700" letter-spacing="2.2">${escapeXml('CREW✦ VERIFIED')}</text>
  <g transform="translate(64, 56) scale(0.109)">
    <path d="${escapeXml(hornPathD)}" fill="${escapeXml(palette.primary)}" opacity="0.94" />
    <path d="${escapeXml(cPathD)}" fill="${escapeXml(palette.ink)}" />
    <path d="${escapeXml(starPathD)}" fill="${escapeXml(palette.star)}" />
  </g>
  <rect x="30" y="162" width="180" height="24" rx="12" fill="${escapeXml(palette.capBg)}" />
  <text x="120" y="178" text-anchor="middle" fill="${escapeXml(palette.capFg)}" font-family="${UI_FONT_STACK}" font-size="9.2" font-weight="700" letter-spacing="1.3">${escapeXml(personaTag)}</text>
  <text x="120" y="203" text-anchor="middle" fill="${escapeXml(palette.inkMuted)}" font-family="${UI_FONT_STACK}" font-size="8.0" font-weight="700" letter-spacing="1.0">${escapeXml('ZERO AI-SLOP · DRAFT-ONLY SAFE')}</text>
</svg>
`;
}

// ---------------------------------------------------------------------------
// 6. Safe Output Guard & Main Build Entrypoint (All 36 Vendored Brand Assets)
// ---------------------------------------------------------------------------

export function assertSafeTarget(filePath, rootDir = ROOT) {
  const resolved = path.resolve(filePath);
  const segs = resolved.split(path.sep).map((s) => s.toLowerCase());
  if (segs.includes('.ai-audit') || segs.includes('.git') || segs.includes('.crew.json')) {
    throw new Error(`Refused to write visual asset to protected path: ${filePath}`);
  }
  const stopDir = rootDir ? path.resolve(rootDir) : null;
  assertNoAncestorSymlinks(resolved, 'asset path', stopDir);
  assertNotSymlinkIfExists(resolved, 'asset path', 'file');
  return resolved;
}

export function buildAllAssets(rootDir = ROOT) {
  const resolvedRoot = path.resolve(rootDir);
  const assetsDir = path.join(resolvedRoot, 'assets');
  const iconsDir = path.join(assetsDir, 'icons');
  assertNoAncestorSymlinks(resolvedRoot, 'assets root directory');
  assertNotSymlinkIfExists(assetsDir, 'assets directory', 'dir');
  assertNotSymlinkIfExists(iconsDir, 'assets/icons directory', 'dir');
  fs.mkdirSync(iconsDir, { recursive: true });

  const starCenter = [760, 736];
  const cPoly = buildDidotCPolygon(false);
  const cPolySmall = buildDidotCPolygon(true);
  const starPoly = buildNorthStarPolygon(starCenter[0], starCenter[1], 216);
  const starPolySmall = buildNorthStarPolygon(752, 728, 250);
  const victoriaHorn = buildBroadcastHornPolygon('victoria');
  const victorHorn = buildBroadcastHornPolygon('victor');

  const cPathD = polygonToSvgPath(cPoly);
  const starPathD = polygonToSvgPath(starPoly);
  const victoriaHornD = polygonToSvgPath(victoriaHorn);
  const victorHornD = polygonToSvgPath(victorHorn);

  // Rasterize 512px primary logos (Daylight Studio + Native Dark Feed)
  const logoLight512 = renderMarkRgba(512, PALETTES.victoriaLight, cPoly, victoriaHorn, starPoly, starCenter, true);
  const logoDark512 = renderMarkRgba(512, PALETTES.victoriaDark, cPoly, victoriaHorn, starPoly, starCenter, true);

  // Optical <= 32px master for crisp favicon legibility
  const smallMaster256 = renderMarkRgba(
    256,
    PALETTES.victoriaLight,
    cPolySmall,
    victoriaHorn,
    starPolySmall,
    [752, 728],
    false
  );

  // Rasterize dual-alter-ego portraits (512x512)
  const victoriaLightPng = encodePng(512, 512, renderPortraitRgba(512, PALETTES.victoriaLight));
  const victoriaDarkPng = encodePng(512, 512, renderPortraitRgba(512, PALETTES.victoriaDark));
  const victorLightPng = encodePng(512, 512, renderPortraitRgba(512, PALETTES.victorLight));
  const victorDarkPng = encodePng(512, 512, renderPortraitRgba(512, PALETTES.victorDark));

  // Rasterize badges (560x48)
  const badgeLightPng = encodePng(560, 48, renderBadgeRgba(560, 48, PALETTES.victoriaLight));
  const badgeDarkPng = encodePng(560, 48, renderBadgeRgba(560, 48, PALETTES.victoriaDark));
  const badgeVictorLightPng = encodePng(560, 48, renderBadgeRgba(560, 48, PALETTES.victorLight));
  const badgeVictorDarkPng = encodePng(560, 48, renderBadgeRgba(560, 48, PALETTES.victorDark));

  // Rasterize verification seals (320x320)
  const sealLightPng = encodePng(320, 320, renderSealRgba(320, PALETTES.victoriaLight, cPoly, victoriaHorn, starPoly));
  const sealDarkPng = encodePng(320, 320, renderSealRgba(320, PALETTES.victoriaDark, cPoly, victoriaHorn, starPoly));
  const sealVictorLightPng = encodePng(320, 320, renderSealRgba(320, PALETTES.victorLight, cPoly, victorHorn, starPoly));
  const sealVictorDarkPng = encodePng(320, 320, renderSealRgba(320, PALETTES.victorDark, cPoly, victorHorn, starPoly));

  // Downsampled multi-size icon suite + ICO frames
  const rgba16 = downsampleRgba(smallMaster256, 256, 16);
  const rgba32 = downsampleRgba(smallMaster256, 256, 32);
  const rgba48 = downsampleRgba(logoLight512, 512, 48);
  const rgba64 = downsampleRgba(logoLight512, 512, 64);
  const rgba128 = downsampleRgba(logoLight512, 512, 128);
  const rgba180 = downsampleRgba(logoLight512, 512, 180);
  const rgba192 = downsampleRgba(logoLight512, 512, 192);
  const rgba256 = downsampleRgba(logoLight512, 512, 256);

  const png16 = encodePng(16, 16, rgba16);
  const png32 = encodePng(32, 32, rgba32);
  const png48 = encodePng(48, 48, rgba48);
  const png180 = encodePng(180, 180, rgba180);
  const png192 = encodePng(192, 192, rgba192);
  const png256 = encodePng(256, 256, rgba256);
  const png512Light = encodePng(512, 512, logoLight512);
  const png512Dark = encodePng(512, 512, logoDark512);

  const icoBuf = encodeIco([
    { size: 16, rgba: rgba16, png: png16 },
    { size: 32, rgba: rgba32, png: png32 },
    { size: 48, rgba: rgba48, png: png48 },
    { size: 64, rgba: rgba64 },
    { size: 128, rgba: rgba128 },
    { size: 256, rgba: rgba256, png: png256 },
  ]);

  const outputs = [
    // Primary Logos (Daylight Studio Light + Native Dark Feed Dark)
    ['assets/logo.svg', Buffer.from(buildLogoSvg(PALETTES.victoriaLight, cPathD, victoriaHornD, starPathD, 'VIRAL VIC (VICTORIA ↔ VICTOR) · DAYLIGHT STUDIO'), 'utf8')],
    ['assets/logo-dark.svg', Buffer.from(buildLogoSvg(PALETTES.victoriaDark, cPathD, victoriaHornD, starPathD, 'VIRAL VIC (VICTORIA ↔ VICTOR) · NATIVE DARK FEED'), 'utf8')],
    ['assets/logo.png', png512Light],
    ['assets/logo-dark.png', png512Dark],

    // Victoria (default alter-ego) Portraits — Light & Dark
    ['assets/victoria.svg', Buffer.from(buildPortraitSvg(PALETTES.victoriaLight), 'utf8')],
    ['assets/victoria-dark.svg', Buffer.from(buildPortraitSvg(PALETTES.victoriaDark), 'utf8')],
    ['assets/victoria.png', victoriaLightPng],
    ['assets/victoria-dark.png', victoriaDarkPng],

    // Victor alter-ego Portraits — Light & Dark
    ['assets/victor.svg', Buffer.from(buildPortraitSvg(PALETTES.victorLight), 'utf8')],
    ['assets/victor-dark.svg', Buffer.from(buildPortraitSvg(PALETTES.victorDark), 'utf8')],
    ['assets/victor.png', victorLightPng],
    ['assets/victor-dark.png', victorDarkPng],

    // Gate Badges — Default (Victoria) & Victor, Light & Dark
    ['assets/badge.svg', Buffer.from(buildBadgeSvg(PALETTES.victoriaLight, 'CLOUTCHASER · VICTORIA'), 'utf8')],
    ['assets/badge-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.victoriaDark, 'CLOUTCHASER · VICTORIA'), 'utf8')],
    ['assets/badge.png', badgeLightPng],
    ['assets/badge-dark.png', badgeDarkPng],
    ['assets/badge-victor.svg', Buffer.from(buildBadgeSvg(PALETTES.victorLight, 'CLOUTCHASER · VICTOR'), 'utf8')],
    ['assets/badge-victor-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.victorDark, 'CLOUTCHASER · VICTOR'), 'utf8')],
    ['assets/badge-victor.png', badgeVictorLightPng],
    ['assets/badge-victor-dark.png', badgeVictorDarkPng],

    // Verification Seals — Default (Victoria) & Victor, Light & Dark
    ['assets/seal.svg', Buffer.from(buildSealSvg(PALETTES.victoriaLight, cPathD, victoriaHornD, starPathD, 'VIRAL VIC · VICTORIA'), 'utf8')],
    ['assets/seal-dark.svg', Buffer.from(buildSealSvg(PALETTES.victoriaDark, cPathD, victoriaHornD, starPathD, 'VIRAL VIC · VICTORIA'), 'utf8')],
    ['assets/seal.png', sealLightPng],
    ['assets/seal-dark.png', sealDarkPng],
    ['assets/seal-victor.svg', Buffer.from(buildSealSvg(PALETTES.victorLight, cPathD, victorHornD, starPathD, 'VIRAL VIC · VICTOR'), 'utf8')],
    ['assets/seal-victor-dark.svg', Buffer.from(buildSealSvg(PALETTES.victorDark, cPathD, victorHornD, starPathD, 'VIRAL VIC · VICTOR'), 'utf8')],
    ['assets/seal-victor.png', sealVictorLightPng],
    ['assets/seal-victor-dark.png', sealVictorDarkPng],

    // Icon Suite & Multi-Resolution Favicons
    ['assets/icons/favicon-16x16.png', png16],
    ['assets/icons/favicon-32x32.png', png32],
    ['assets/icons/favicon-48x48.png', png48],
    ['assets/icons/apple-touch-icon.png', png180],
    ['assets/icons/icon-192.png', png192],
    ['assets/icons/icon-512.png', png512Light],
    ['assets/favicon.ico', icoBuf],
    ['favicon.ico', icoBuf],
  ];

  const written = [];
  for (const [relPath, buf] of outputs) {
    const dest = assertSafeTarget(path.join(resolvedRoot, relPath), resolvedRoot);
    writeAtomicNoFollow(dest, buf, `visual asset (${relPath})`, 0o644, resolvedRoot);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  const results = buildAllAssets(ROOT);
  console.log(`Generated ${results.length} CloutChaser Multi-Theme visual brand assets:`);
  for (const r of results) {
    console.log(`  - ${r.path.padEnd(36)} ${String(r.bytes).padStart(7)} bytes`);
  }
}
