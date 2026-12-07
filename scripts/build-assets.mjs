#!/usr/bin/env node
/**
 * CloutChaser (Viral Vic — Victoria <-> Victor) Multi-Theme Visual Brand Asset Generator
 * (`scripts/build-assets.mjs`)
 *
 * Pure zero-dependency Node.js generator using ONLY built-in Node modules and `lib/fs-safe.js`.
 * Reads the canonical refreshed Option A Creator Duo portraits (`assets/victoria*.png`,
 * `assets/victor*.png`) and deterministically rebuilds all derived Multi-Theme brand assets
 * across both alter-egos (`victoria` default + `victor`) and both themes:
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
    safe: '#059669',      // Emerald Publish-Safe Gate
    star: '#E11D48',
    softBg: '#FFE4E8',
    capBg: '#141118',
    capFg: '#FAF8F5',
    skin: '#F3C9B2',
    hair: '#221426',
    garment: '#E11D48',
    lapel: '#8B5CF6',
    glowAlpha: 0.30,
    sealGround: '#FAF8F5',
    sealSurface: '#F3ECE6',
    sealInk: '#141118',
    sealAccent: '#E11D48',
    sealAccent2: '#8B5CF6',
    sealRibbonFill: '#BE123C', // Deep Editorial Rose (WCAG AA 6.29:1 w/ #FFFFFF)
    sealRimOutline: [20, 17, 24, 64],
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
    safe: '#10B981',
    star: '#FB7185',
    softBg: '#2A1424',
    capBg: '#E11D48',
    capFg: '#FAF8F5',
    skin: '#E8BC9F',
    hair: '#1A1128',
    garment: '#E11D48',
    lapel: '#A78BFA',
    glowAlpha: 0.46,
    sealGround: '#0B0E1A',
    sealSurface: '#14192E',
    sealInk: '#FAF8F5',
    sealAccent: '#E11D48',
    sealAccent2: '#A78BFA',
    sealRibbonFill: '#BE123C', // Deep Editorial Rose (WCAG AA 6.29:1 w/ #FFFFFF)
    sealRimOutline: [250, 248, 245, 55],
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
    safe: '#059669',
    star: '#8B5CF6',
    softBg: '#EDE9FE',
    capBg: '#12121D',
    capFg: '#FAF8F5',
    skin: '#E6B89C',
    hair: '#1B182A',
    garment: '#231D3A',
    lapel: '#8B5CF6',
    glowAlpha: 0.28,
    sealGround: '#FAF8F5',
    sealSurface: '#EEEBF8',
    sealInk: '#12121D',
    sealAccent: '#8B5CF6',
    sealAccent2: '#E11D48',
    sealRibbonFill: '#6D28D9', // Deep Broadcast Violet (WCAG AAA 7.10:1 w/ #FFFFFF)
    sealRimOutline: [18, 18, 29, 64],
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
    safe: '#10B981',
    star: '#A78BFA',
    softBg: '#22193F',
    capBg: '#8B5CF6',
    capFg: '#FAF8F5',
    skin: '#DDA98B',
    hair: '#151225',
    garment: '#1F1A36',
    lapel: '#E11D48',
    glowAlpha: 0.46,
    sealGround: '#0B0E1A',
    sealSurface: '#161B33',
    sealInk: '#FAF8F5',
    sealAccent: '#8B5CF6',
    sealAccent2: '#FB7185',
    sealRibbonFill: '#6D28D9', // Deep Broadcast Violet (WCAG AAA 7.10:1 w/ #FFFFFF)
    sealRimOutline: [250, 248, 245, 55],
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
// 2. Pure-Node PNG Decoder, Area/Bilinear Resampler & Alpha Compositor
// ---------------------------------------------------------------------------

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.subarray(0, 8).compare(PNG_MAGIC) !== 0) {
    throw new Error('Invalid PNG buffer: missing PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats = [];

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} interlace=${interlace}`);
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${colorType}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[srcOff + x];
      const a = x >= channels ? recon[dstOff + x - channels] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = x >= channels && y > 0 ? recon[dstOff - stride + x - channels] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`Unsupported PNG filter=${filter}`);
      recon[dstOff + x] = out;
    }
  }

  if (channels === 4) {
    return { width, height, rgba: recon };
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const dst = i * 4;
    if (channels === 3) {
      const s = i * 3;
      rgba[dst] = recon[s];
      rgba[dst + 1] = recon[s + 1];
      rgba[dst + 2] = recon[s + 2];
      rgba[dst + 3] = 255;
    } else if (channels === 2) {
      const s = i * 2;
      rgba[dst] = recon[s];
      rgba[dst + 1] = recon[s];
      rgba[dst + 2] = recon[s];
      rgba[dst + 3] = recon[s + 1];
    } else {
      rgba[dst] = recon[i];
      rgba[dst + 1] = recon[i];
      rgba[dst + 2] = recon[i];
      rgba[dst + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function resizeRgba(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(src);
  }
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  if (scaleX >= 1 && scaleY >= 1) {
    // High-quality area-weighted premultiplied-alpha box downsampler
    for (let dy = 0; dy < dstH; dy++) {
      const sy0 = dy * scaleY;
      const sy1 = (dy + 1) * scaleY;
      const iy0 = Math.floor(sy0);
      const iy1 = Math.min(srcH, Math.ceil(sy1));
      for (let dx = 0; dx < dstW; dx++) {
        const sx0 = dx * scaleX;
        const sx1 = (dx + 1) * scaleX;
        const ix0 = Math.floor(sx0);
        const ix1 = Math.min(srcW, Math.ceil(sx1));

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
            const off = (sy * srcW + sx) * 4;
            const a = src[off + 3] / 255;
            rSum += src[off] * a * w;
            gSum += src[off + 1] * a * w;
            bSum += src[off + 2] * a * w;
            aSum += a * w;
            wSum += w;
          }
        }

        const out = (dy * dstW + dx) * 4;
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

  // Bilinear premultiplied-alpha resampler for upscaling
  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.max(0, Math.min(srcH - 1, (dy + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.max(0, Math.min(srcW - 1, (dx + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;

      const weights = [
        [(1 - fx) * (1 - fy), y0, x0],
        [fx * (1 - fy), y0, x1],
        [(1 - fx) * fy, y1, x0],
        [fx * fy, y1, x1],
      ];
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (const [w, y, x] of weights) {
        const off = (y * srcW + x) * 4;
        const a = src[off + 3] / 255;
        rSum += src[off] * a * w;
        gSum += src[off + 1] * a * w;
        bSum += src[off + 2] * a * w;
        aSum += a * w;
      }
      const out = (dy * dstW + dx) * 4;
      if (aSum > 1e-6) {
        dst[out] = clampByte(rSum / aSum);
        dst[out + 1] = clampByte(gSum / aSum);
        dst[out + 2] = clampByte(bSum / aSum);
      }
      dst[out + 3] = clampByte(aSum * 255);
    }
  }
  return dst;
}

function lanczosKernel(x, a = 3) {
  const ax = Math.abs(x);
  if (ax < 1e-8) return 1;
  if (ax >= a) return 0;
  const pix = Math.PI * ax;
  return (Math.sin(pix) / pix) * (Math.sin(pix / a) / (pix / a));
}

/**
 * Separable 2-pass Lanczos-3 premultiplied-alpha downsampler (1024x1024 -> 512x512).
 * Preserves sharp serrated edges, vector strokes, and exact RGBA (0,0,0,0) transparency.
 */
