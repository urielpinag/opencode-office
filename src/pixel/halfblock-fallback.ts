import type { NativeImage } from "@opentui/core";

export interface HalfBlockSpan {
  text: string;
  fg: string;
  bg: string;
}

export type HalfBlockRow = HalfBlockSpan[];

const BACKDROP_R = 15;
const BACKDROP_G = 20;
const BACKDROP_B = 30;

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function sampleBoxRgbaOverBackdrop(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number
): string {
  const x0 = Math.max(0, Math.min(srcW - 1, xStart));
  const x1 = Math.max(x0 + 1, Math.min(srcW, xEnd));
  const y0 = Math.max(0, Math.min(srcH - 1, yStart));
  const y1 = Math.max(y0 + 1, Math.min(srcH, yEnd));

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  for (let py = y0; py < y1; py++) {
    let idx = (py * srcW + x0) * 4;
    for (let px = x0; px < x1; px++, idx += 4) {
      const a = rgba[idx + 3] / 255;
      rSum += rgba[idx] * a + BACKDROP_R * (1 - a);
      gSum += rgba[idx + 1] * a + BACKDROP_G * (1 - a);
      bSum += rgba[idx + 2] * a + BACKDROP_B * (1 - a);
      count++;
    }
  }

  return rgbToHex(
    Math.round(rSum / count),
    Math.round(gSum / count),
    Math.round(bSum / count)
  );
}

/**
 * Downsamples an RGBA buffer using box-filtered averaging + straight-alpha
 * compositing over a dark backdrop into merged upper-half-block ('▀') spans.
 */
export function rgbaToHalfBlockRows(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  cols: number,
  rows: number
): HalfBlockRow[] {
  const safeCols = Math.max(1, Math.floor(cols));
  const safeRows = Math.max(1, Math.floor(rows));
  const out: HalfBlockRow[] = [];

  for (let row = 0; row < safeRows; row++) {
    const pyTopStart = Math.floor(((row * 2) / (safeRows * 2)) * srcH);
    const pyTopEnd = Math.max(
      pyTopStart + 1,
      Math.floor(((row * 2 + 1) / (safeRows * 2)) * srcH)
    );
    const pyBotStart = Math.min(srcH - 1, pyTopEnd);
    const pyBotEnd = Math.max(
      pyBotStart + 1,
      Math.floor(((row * 2 + 2) / (safeRows * 2)) * srcH)
    );

    const spans: HalfBlockSpan[] = [];
    let curFg = "";
    let curBg = "";
    let curText = "";

    for (let col = 0; col < safeCols; col++) {
      const pxStart = Math.floor((col / safeCols) * srcW);
      const pxEnd = Math.max(pxStart + 1, Math.floor(((col + 1) / safeCols) * srcW));

      const fg = sampleBoxRgbaOverBackdrop(
        rgba,
        srcW,
        srcH,
        pxStart,
        pxEnd,
        pyTopStart,
        pyTopEnd
      );
      const bg = sampleBoxRgbaOverBackdrop(
        rgba,
        srcW,
        srcH,
        pxStart,
        pxEnd,
        pyBotStart,
        pyBotEnd
      );

      if (fg === curFg && bg === curBg) {
        curText += "▀";
      } else {
        if (curText.length > 0) {
          spans.push({ text: curText, fg: curFg, bg: curBg });
        }
        curFg = fg;
        curBg = bg;
        curText = "▀";
      }
    }

    if (curText.length > 0) {
      spans.push({ text: curText, fg: curFg, bg: curBg });
    }
    out.push(spans);
  }

  return out;
}

export function nativeImageToHalfBlocks(
  image: NativeImage,
  cols: number,
  rows: number
): HalfBlockRow[] {
  const raw = image.takeRaw();
  try {
    return rgbaToHalfBlockRows(raw.data, raw.width, raw.height, cols, rows);
  } finally {
    raw.dispose();
  }
}
