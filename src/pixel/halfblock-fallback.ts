import type { NativeImage } from "@opentui/core";

export interface HalfBlockSpan {
  text: string;
  fg: string;
  bg: string;
}

export type HalfBlockRow = HalfBlockSpan[];

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Downsamples an RGBA buffer into merged upper-half-block ('▀') spans
 * so pure <text> cells can render cleanly behind translucent modal dialogs.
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
    const pyTop = Math.min(
      srcH - 1,
      Math.floor(((row * 2) / (safeRows * 2)) * srcH)
    );
    const pyBot = Math.min(
      srcH - 1,
      Math.floor(((row * 2 + 1) / (safeRows * 2)) * srcH)
    );

    const spans: HalfBlockSpan[] = [];
    let curFg = "";
    let curBg = "";
    let curText = "";

    for (let col = 0; col < safeCols; col++) {
      const px = Math.min(srcW - 1, Math.floor((col / safeCols) * srcW));
      const topIdx = (pyTop * srcW + px) * 4;
      const botIdx = (pyBot * srcW + px) * 4;

      const fg = rgbToHex(rgba[topIdx], rgba[topIdx + 1], rgba[topIdx + 2]);
      const bg = rgbToHex(rgba[botIdx], rgba[botIdx + 1], rgba[botIdx + 2]);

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