function downsampleLanczos3Rgba(src, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(src);
  }
  const a = 3;
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const supportX = a * Math.max(1, scaleX);
  const supportY = a * Math.max(1, scaleY);

  // Horizontal pass into Float32 premultiplied buffer (dstW x srcH x 4)
  const tmp = new Float32Array(dstW * srcH * 4);
  const xTaps = new Array(dstW);
  for (let dx = 0; dx < dstW; dx++) {
    const center = (dx + 0.5) * scaleX - 0.5;
    const left = Math.max(0, Math.floor(center - supportX));
    const right = Math.min(srcW - 1, Math.ceil(center + supportX));
    const invScale = 1 / Math.max(1, scaleX);
    const idxs = [];
    const wts = [];
    let wSum = 0;
    for (let sx = left; sx <= right; sx++) {
      const w = lanczosKernel((sx - center) * invScale, a);
      if (w !== 0) {
        idxs.push(sx);
        wts.push(w);
        wSum += w;
      }
    }
    const norm = wSum > 0 ? 1 / wSum : 0;
    for (let k = 0; k < wts.length; k++) wts[k] *= norm;
    xTaps[dx] = { idxs, wts };
  }

  for (let sy = 0; sy < srcH; sy++) {
    const srcRow = sy * srcW;
    const dstRow = sy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      const { idxs, wts } = xTaps[dx];
      let r = 0;
      let g = 0;
      let b = 0;
      let al = 0;
      for (let k = 0; k < idxs.length; k++) {
        const off = (srcRow + idxs[k]) * 4;
        const sa = src[off + 3] / 255;
        if (sa === 0) continue;
        const w = wts[k];
        const sw = sa * w;
        r += src[off] * sw;
        g += src[off + 1] * sw;
        b += src[off + 2] * sw;
        al += sw;
      }
      const out = (dstRow + dx) * 4;
      tmp[out] = r;
      tmp[out + 1] = g;
      tmp[out + 2] = b;
      tmp[out + 3] = al;
    }
  }

  // Vertical pass into Uint8Array RGBA (dstW x dstH x 4)
  const dst = new Uint8Array(dstW * dstH * 4);
  const yTaps = new Array(dstH);
  for (let dy = 0; dy < dstH; dy++) {
    const center = (dy + 0.5) * scaleY - 0.5;
    const top = Math.max(0, Math.floor(center - supportY));
    const bottom = Math.min(srcH - 1, Math.ceil(center + supportY));
    const invScale = 1 / Math.max(1, scaleY);
    const idxs = [];
    const wts = [];
    let wSum = 0;
    for (let sy = top; sy <= bottom; sy++) {
      const w = lanczosKernel((sy - center) * invScale, a);
      if (w !== 0) {
        idxs.push(sy);
        wts.push(w);
        wSum += w;
      }
    }
    const norm = wSum > 0 ? 1 / wSum : 0;
    for (let k = 0; k < wts.length; k++) wts[k] *= norm;
    yTaps[dy] = { idxs, wts };
  }

  for (let dy = 0; dy < dstH; dy++) {
    const { idxs, wts } = yTaps[dy];
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let al = 0;
      for (let k = 0; k < idxs.length; k++) {
        const off = (idxs[k] * dstW + dx) * 4;
        const w = wts[k];
        r += tmp[off] * w;
        g += tmp[off + 1] * w;
        b += tmp[off + 2] * w;
        al += tmp[off + 3] * w;
      }
      const out = (dstRow + dx) * 4;
      const clampedA = clamp01(al);
      if (clampedA <= 1e-5) {
        dst[out] = 0;
        dst[out + 1] = 0;
        dst[out + 2] = 0;
        dst[out + 3] = 0;
      } else {
        dst[out] = clampByte(r / al);
        dst[out + 1] = clampByte(g / al);
        dst[out + 2] = clampByte(b / al);
        dst[out + 3] = clampByte(clampedA * 255);
      }
    }
  }
  return dst;
}

function compositeRgba(dst, dstW, dstH, src, srcW, srcH, ox, oy, clipFn = null) {
  const xStart = Math.max(0, Math.floor(ox));
  const yStart = Math.max(0, Math.floor(oy));
  const xEnd = Math.min(dstW, Math.ceil(ox + srcW));
  const yEnd = Math.min(dstH, Math.ceil(oy + srcH));

  for (let y = yStart; y < yEnd; y++) {
    const sy = y - Math.floor(oy);
    if (sy < 0 || sy >= srcH) continue;
    for (let x = xStart; x < xEnd; x++) {
      const sx = x - Math.floor(ox);
      if (sx < 0 || sx >= srcW) continue;
      const sIdx = (sy * srcW + sx) * 4;
      const srcAlpha = src[sIdx + 3];
      if (srcAlpha === 0) continue;
      const clipCov = clipFn ? clipFn(x + 0.5, y + 0.5) : 1;
      if (clipCov <= 0.001) continue;
      blendPixel(
        dst,
        dstW,
        x,
        y,
        [src[sIdx], src[sIdx + 1], src[sIdx + 2], srcAlpha],
        clipCov
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Canonical Didot C✦ + Viral Vic Geometry (1024x1024)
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
// 4. Anti-Aliased SDF Rasterizers & Geometric Vector Stroke Typography
// ---------------------------------------------------------------------------

function squircleMetric(x, y, halfSize, exponent = 4.6) {
  const dx = Math.abs(x - CANVAS / 2) / halfSize;
  const dy = Math.abs(y - CANVAS / 2) / halfSize;
  return Math.pow(dx, exponent) + Math.pow(dy, exponent);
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

/**
 * Exact folded-polar signed distance function for an N-tooth star / serrated rosette
 * starting with an outer tip at 12 o'clock (-PI/2), alternating rOuter and rInner.
 */
function makePolarStarSdf(cx, cy, rOuter, rInner, points) {
  const period = (Math.PI * 2) / points;
  const half = period * 0.5;
  const ax = rOuter;
  const ay = 0;
  const bx = rInner * Math.cos(half);
  const by = rInner * Math.sin(half);
  const ex = bx - ax;
  const ey = by - ay;
  const twoPi = Math.PI * 2;
  return (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < rInner - 2.5) return -2.5;
    if (dist > rOuter + 2.5) return 2.5;
    let ang = Math.atan2(dy, dx) + Math.PI * 0.5;
    ang = ((ang % twoPi) + twoPi) % twoPi;
    const mod = ang % period;
    const phi = mod > half ? period - mod : mod;
    const lx = dist * Math.cos(phi);
    const ly = dist * Math.sin(phi);
    const d = sdSegment(lx, ly, ax, ay, bx, by);
    const cross = (lx - ax) * ey - (ly - ay) * ex;
    return cross < 0 ? -d : d;
  };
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

// Normalized geometric sans-serif stroke glyphs in [0..w] x [0..1]
const VECTOR_GLYPHS = {
  A: { w: 0.70, s: [[[0.04, 1.0], [0.35, 0.0], [0.66, 1.0]], [[0.15, 0.68], [0.55, 0.68]]] },
  B: { w: 0.64, s: [[[0.06, 0.0], [0.06, 1.0]], [[0.06, 0.0], [0.42, 0.0], [0.56, 0.08], [0.58, 0.24], [0.54, 0.40], [0.40, 0.48], [0.06, 0.48]], [[0.40, 0.48], [0.58, 0.56], [0.62, 0.74], [0.56, 0.92], [0.42, 1.0], [0.06, 1.0]]] },
  C: { w: 0.64, s: [[[0.60, 0.18], [0.50, 0.04], [0.32, 0.0], [0.14, 0.10], [0.05, 0.30], [0.05, 0.70], [0.14, 0.90], [0.32, 1.0], [0.50, 0.96], [0.60, 0.82]]] },
  D: { w: 0.66, s: [[[0.06, 0.0], [0.06, 1.0]], [[0.06, 0.0], [0.34, 0.0], [0.54, 0.10], [0.62, 0.32], [0.62, 0.68], [0.54, 0.90], [0.34, 1.0], [0.06, 1.0]]] },
  E: { w: 0.56, s: [[[0.54, 0.0], [0.06, 0.0], [0.06, 1.0], [0.54, 1.0]], [[0.06, 0.49], [0.46, 0.49]]] },
  F: { w: 0.54, s: [[[0.52, 0.0], [0.06, 0.0], [0.06, 1.0]], [[0.06, 0.50], [0.44, 0.50]]] },
  G: { w: 0.66, s: [[[0.60, 0.18], [0.48, 0.04], [0.32, 0.0], [0.14, 0.10], [0.05, 0.30], [0.05, 0.70], [0.14, 0.90], [0.32, 1.0], [0.52, 0.94], [0.60, 0.78], [0.60, 0.54], [0.36, 0.54]]] },
  H: { w: 0.64, s: [[[0.06, 0.0], [0.06, 1.0]], [[0.58, 0.0], [0.58, 1.0]], [[0.06, 0.49], [0.58, 0.49]]] },
  I: { w: 0.24, s: [[[0.12, 0.0], [0.12, 1.0]]] },
  J: { w: 0.52, s: [[[0.44, 0.0], [0.44, 0.76], [0.36, 0.94], [0.22, 1.0], [0.08, 0.92], [0.04, 0.78]]] },
  K: { w: 0.62, s: [[[0.06, 0.0], [0.06, 1.0]], [[0.58, 0.0], [0.08, 0.54]], [[0.24, 0.38], [0.60, 1.0]]] },
  L: { w: 0.52, s: [[[0.06, 0.0], [0.06, 1.0], [0.50, 1.0]]] },
  M: { w: 0.78, s: [[[0.06, 1.0], [0.06, 0.0], [0.39, 0.66], [0.72, 0.0], [0.72, 1.0]]] },
  N: { w: 0.66, s: [[[0.06, 1.0], [0.06, 0.0], [0.60, 1.0], [0.60, 0.0]]] },
  O: { w: 0.68, s: [[[0.34, 0.0], [0.54, 0.08], [0.63, 0.30], [0.63, 0.70], [0.54, 0.92], [0.34, 1.0], [0.14, 0.92], [0.05, 0.70], [0.05, 0.30], [0.14, 0.08], [0.34, 0.0]]] },
  P: { w: 0.62, s: [[[0.06, 1.0], [0.06, 0.0], [0.40, 0.0], [0.54, 0.08], [0.58, 0.26], [0.54, 0.44], [0.40, 0.54], [0.06, 0.54]]] },
  Q: { w: 0.68, s: [[[0.34, 0.0], [0.54, 0.08], [0.63, 0.30], [0.63, 0.70], [0.54, 0.92], [0.34, 1.0], [0.14, 0.92], [0.05, 0.70], [0.05, 0.30], [0.14, 0.08], [0.34, 0.0]], [[0.44, 0.74], [0.66, 1.02]]] },
  R: { w: 0.64, s: [[[0.06, 1.0], [0.06, 0.0], [0.40, 0.0], [0.55, 0.08], [0.58, 0.25], [0.54, 0.43], [0.40, 0.52], [0.06, 0.52]], [[0.36, 0.52], [0.60, 1.0]]] },
  S: { w: 0.60, s: [[[0.55, 0.16], [0.44, 0.03], [0.28, 0.0], [0.12, 0.07], [0.06, 0.22], [0.10, 0.38], [0.24, 0.46], [0.42, 0.52], [0.55, 0.62], [0.57, 0.78], [0.48, 0.94], [0.30, 1.0], [0.12, 0.94], [0.04, 0.80]]] },
  T: { w: 0.62, s: [[[0.02, 0.0], [0.60, 0.0]], [[0.31, 0.0], [0.31, 1.0]]] },
  U: { w: 0.64, s: [[[0.06, 0.0], [0.06, 0.72], [0.14, 0.92], [0.32, 1.0], [0.50, 0.92], [0.58, 0.72], [0.58, 0.0]]] },
  V: { w: 0.68, s: [[[0.04, 0.0], [0.34, 1.0], [0.64, 0.0]]] },
  W: { w: 0.88, s: [[[0.04, 0.0], [0.22, 1.0], [0.44, 0.34], [0.66, 1.0], [0.84, 0.0]]] },
  X: { w: 0.64, s: [[[0.06, 0.0], [0.58, 1.0]], [[0.58, 0.0], [0.06, 1.0]]] },
  Y: { w: 0.64, s: [[[0.04, 0.0], [0.32, 0.48], [0.60, 0.0]], [[0.32, 0.48], [0.32, 1.0]]] },
  Z: { w: 0.60, s: [[[0.05, 0.0], [0.55, 0.0], [0.05, 1.0], [0.55, 1.0]]] },
  '0': { w: 0.60, s: [[[0.30, 0.0], [0.48, 0.08], [0.55, 0.30], [0.55, 0.70], [0.48, 0.92], [0.30, 1.0], [0.12, 0.92], [0.05, 0.70], [0.05, 0.30], [0.12, 0.08], [0.30, 0.0]]] },
  '1': { w: 0.44, s: [[[0.10, 0.20], [0.26, 0.0], [0.26, 1.0]], [[0.08, 1.0], [0.42, 1.0]]] },
  '2': { w: 0.58, s: [[[0.08, 0.22], [0.18, 0.04], [0.34, 0.0], [0.50, 0.08], [0.54, 0.24], [0.46, 0.46], [0.06, 1.0], [0.55, 1.0]]] },
  '3': { w: 0.58, s: [[[0.08, 0.14], [0.24, 0.0], [0.44, 0.04], [0.53, 0.20], [0.48, 0.40], [0.26, 0.48]], [[0.26, 0.48], [0.50, 0.56], [0.55, 0.76], [0.44, 0.95], [0.24, 1.0], [0.06, 0.88]]] },
  '-': { w: 0.44, s: [[[0.06, 0.52], [0.38, 0.52]]] },
  '·': { w: 0.32, dot: [0.16, 0.50, 0.10] },
  '.': { w: 0.26, dot: [0.13, 0.92, 0.09] },
  '/': { w: 0.48, s: [[[0.42, 0.0], [0.06, 1.0]]] },
  ' ': { w: 0.36, s: [] },
};

function measureVectorText(text, charH, tracking = 0.22) {
  const str = String(text || '').toUpperCase();
  if (!str.length) return 0;
  let total = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const g = ch === '✦' ? { w: 0.72 } : VECTOR_GLYPHS[ch] || VECTOR_GLYPHS[' '];
    total += g.w * charH;
    if (i < str.length - 1) total += tracking * charH;
  }
  return total;
}

const MONO_CELL_W = 0.60;
const MONO_GAP = 0.14;
const MONO_SERIF_I = {
  w: 0.48,
  s: [
    [[0.08, 0.0], [0.40, 0.0]],
    [[0.24, 0.0], [0.24, 1.0]],
    [[0.08, 1.0], [0.40, 1.0]],
  ],
};

function measureMonoVectorText(text, charH) {
  const str = String(text || '').toUpperCase();
  if (!str.length) return 0;
  return str.length * MONO_CELL_W * charH + (str.length - 1) * MONO_GAP * charH;
}

function drawMonoVectorText(buf, width, height, text, startX, topY, charH, color, options = {}) {
  const str = String(text || '').toUpperCase();
  const strokeR = options.strokeR ?? Math.max(1.0, charH * 0.088);
  const cellPx = MONO_CELL_W * charH;
  const stepPx = (MONO_CELL_W + MONO_GAP) * charH;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const cellX = startX + i * stepPx;
    const glyph = ch === 'I' ? MONO_SERIF_I : VECTOR_GLYPHS[ch] || VECTOR_GLYPHS[' '];
    const glyphW = glyph.w * charH;
    const gx = cellX + (cellPx - glyphW) * 0.5;
    const scaleX = glyphW > cellPx ? cellPx / glyphW : 1;
    const offsetX = glyphW > cellPx ? cellX : gx;

    if (glyph.dot) {
      const dcx = cellX + cellPx * 0.5;
      const dcy = topY + glyph.dot[1] * charH;
      const dr = Math.max(strokeR * 1.15, glyph.dot[2] * charH);
      paintShape(
        buf,
        width,
        height,
        { minX: dcx - dr - 2, maxX: dcx + dr + 2, minY: dcy - dr - 2, maxY: dcy + dr + 2 },
        color,
        (px, py) => Math.hypot(px - dcx, py - dcy) - dr
      );
    } else if (glyph.s && glyph.s.length > 0) {
      const segs = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const poly of glyph.s) {
        for (let k = 0; k < poly.length - 1; k++) {
          const ax = offsetX + poly[k][0] * charH * scaleX;
          const ay = topY + poly[k][1] * charH;
          const bx = offsetX + poly[k + 1][0] * charH * scaleX;
          const by = topY + poly[k + 1][1] * charH;
          segs.push([ax, ay, bx, by]);
          minX = Math.min(minX, ax, bx);
          maxX = Math.max(maxX, ax, bx);
          minY = Math.min(minY, ay, by);
          maxY = Math.max(maxY, ay, by);
        }
      }
      const pad = strokeR + 2;
      paintShape(
        buf,
        width,
        height,
        { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad },
        color,
        (px, py) => {
          let best = Infinity;
          for (let k = 0; k < segs.length; k++) {
            const [ax, ay, bx, by] = segs[k];
            const d = sdSegment(px, py, ax, ay, bx, by);
            if (d < best) best = d;
          }
          return best - strokeR;
        }
      );
    }
  }
}

function drawVectorText(buf, width, height, text, startX, topY, charH, color, options = {}) {
  const str = String(text || '').toUpperCase();
  const tracking = options.tracking ?? 0.22;
  const strokeR = options.strokeR ?? Math.max(0.7, charH * 0.082);
  const starColor = options.starColor || color;

  let cursorX = startX;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '✦') {
      const cx = cursorX + 0.36 * charH;
      const cy = topY + 0.5 * charH;
      const r = charH * 0.48;
      paintShape(
        buf,
        width,
        height,
        { minX: cx - r - 2, maxX: cx + r + 2, minY: cy - r - 2, maxY: cy + r + 2 },
        starColor,
        (px, py) => sdFourPointStar(px, py, cx, cy, r, 0.44)
      );
      cursorX += (0.72 + tracking) * charH;
      continue;
    }

    const glyph = VECTOR_GLYPHS[ch] || VECTOR_GLYPHS[' '];
    if (glyph.dot) {
      const dcx = cursorX + glyph.dot[0] * charH;
      const dcy = topY + glyph.dot[1] * charH;
      const dr = Math.max(strokeR * 1.15, glyph.dot[2] * charH);
      paintShape(
        buf,
        width,
        height,
        { minX: dcx - dr - 2, maxX: dcx + dr + 2, minY: dcy - dr - 2, maxY: dcy + dr + 2 },
        color,
        (px, py) => Math.hypot(px - dcx, py - dcy) - dr
      );
    } else if (glyph.s && glyph.s.length > 0) {
      const segs = [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const poly of glyph.s) {
        for (let k = 0; k < poly.length - 1; k++) {
          const ax = cursorX + poly[k][0] * charH;
          const ay = topY + poly[k][1] * charH;
          const bx = cursorX + poly[k + 1][0] * charH;
          const by = topY + poly[k + 1][1] * charH;
          segs.push([ax, ay, bx, by]);
          minX = Math.min(minX, ax, bx);
          maxX = Math.max(maxX, ax, bx);
          minY = Math.min(minY, ay, by);
          maxY = Math.max(maxY, ay, by);
        }
      }
      const pad = strokeR + 2;
      paintShape(
        buf,
        width,
        height,
        { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad },
        color,
        (px, py) => {
          let best = Infinity;
          for (let k = 0; k < segs.length; k++) {
            const [ax, ay, bx, by] = segs[k];
            const d = sdSegment(px, py, ax, ay, bx, by);
            if (d < best) best = d;
          }
          return best - strokeR;
        }
      );
    }

    cursorX += (glyph.w + tracking) * charH;
  }
}

// ---------------------------------------------------------------------------
// 5. Portrait-Driven Raster Builders (Logo, Badge, Seal, App Icon Suite)
// ---------------------------------------------------------------------------

/**
 * Renders the 512x512 primary emblem (`logo.png` / `logo-dark.png`) featuring the
 * refreshed Dec 7 Viral Victoria portrait framed in a Daylight Studio / Native Dark Feed
 * squircle with broadcast corner glow and Crew Polaris North Star `✦` beacon.
 */
function renderLogoRgba(size, palette, portraitImg) {
  const rgba = new Uint8Array(size * size * 4);
  const halfSquircle = 466;
  const innerRimHalf = 454;
  const scale = CANVAS / size;
  const aaWidth = Math.max(0.016, (2.2 * scale) / halfSquircle);

  const [bg0R, bg0G, bg0B] = hexToRgb(palette.bg0);
  const [bg1R, bg1G, bg1B] = hexToRgb(palette.bg1);
  const [rimR, rimG, rimB] = hexToRgb(palette.border);
  const [priR, priG, priB] = hexToRgb(palette.primary);
  const [secR, secG, secB] = hexToRgb(palette.secondary);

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

      // Subtle dual broadcast corner glow (Editorial Rose-Crimson + Broadcast Violet)
      const d1 = Math.hypot(cx - 240, cy - 220);
      if (d1 < 380) {
        const t1 = 1 - d1 / 380;
        const a1 = t1 * t1 * (palette.theme === 'dark' ? 0.22 : 0.12);
        r = r * (1 - a1) + priR * a1;
        g = g * (1 - a1) + priG * a1;
        b = b * (1 - a1) + priB * a1;
      }
      const d2 = Math.hypot(cx - 800, cy - 800);
      if (d2 < 360) {
        const t2 = 1 - d2 / 360;
        const a2 = t2 * t2 * (palette.theme === 'dark' ? 0.26 : 0.14);
        r = r * (1 - a2) + secR * a2;
        g = g * (1 - a2) + secG * a2;
        b = b * (1 - a2) + secB * a2;
      }

      // Studio frame rim
      const mInner = squircleMetric(cx, cy, innerRimHalf);
      if (mInner >= 1 - aaWidth && m <= 1 + aaWidth) {
        const rimAlpha = 0.72 * Math.min(1, (mInner - (1 - aaWidth)) / (aaWidth * 1.4));
        if (rimAlpha > 0) {
          r = r * (1 - rimAlpha) + rimR * rimAlpha;
          g = g * (1 - rimAlpha) + rimG * rimAlpha;
          b = b * (1 - rimAlpha) + rimB * rimAlpha;
        }
      }

      const out = idx * 4;
      rgba[out] = clampByte(r);
      rgba[out + 1] = clampByte(g);
      rgba[out + 2] = clampByte(b);
      rgba[out + 3] = clampByte(sqAlpha * 255);
    }
  }

  // Subtle circular studio halo ring behind portrait
  const center = size * 0.5;
  const full = { minX: 0, maxX: size - 1, minY: 0, maxY: size - 1 };
  paintShape(
    rgba,
    size,
    size,
    full,
    hexToRgba(palette.primary, palette.theme === 'dark' ? 75 : 58),
    (px, py) => Math.abs(Math.hypot(px - center, py - center) - size * 0.405) - size * 0.005
  );
  paintShape(
    rgba,
    size,
    size,
    full,
    hexToRgba(palette.secondary, palette.theme === 'dark' ? 56 : 42),
    (px, py) => Math.abs(Math.hypot(px - center, py - center) - size * 0.428) - size * 0.003
  );

  // Composite refreshed Dec 7 portrait centered inside the squircle
  const portSize = Math.round(size * 0.84);
  const resized = resizeRgba(portraitImg.rgba, portraitImg.width, portraitImg.height, portSize, portSize);
  const offset = Math.round((size - portSize) / 2);
  compositeRgba(rgba, size, size, resized, portSize, portSize, offset, offset, (px, py) => {
    const m = squircleMetric(px * scale, py * scale, innerRimHalf);
    return clamp01((1 + aaWidth - m) / (2 * aaWidth));
  });

  // Bottom-right Polaris North Star ✦ beacon medallion
  const starCx = size * 0.815;
  const starCy = size * 0.815;
  const badgeR = size * 0.092;
  paintShape(
    rgba,
    size,
    size,
    { minX: starCx - badgeR - 6, maxX: starCx + badgeR + 6, minY: starCy - badgeR - 6, maxY: starCy + badgeR + 6 },
    hexToRgba(palette.surface, 245),
    (px, py) => Math.hypot(px - starCx, py - starCy) - badgeR
  );
  paintShape(
    rgba,
    size,
    size,
    { minX: starCx - badgeR - 6, maxX: starCx + badgeR + 6, minY: starCy - badgeR - 6, maxY: starCy + badgeR + 6 },
    hexToRgba(palette.primary, 230),
    (px, py) => Math.abs(Math.hypot(px - starCx, py - starCy) - badgeR) - size * 0.006
  );
  paintShape(
    rgba,
    size,
    size,
    { minX: starCx - badgeR, maxX: starCx + badgeR, minY: starCy - badgeR, maxY: starCy + badgeR },
    hexToRgba(palette.star, 255),
    (px, py) => sdFourPointStar(px, py, starCx, starCy, badgeR * 0.66, 0.44)
  );

  return rgba;
}

/**
 * Renders a 780x48 GitHub README Gates Badge featuring the refreshed Dec 7
 * die-cut portrait headshot in the left cap and crisp anti-aliased gate typography.
 */
function renderBadgeRgba(width, height, palette, headshotImg, capLabel) {
  const buf = new Uint8Array(width * height * 4);
  const full = { minX: 0, maxX: width - 1, minY: 0, maxY: height - 1 };
  const cSurface = hexToRgba(palette.surface);
  const cCapBg = hexToRgba(palette.capBg);
  const cBorder = hexToRgba(palette.border);
  const cPrimary = hexToRgba(palette.primary);
  const cSecondary = hexToRgba(palette.secondary);
  const cSafe = hexToRgba(palette.safe);
  const cInk = hexToRgba(palette.ink);
  const cCapFg = hexToRgba(palette.capFg);
  const cDotBorder = hexToRgba(palette.capBg);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const hw = width * 0.5 - 1.5;
  const hh = height * 0.5 - 1.5;
  const r = 10;
  const capW = 266;

  // Pill surface
  paintShape(buf, width, height, full, cSurface, (px, py) => sdRoundedRect(px, py, cx, cy, hw, hh, r));

  // Left brand cap
  paintShape(buf, width, height, full, cCapBg, (px, py) => {
    const pill = sdRoundedRect(px, py, cx, cy, hw, hh, r);
    return Math.max(pill, px - capW);
  });

  // Portrait headshot inside left cap (white die-cut outline pops on dark/accent cap)
  const headSz = 38;
  const headResized = resizeRgba(headshotImg.rgba, headshotImg.width, headshotImg.height, headSz, headSz);
  compositeRgba(buf, width, height, headResized, headSz, headSz, 9, Math.round((height - headSz) / 2), (px, py) => {
    const pill = sdRoundedRect(px, py, cx, cy, hw - 1, hh - 1, r - 1);
    return clamp01(0.5 - pill);
  });

  // Small live-status brand dot beside portrait
  const dotCx = 44;
  const dotCy = height - 10;
  paintShape(buf, width, height, { minX: 36, maxX: 52, minY: dotCy - 8, maxY: dotCy + 8 }, cDotBorder, (px, py) => Math.hypot(px - dotCx, py - dotCy) - 5.2);
  paintShape(buf, width, height, { minX: 36, maxX: 52, minY: dotCy - 8, maxY: dotCy + 8 }, hexToRgba(palette.theme === 'dark' ? '#FAF8F5' : palette.primary), (px, py) => Math.hypot(px - dotCx, py - dotCy) - 3.6);

  // Cap title text
  const labelText = capLabel || `CLOUTCHASER · ${palette.shortTag}`;
  const capCharH = 10.2;
  const capTextW = measureVectorText(labelText, capCharH, 0.20);
  const capTextX = Math.max(54, Math.round(52 + (capW - 56 - capTextW) / 2));
  drawVectorText(buf, width, height, labelText, capTextX, (height - capCharH) / 2, capCharH, cCapFg, {
    tracking: 0.20,
    strokeR: 0.92,
  });

  // Right panel: 3 Non-Negotiable Gates with color-coded status dots
  const gates = [
    { label: 'HUMAN-VOICE', color: cPrimary },
    { label: 'PLATFORM-NATIVE', color: cSecondary },
    { label: 'SAFE-TO-PUBLISH', color: cSafe },
  ];
  const gateCharH = 10.2;
  const dotR = 4.2;
  const dotGap = 9;
  const itemGap = 24;
  const itemWidths = gates.map((g) => dotR * 2 + dotGap + measureVectorText(g.label, gateCharH, 0.20));
  const totalRightW = itemWidths.reduce((a, b) => a + b, 0) + itemGap * (gates.length - 1);
  let gx = capW + Math.round((width - capW - totalRightW) / 2);

  for (let i = 0; i < gates.length; i++) {
    const g = gates[i];
    const dcx = gx + dotR;
    paintShape(
      buf,
      width,
      height,
      { minX: dcx - dotR - 2, maxX: dcx + dotR + 2, minY: cy - dotR - 2, maxY: cy + dotR + 2 },
      g.color,
      (px, py) => Math.hypot(px - dcx, py - cy) - dotR
    );
    drawVectorText(buf, width, height, g.label, gx + dotR * 2 + dotGap, (height - gateCharH) / 2, gateCharH, cInk, {
      tracking: 0.20,
      strokeR: 0.88,
    });
    gx += itemWidths[i] + itemGap;
  }

  // Divider accent & outer border
  paintShape(buf, width, height, { minX: capW - 2, maxX: capW + 2, minY: 2, maxY: height - 2 }, hexToRgba(palette.primary, 190), (px) => Math.abs(px - capW) - 0.75);
  paintShape(buf, width, height, full, cBorder, (px, py) => Math.abs(sdRoundedRect(px, py, cx, cy, hw, hh, r)) - 1.15);
  return buf;
}

/**
 * Renders the canonical 512x512 Serrated Tax-Stamp Verification Medallion
 * (2x supersampled 1024x1024 -> Lanczos-3 downsample to 512x512) with transparent
 * outer background, 36 serrated teeth, 6 non-clipped perimeter stars, monochrome
 * comic-ink die-cut sticker portrait alpha-composited over themed surface, top
 * identity pill, and bottom verification ribbon pill with geometric checkmark + star.
 */
function renderSealRgba(palette, stickerImg, topLabelOverride, bottomLabelOverride = '3-GATE VERIFIED') {
  const S = 2; // 2x supersampling -> 1024x1024 -> Lanczos-3 downsample to 512x512
  const W = 512 * S;
  const H = 512 * S;
  const cx = 256 * S;
  const cy = 256 * S;
  const buf = new Uint8Array(W * H * 4); // rgba(0,0,0,0) transparent outer canvas
  const full = { minX: 0, maxX: W - 1, minY: 0, maxY: H - 1 };

  const cGround = hexToRgba(palette.sealGround);
  const cSurface = hexToRgba(palette.sealSurface);
  const cInk = hexToRgba(palette.sealInk);
  const cAccent = hexToRgba(palette.sealAccent);
  const cAccent2 = hexToRgba(palette.sealAccent2);
  const cRibbonFill = hexToRgba(palette.sealRibbonFill);
  const cRimOutline = palette.sealRimOutline;
  const cWhite = [255, 255, 255, 255];

  // 1. Outer 36-tooth serrated tax-stamp rosette (rOuter=238, rInner=222, toothDepth=16)
  const rosetteSdf = makePolarStarSdf(cx, cy, 238 * S, 222 * S, 36);
  paintShape(
    buf,
    W,
    H,
    { minX: cx - 242 * S, maxX: cx + 242 * S, minY: cy - 242 * S, maxY: cy + 242 * S },
    cAccent,
    rosetteSdf
  );

  // 2. Verification ring band: filled r=210 in ground, outer ring r=203 (w=5) in accent2,
  //    inner hairline ring r=182 (w=2.5) in accent
  const rBand = 210 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rBand - 3, maxX: cx + rBand + 3, minY: cy - rBand - 3, maxY: cy + rBand + 3 },
    cGround,
    (px, py) => Math.hypot(px - cx, py - cy) - rBand
  );
  const rRing1 = 203 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rRing1 - 8, maxX: cx + rRing1 + 8, minY: cy - rRing1 - 8, maxY: cy + rRing1 + 8 },
    cAccent2,
    (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - rRing1) - 2.5 * S
  );
  const rRing2 = 182 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rRing2 - 6, maxX: cx + rRing2 + 6, minY: cy - rRing2 - 6, maxY: cy + rRing2 + 6 },
    cAccent,
    (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - rRing2) - 1.25 * S
  );

  // 3. 6 perimeter 4-point stars along the open left/right ring arcs at r=192.5
  //    (2, 3, 4, 8, 9, 10 o'clock — omitted behind top/bottom pills so zero clipping)
  for (const i of [0, 1, 5, 6, 7, 11]) {
    const ang = (i * Math.PI * 2) / 12;
    const sx = cx + Math.cos(ang) * (192.5 * S);
    const sy = cy + Math.sin(ang) * (192.5 * S);
    const starCol = i === 0 || i === 6 ? cAccent2 : cAccent;
    const starSdf = makePolarStarSdf(sx, sy, 8.0 * S, 2.8 * S, 4);
    paintShape(
      buf,
      W,
      H,
      { minX: sx - 10 * S, maxX: sx + 10 * S, minY: sy - 10 * S, maxY: sy + 10 * S },
      starCol,
      starSdf
    );
  }

  // 4. Centerpiece circular portrait medallion (r=156 filled with theme surface)
  const rMed = 156 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rMed - 4, maxX: cx + rMed + 4, minY: cy - rMed - 4, maxY: cy + rMed + 4 },
    cSurface,
    (px, py) => Math.hypot(px - cx, py - cy) - rMed
  );

  // Clip canonical monochrome comic-ink die-cut sticker portrait to r=150 and
  // alpha-composite over surface (never overwriting surface with transparent pixels)
  const rClip = 150 * S;
  const charSize = Math.round(280 * S);
  const resizedSticker = resizeRgba(stickerImg.rgba, stickerImg.width, stickerImg.height, charSize, charSize);
  const stickerOx = Math.round(cx - charSize / 2);
  const stickerOy = Math.round(cy - charSize / 2 + 4 * S);
  compositeRgba(
    buf,
    W,
    H,
    resizedSticker,
    charSize,
    charSize,
    stickerOx,
    stickerOy,
    (px, py) => clamp01(0.5 - (Math.hypot(px - cx, py - cy) - rClip))
  );

  // Crisp 4.5px primary-accent outer rim + subtle 1.5px inner hairline
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rMed - 8, maxX: cx + rMed + 8, minY: cy - rMed - 8, maxY: cy + rMed + 8 },
    cAccent,
    (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - rMed) - 2.25 * S
  );
  const rInnerRim = 149 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: cx - rInnerRim - 5, maxX: cx + rInnerRim + 5, minY: cy - rInnerRim - 5, maxY: cy + rInnerRim + 5 },
    cRimOutline,
    (px, py) => Math.abs(Math.hypot(px - cx, py - cy) - rInnerRim) - 0.75 * S
  );

  // 5. Top identity pill: x=103..409 (w=306, h=40, rx=20), y=54..94
  const topW = 306 * S;
  const topH = 40 * S;
  const topCy = (54 + 20) * S;
  const topHw = topW * 0.5;
  const topHh = topH * 0.5;
  const topR = 20 * S;
  const topBounds = {
    minX: cx - topHw - 6 * S,
    maxX: cx + topHw + 6 * S,
    minY: topCy - topHh - 6 * S,
    maxY: topCy + topHh + 6 * S,
  };
  paintShape(buf, W, H, topBounds, cGround, (px, py) => sdRoundedRect(px, py, cx, topCy, topHw, topHh, topR));
  paintShape(
    buf,
    W,
    H,
    topBounds,
    cAccent,
    (px, py) => Math.abs(sdRoundedRect(px, py, cx, topCy, topHw, topHh, topR)) - 1.5 * S
  );

  const topLabel = topLabelOverride || `CLOUTCHASER · ${palette.shortTag}`;
  const topCharH = 13.6 * S;
  const topTextW = measureMonoVectorText(topLabel, topCharH);
  drawMonoVectorText(buf, W, H, topLabel, cx - topTextW * 0.5, topCy - topCharH * 0.5, topCharH, cInk, {
    strokeR: 1.25 * S,
  });

  // 6. Bottom verification ribbon pill: x=100..412 (w=312, h=44, rx=22), y=406..450
  const botW = 312 * S;
  const botH = 44 * S;
  const botCy = (406 + 22) * S;
  const botHw = botW * 0.5;
  const botHh = botH * 0.5;
  const botR = 22 * S;
  const botBounds = {
    minX: cx - botHw - 6 * S,
    maxX: cx + botHw + 6 * S,
    minY: botCy - botHh - 6 * S,
    maxY: botCy + botHh + 6 * S,
  };
  paintShape(buf, W, H, botBounds, cRibbonFill, (px, py) => sdRoundedRect(px, py, cx, botCy, botHw, botHh, botR));
  paintShape(
    buf,
    W,
    H,
    botBounds,
    cGround,
    (px, py) => Math.abs(sdRoundedRect(px, py, cx, botCy, botHw, botHh, botR)) - 1.75 * S
  );

  const botLabel = bottomLabelOverride || '3-GATE VERIFIED';
  const botCharH = 14.5 * S;
  const botTextW = measureMonoVectorText(botLabel, botCharH);
  const checkW = 14 * S;
  const starW = 14.4 * S;
  const gap = 12 * S;
  const totalRibbonW = checkW + gap + botTextW + gap + starW;
  const startX = cx - totalRibbonW * 0.5;

  // Geometric vector checkmark (left) in #FFFFFF
  const ckX = startX;
  const ckP0 = [ckX, botCy + 1.0 * S];
  const ckP1 = [ckX + 4.5 * S, botCy + 5.5 * S];
  const ckP2 = [ckX + 13.0 * S, botCy - 5.5 * S];
  const ckHalfW = 1.45 * S;
  paintShape(
    buf,
    W,
    H,
    { minX: ckX - 4 * S, maxX: ckX + 17 * S, minY: botCy - 10 * S, maxY: botCy + 10 * S },
    cWhite,
    (px, py) =>
      Math.min(
        sdSegment(px, py, ckP0[0], ckP0[1], ckP1[0], ckP1[1]),
        sdSegment(px, py, ckP1[0], ckP1[1], ckP2[0], ckP2[1])
      ) - ckHalfW
  );

  // Centered bold uppercase monospace verification label in #FFFFFF
  const textX = startX + checkW + gap;
  drawMonoVectorText(buf, W, H, botLabel, textX, botCy - botCharH * 0.5, botCharH, cWhite, {
    strokeR: 1.38 * S,
  });

  // Geometric vector 4-point star (right) in #FFFFFF
  const starCx = textX + botTextW + gap + starW * 0.5;
  const ribbonStarSdf = makePolarStarSdf(starCx, botCy, 7.2 * S, 2.5 * S, 4);
  paintShape(
    buf,
    W,
    H,
    { minX: starCx - 10 * S, maxX: starCx + 10 * S, minY: botCy - 10 * S, maxY: botCy + 10 * S },
    cWhite,
    ribbonStarSdf
  );

  // Lanczos-3 downsample 1024x1024 -> 512x512
  return downsampleLanczos3Rgba(buf, W, H, 512, 512);
}

/**
 * Renders a dark-squircle app icon (1024px / 512px) from the refreshed Dec 7
 * die-cut sticker portrait (`victoria-sticker.png` / `victor-sticker.png`).
 */
function renderAppIconRgba(size, palette, stickerImg) {
  const rgba = new Uint8Array(size * size * 4);
  const halfSquircle = 492;
  const scale = CANVAS / size;
  const aaWidth = Math.max(0.014, (2.0 * scale) / halfSquircle);

  const [bg0R, bg0G, bg0B] = hexToRgb(palette.bg0);
  const [bg1R, bg1G, bg1B] = hexToRgb(palette.bg1);
  const [priR, priG, priB] = hexToRgb(palette.primary);
  const [secR, secG, secB] = hexToRgb(palette.secondary);

  for (let py = 0; py < size; py++) {
    const cy = (py + 0.5) * scale;
    const rowOff = py * size;
    for (let px = 0; px < size; px++) {
      const cx = (px + 0.5) * scale;
      const idx = rowOff + px;
      const m = squircleMetric(cx, cy, halfSquircle);
      const sqAlpha = Math.max(0, Math.min(1, (1 + aaWidth - m) / (2 * aaWidth)));
      if (sqAlpha <= 0) continue;

      const gradT = clamp01((cx * 0.35 + cy * 0.93 - 100) / 1080);
      let r = bg0R * (1 - gradT) + bg1R * gradT;
      let g = bg0G * (1 - gradT) + bg1G * gradT;
      let b = bg0B * (1 - gradT) + bg1B * gradT;

      const d1 = Math.hypot(cx - 240, cy - 220);
      if (d1 < 420) {
        const t1 = 1 - d1 / 420;
        const a1 = t1 * t1 * 0.16;
        r = r * (1 - a1) + priR * a1;
        g = g * (1 - a1) + priG * a1;
        b = b * (1 - a1) + priB * a1;
      }
      const d2 = Math.hypot(cx - 800, cy - 800);
      if (d2 < 420) {
        const t2 = 1 - d2 / 420;
        const a2 = t2 * t2 * 0.18;
        r = r * (1 - a2) + secR * a2;
        g = g * (1 - a2) + secG * a2;
        b = b * (1 - a2) + secB * a2;
      }

      const out = idx * 4;
      rgba[out] = clampByte(r);
      rgba[out + 1] = clampByte(g);
      rgba[out + 2] = clampByte(b);
      rgba[out + 3] = clampByte(sqAlpha * 255);
    }
  }

  const charSize = Math.round(size * 0.88);
  const resized = resizeRgba(stickerImg.rgba, stickerImg.width, stickerImg.height, charSize, charSize);
  const offset = Math.round((size - charSize) / 2);
  compositeRgba(rgba, size, size, resized, charSize, charSize, offset, offset, (px, py) => {
    const m = squircleMetric(px * scale, py * scale, halfSquircle - 6);
    return clamp01((1 + aaWidth - m) / (2 * aaWidth));
  });

  return rgba;
}

// ---------------------------------------------------------------------------
// 6. Standards-Compliant Binary Encoders (RGBA PNG + Multi-Resolution ICO)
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
    PNG_MAGIC,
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

function makePortraitDataUri(img, size) {
  const resized = resizeRgba(img.rgba, img.width, img.height, size, size);
  const png = encodePng(size, size, resized);
  return `data:image/png;base64,${png.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// 7. Portrait-Embedded Crisp Vector SVG Builders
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

export function buildLogoSvg(palette, cPathD, hornPathD, starPathD, subtitleOverride, portraitDataUri = '') {
  const subtitle = subtitleOverride || palette.subtitle;
  const gradId = escapeXml(`cc-bg-${palette.id}`);
  const clipId = escapeXml(`cc-logo-clip-${palette.id}`);
  const ariaLabel = escapeXml(`CloutChaser — ${subtitle}`);
  const titleText = escapeXml(`CloutChaser (${palette.displayName} · ${palette.theme})`);

  const emblemMarkup = portraitDataUri
    ? `  <g clip-path="url(#${clipId})">
    <image href="${escapeXml(portraitDataUri)}" x="24" y="24" width="84" height="84" preserveAspectRatio="xMidYMid meet" />
  </g>`
    : `  <g transform="translate(20, 20) scale(0.0898)">
    <path d="${escapeXml(hornPathD)}" fill="${escapeXml(palette.primary)}" opacity="0.94" />
    <path d="${escapeXml(cPathD)}" fill="${escapeXml(palette.ink)}" />
    <path d="${escapeXml(starPathD)}" fill="${escapeXml(palette.star)}" />
  </g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 132" width="540" height="132" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <defs>
    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${escapeXml(palette.bg0)}" />
      <stop offset="100%" stop-color="${escapeXml(palette.bg1)}" />
    </linearGradient>
    <clipPath id="${clipId}">
      <rect x="22" y="22" width="88" height="88" rx="20" />
    </clipPath>
  </defs>
  <rect x="2" y="2" width="536" height="128" rx="18" fill="url(#${gradId})" stroke="${escapeXml(palette.border)}" stroke-width="2" />
  <rect x="20" y="20" width="92" height="92" rx="22" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.primary)}" stroke-width="1.8" />
${emblemMarkup}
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

export function buildPortraitSvg(palette, portraitDataUri = '') {
  const gradId = escapeXml(`cc-port-${palette.id}`);
  const clipId = escapeXml(`cc-clip-${palette.id}`);
  const ariaLabel = escapeXml(`CloutChaser — ${palette.displayName} (${palette.theme})`);
  const titleText = escapeXml(`${palette.displayName} (${palette.theme})`);
  const apertureContent = portraitDataUri
    ? `<image href="${escapeXml(portraitDataUri)}" x="96" y="82" width="320" height="320" preserveAspectRatio="xMidYMid meet" />`
    : `<circle cx="256" cy="242" r="96" fill="${escapeXml(palette.softBg)}" />`;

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
    ${apertureContent}
  </g>
  <g transform="translate(384, 58) scale(2.6)">
    <path d="${NORTH_STAR_24}" fill="${escapeXml(palette.star)}" />
  </g>
  <rect x="112" y="420" width="288" height="40" rx="20" fill="${escapeXml(palette.capBg)}" />
  <text x="256" y="445" text-anchor="middle" fill="${escapeXml(palette.capFg)}" font-family="${UI_FONT_STACK}" font-size="14" font-weight="700" letter-spacing="2">${escapeXml(palette.displayName)}</text>
</svg>
`;
}

export function buildBadgeSvg(palette, labelOverride, portraitDataUri = '') {
  const capLabel = labelOverride || `CLOUTCHASER · ${palette.shortTag}`;
  const ariaLabel = escapeXml(`${capLabel} — HUMAN-VOICE · PLATFORM-NATIVE · SAFE-TO-PUBLISH`);
  const titleText = escapeXml(`${capLabel} · Gates Badge (${palette.theme})`);
  const avatarMarkup = portraitDataUri
    ? `  <image href="${escapeXml(portraitDataUri)}" x="8" y="5" width="36" height="36" preserveAspectRatio="xMidYMid meet" />`
    : `  <g transform="translate(13, 13) scale(0.84)">
    <path d="${NORTH_STAR_24}" fill="${escapeXml(palette.star)}" />
  </g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 46" width="640" height="46" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
  <rect x="1" y="1" width="638" height="44" rx="9" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.border)}" stroke-width="1.5" />
  <path d="M10 1 H234 V45 H10 Q1 45 1 36 V10 Q1 1 10 1 Z" fill="${escapeXml(palette.capBg)}" />
${avatarMarkup}
  <text x="52" y="27" fill="${escapeXml(palette.capFg)}" font-family="${UI_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.0">${escapeXml(capLabel)}</text>
  <text x="437" y="27" text-anchor="middle" fill="${escapeXml(palette.ink)}" font-family="${UI_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.0">${escapeXml('HUMAN-VOICE · PLATFORM-NATIVE · SAFE-TO-PUBLISH')}</text>
</svg>
`;
}

/**
 * Builds an exact-parity 512x512 serrated tax-stamp verification seal SVG by wrapping
 * the lossless 512x512 PNG medallion artwork (pixel-identical to its paired seal*.png).
 */
export function buildSealSvg(palette, personaTagOverride, sealPngDataUri = '') {
  const personaTag = personaTagOverride || `CLOUTCHASER · ${palette.shortTag}`;
  const themeLabel = palette.theme === 'dark' ? 'Dark' : 'Light';
  const ariaLabel = escapeXml(
    `CloutChaser ${personaTag} 512x512 serrated verification seal: Human-Voice, Platform-Native, Safe-to-Publish (${themeLabel})`
  );
  const titleText = escapeXml(
    `CloutChaser Verification Seal — ${personaTag} · 3-Gate Verified (${themeLabel})`
  );
  const imageMarkup = sealPngDataUri
    ? `  <image href="${escapeXml(sealPngDataUri)}" x="0" y="0" width="512" height="512" />\n`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="${ariaLabel}">
  <title>${titleText}</title>
${imageMarkup}</svg>
`;
}

// ---------------------------------------------------------------------------
// 8. Safe Output Guard & Main Build Entrypoint (Derived Assets from Dec 7 Portraits)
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

function loadSourcePortrait(resolvedRoot, relPath) {
  const primaryPath = path.join(resolvedRoot, relPath);
  const fallbackPath = path.join(ROOT, relPath);
  const chosen = fs.existsSync(primaryPath) ? primaryPath : fallbackPath;
  const stopDir = chosen === primaryPath ? resolvedRoot : ROOT;
  assertNoAncestorSymlinks(chosen, `source portrait (${relPath})`, stopDir);
  assertNotSymlinkIfExists(chosen, `source portrait (${relPath})`, 'file');
  return decodePng(fs.readFileSync(chosen));
}

export function buildAllAssets(rootDir = ROOT) {
  const resolvedRoot = path.resolve(rootDir);
  const assetsDir = path.join(resolvedRoot, 'assets');
  const iconsDir = path.join(assetsDir, 'icons');
  assertNoAncestorSymlinks(resolvedRoot, 'assets root directory');
  assertNotSymlinkIfExists(assetsDir, 'assets directory', 'dir');
  assertNotSymlinkIfExists(iconsDir, 'assets/icons directory', 'dir');
  fs.mkdirSync(iconsDir, { recursive: true });

  // Load canonical Dec 7 Option A Creator Duo portraits (never overwritten here)
  const victoriaLightImg = loadSourcePortrait(resolvedRoot, 'assets/victoria.png');
  const victoriaDarkImg = loadSourcePortrait(resolvedRoot, 'assets/victoria-dark.png');
  const victoriaStickerImg = loadSourcePortrait(resolvedRoot, 'assets/victoria-sticker.png');
  const victorLightImg = loadSourcePortrait(resolvedRoot, 'assets/victor.png');
  const victorDarkImg = loadSourcePortrait(resolvedRoot, 'assets/victor-dark.png');
  const victorStickerImg = loadSourcePortrait(resolvedRoot, 'assets/victor-sticker.png');

  const cPoly = buildDidotCPolygon(false);
  const starPoly = buildNorthStarPolygon(760, 736, 216);
  const victoriaHorn = buildBroadcastHornPolygon('victoria');
  const victorHorn = buildBroadcastHornPolygon('victor');

  const cPathD = polygonToSvgPath(cPoly);
  const starPathD = polygonToSvgPath(starPoly);
  const victoriaHornD = polygonToSvgPath(victoriaHorn);
  const victorHornD = polygonToSvgPath(victorHorn);

  // Embedded PNG data URIs sized cleanly for each SVG surface
  const victoriaLogoLightUri = makePortraitDataUri(victoriaLightImg, 160);
  const victoriaLogoDarkUri = makePortraitDataUri(victoriaDarkImg, 160);
  const victoriaPortLightUri = makePortraitDataUri(victoriaLightImg, 320);
  const victoriaPortDarkUri = makePortraitDataUri(victoriaDarkImg, 320);
  const victorPortLightUri = makePortraitDataUri(victorLightImg, 320);
  const victorPortDarkUri = makePortraitDataUri(victorDarkImg, 320);
  const victoriaBadgeUri = makePortraitDataUri(victoriaDarkImg, 72);
  const victorBadgeUri = makePortraitDataUri(victorDarkImg, 72);

  // 1. Primary Logo Emblems (512x512, Daylight Studio Light + Native Dark Feed Dark)
  const logoLight512 = renderLogoRgba(512, PALETTES.victoriaLight, victoriaLightImg);
  const logoDark512 = renderLogoRgba(512, PALETTES.victoriaDark, victoriaDarkImg);
  const pngLogoLight = encodePng(512, 512, logoLight512);
  const pngLogoDark = encodePng(512, 512, logoDark512);

  // 2. Gates Badges (780x48, Victoria default & Victor, Light & Dark)
  const badgeLightPng = encodePng(780, 48, renderBadgeRgba(780, 48, PALETTES.victoriaLight, victoriaDarkImg, 'CLOUTCHASER · VICTORIA'));
  const badgeDarkPng = encodePng(780, 48, renderBadgeRgba(780, 48, PALETTES.victoriaDark, victoriaDarkImg, 'CLOUTCHASER · VICTORIA'));
  const badgeVictorLightPng = encodePng(780, 48, renderBadgeRgba(780, 48, PALETTES.victorLight, victorDarkImg, 'CLOUTCHASER · VICTOR'));
  const badgeVictorDarkPng = encodePng(780, 48, renderBadgeRgba(780, 48, PALETTES.victorDark, victorDarkImg, 'CLOUTCHASER · VICTOR'));

  // 3. Canonical 512x512 Serrated Tax-Stamp Verification Seals (Light-identity default = Victoria Light)
  //    2x supersampled 1024x1024 -> Lanczos-3 downsample to 512x512, exact PNG/SVG parity
  const sealLightPng = encodePng(512, 512, renderSealRgba(PALETTES.victoriaLight, victoriaStickerImg, 'CLOUTCHASER · VICTORIA'));
  const sealDarkPng = encodePng(512, 512, renderSealRgba(PALETTES.victoriaDark, victoriaStickerImg, 'CLOUTCHASER · VICTORIA'));
  const sealVictorLightPng = encodePng(512, 512, renderSealRgba(PALETTES.victorLight, victorStickerImg, 'CLOUTCHASER · VICTOR'));
  const sealVictorDarkPng = encodePng(512, 512, renderSealRgba(PALETTES.victorDark, victorStickerImg, 'CLOUTCHASER · VICTOR'));

  const sealLightSvgBuf = Buffer.from(
    buildSealSvg(PALETTES.victoriaLight, 'CLOUTCHASER · VICTORIA', `data:image/png;base64,${sealLightPng.toString('base64')}`),
    'utf8'
  );
  const sealDarkSvgBuf = Buffer.from(
    buildSealSvg(PALETTES.victoriaDark, 'CLOUTCHASER · VICTORIA', `data:image/png;base64,${sealDarkPng.toString('base64')}`),
    'utf8'
  );
  const sealVictorLightSvgBuf = Buffer.from(
    buildSealSvg(PALETTES.victorLight, 'CLOUTCHASER · VICTOR', `data:image/png;base64,${sealVictorLightPng.toString('base64')}`),
    'utf8'
  );
  const sealVictorDarkSvgBuf = Buffer.from(
    buildSealSvg(PALETTES.victorDark, 'CLOUTCHASER · VICTOR', `data:image/png;base64,${sealVictorDarkPng.toString('base64')}`),
    'utf8'
  );

  // 4. App Icon Suite & 6-Frame Multi-Resolution Favicons (derived from refreshed Dec 7 stickers)
  const iconVictoria1024 = renderAppIconRgba(1024, PALETTES.victoriaDark, victoriaStickerImg);
  const iconVictoria512 = resizeRgba(iconVictoria1024, 1024, 1024, 512, 512);
  const iconVictor512 = renderAppIconRgba(512, PALETTES.victorDark, victorStickerImg);

  const rgba16 = resizeRgba(iconVictoria1024, 1024, 1024, 16, 16);
  const rgba32 = resizeRgba(iconVictoria1024, 1024, 1024, 32, 32);
  const rgba48 = resizeRgba(iconVictoria1024, 1024, 1024, 48, 48);
  const rgba64 = resizeRgba(iconVictoria1024, 1024, 1024, 64, 64);
  const rgba128 = resizeRgba(iconVictoria1024, 1024, 1024, 128, 128);
  const rgba180 = resizeRgba(iconVictoria1024, 1024, 1024, 180, 180);
  const rgba192 = resizeRgba(iconVictoria1024, 1024, 1024, 192, 192);
  const rgba256 = resizeRgba(iconVictoria1024, 1024, 1024, 256, 256);

  const png16 = encodePng(16, 16, rgba16);
  const png32 = encodePng(32, 32, rgba32);
  const png48 = encodePng(48, 48, rgba48);
  const png180 = encodePng(180, 180, rgba180);
  const png192 = encodePng(192, 192, rgba192);
  const png256 = encodePng(256, 256, rgba256);
  const pngIcon512 = encodePng(512, 512, iconVictoria512);
  const pngIcon1024 = encodePng(1024, 1024, iconVictoria1024);
  const pngIconVictor512 = encodePng(512, 512, iconVictor512);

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
    ['assets/logo.svg', Buffer.from(buildLogoSvg(PALETTES.victoriaLight, cPathD, victoriaHornD, starPathD, 'VIRAL VIC (VICTORIA ↔ VICTOR) · DAYLIGHT STUDIO', victoriaLogoLightUri), 'utf8')],
    ['assets/logo-dark.svg', Buffer.from(buildLogoSvg(PALETTES.victoriaDark, cPathD, victoriaHornD, starPathD, 'VIRAL VIC (VICTORIA ↔ VICTOR) · NATIVE DARK FEED', victoriaLogoDarkUri), 'utf8')],
    ['assets/logo.png', pngLogoLight],
    ['assets/logo-dark.png', pngLogoDark],

    // Framed Portrait SVGs — Victoria & Victor, Light & Dark
    ['assets/victoria.svg', Buffer.from(buildPortraitSvg(PALETTES.victoriaLight, victoriaPortLightUri), 'utf8')],
    ['assets/victoria-dark.svg', Buffer.from(buildPortraitSvg(PALETTES.victoriaDark, victoriaPortDarkUri), 'utf8')],
    ['assets/victor.svg', Buffer.from(buildPortraitSvg(PALETTES.victorLight, victorPortLightUri), 'utf8')],
    ['assets/victor-dark.svg', Buffer.from(buildPortraitSvg(PALETTES.victorDark, victorPortDarkUri), 'utf8')],

    // Gate Badges — Default (Victoria) & Victor, Light & Dark
    ['assets/badge.svg', Buffer.from(buildBadgeSvg(PALETTES.victoriaLight, 'CLOUTCHASER · VICTORIA', victoriaBadgeUri), 'utf8')],
    ['assets/badge-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.victoriaDark, 'CLOUTCHASER · VICTORIA', victoriaBadgeUri), 'utf8')],
    ['assets/badge.png', badgeLightPng],
    ['assets/badge-dark.png', badgeDarkPng],
    ['assets/badge-victor.svg', Buffer.from(buildBadgeSvg(PALETTES.victorLight, 'CLOUTCHASER · VICTOR', victorBadgeUri), 'utf8')],
    ['assets/badge-victor-dark.svg', Buffer.from(buildBadgeSvg(PALETTES.victorDark, 'CLOUTCHASER · VICTOR', victorBadgeUri), 'utf8')],
    ['assets/badge-victor.png', badgeVictorLightPng],
    ['assets/badge-victor-dark.png', badgeVictorDarkPng],

    // Canonical 512x512 Verification Seals — Light-Identity Default (Victoria) + Explicit Light/Dark & Dual-Variant Twins
    ['assets/seal.svg', sealLightSvgBuf],
    ['assets/seal-light.svg', sealLightSvgBuf],
    ['assets/seal-dark.svg', sealDarkSvgBuf],
    ['assets/seal.png', sealLightPng],
    ['assets/seal-light.png', sealLightPng],
    ['assets/seal-dark.png', sealDarkPng],
    ['assets/seal-victoria.svg', sealLightSvgBuf],
    ['assets/seal-victoria-light.svg', sealLightSvgBuf],
    ['assets/seal-victoria-dark.svg', sealDarkSvgBuf],
    ['assets/seal-victoria.png', sealLightPng],
    ['assets/seal-victoria-light.png', sealLightPng],
    ['assets/seal-victoria-dark.png', sealDarkPng],
    ['assets/seal-victor.svg', sealVictorLightSvgBuf],
    ['assets/seal-victor-light.svg', sealVictorLightSvgBuf],
    ['assets/seal-victor-dark.svg', sealVictorDarkSvgBuf],
    ['assets/seal-victor.png', sealVictorLightPng],
    ['assets/seal-victor-light.png', sealVictorLightPng],
    ['assets/seal-victor-dark.png', sealVictorDarkPng],

    // Icon Suite & 6-Frame Multi-Resolution Favicons
    ['assets/icons/favicon-16x16.png', png16],
    ['assets/icons/favicon-32x32.png', png32],
    ['assets/icons/favicon-48x48.png', png48],
    ['assets/icons/apple-touch-icon.png', png180],
    ['assets/icons/icon-192.png', png192],
    ['assets/icons/icon-512.png', pngIcon512],
    ['assets/icons/icon-1024.png', pngIcon1024],
    ['assets/icons/icon-victoria-512.png', pngIcon512],
    ['assets/icons/icon-victor-512.png', pngIconVictor512],
    ['assets/favicon.ico', icoBuf],
    ['favicon.ico', icoBuf],
  ];

  // Validate all targets before writing anything (fail-closed, zero partial writes)
  const targets = outputs.map(([relPath, buf]) => ({
    relPath,
    buf,
    dest: assertSafeTarget(path.join(resolvedRoot, relPath), resolvedRoot),
  }));

  const written = [];
  for (const { relPath, buf, dest } of targets) {
    writeAtomicNoFollow(dest, buf, `visual asset (${relPath})`, 0o644, resolvedRoot);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  const results = buildAllAssets(ROOT);
  console.log(`Generated ${results.length} CloutChaser Multi-Theme derived visual brand assets:`);
  for (const r of results) {
    console.log(`  - ${r.path.padEnd(36)} ${String(r.bytes).padStart(7)} bytes`);
  }
}
