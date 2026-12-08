import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const PLACEHOLDER_CHAR = "\u{10EEEE}";

const DIACRITIC_CODEPOINTS: readonly number[] = [
  0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f, 0x0346, 0x034a,
  0x034b, 0x034c, 0x0350, 0x0351, 0x0352, 0x0357, 0x035b, 0x0363, 0x0364, 0x0365,
  0x0366, 0x0367, 0x0368, 0x0369, 0x036a, 0x036b, 0x036c, 0x036d, 0x036e, 0x036f,
  0x0483, 0x0484, 0x0485, 0x0486, 0x0487, 0x0592, 0x0593, 0x0594, 0x0595, 0x0597,
  0x0598, 0x0599, 0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1, 0x05a8, 0x05a9,
  0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611, 0x0612, 0x0613, 0x0614, 0x0615,
  0x0616, 0x0617, 0x0657, 0x0658, 0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6,
  0x06d7, 0x06d8, 0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2,
  0x06e4, 0x06e7, 0x06e8, 0x06eb, 0x06ec, 0x0730, 0x0732, 0x0733, 0x0735, 0x0736,
  0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743, 0x0745, 0x0747, 0x0749, 0x074a,
  0x07eb, 0x07ec, 0x07ed, 0x07ee, 0x07ef, 0x07f0, 0x07f1, 0x07f3, 0x0816, 0x0817,
  0x0818, 0x0819, 0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822,
  0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a, 0x082b, 0x082c, 0x082d, 0x0951,
  0x0953, 0x0954, 0x0f82, 0x0f83, 0x0f86, 0x0f87, 0x135d, 0x135e, 0x135f, 0x17dd,
  0x193a, 0x1a17, 0x1a75, 0x1a76, 0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c,
  0x1b6b, 0x1b6d, 0x1b6e, 0x1b6f, 0x1b70, 0x1b71, 0x1b72, 0x1b73, 0x1cd0, 0x1cd1,
  0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4, 0x1dc5, 0x1dc6,
  0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1, 0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5,
  0x1dd6, 0x1dd7, 0x1dd8, 0x1dd9, 0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf,
  0x1de0, 0x1de1, 0x1de2, 0x1de3, 0x1de4, 0x1de5, 0x1de6, 0x1dfe, 0x20d0, 0x20d1,
  0x20d4, 0x20d5, 0x20d6, 0x20d7, 0x20db, 0x20dc, 0x20e1, 0x20e7, 0x20e9, 0x20f0,
  0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2, 0x2de3, 0x2de4, 0x2de5, 0x2de6,
  0x2de7, 0x2de8, 0x2de9, 0x2dea, 0x2deb, 0x2dec, 0x2ded, 0x2dee, 0x2def, 0x2df0,
  0x2df1, 0x2df2, 0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8, 0x2df9, 0x2dfa,
  0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d, 0xa6f0, 0xa6f1,
  0xa8e0, 0xa8e1, 0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5, 0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9,
  0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed, 0xa8ee, 0xa8ef, 0xa8f0, 0xa8f1, 0xaab0, 0xaab2,
  0xaab3, 0xaab7, 0xaab8, 0xaabe, 0xaabf, 0xaac1, 0xfe20, 0xfe21, 0xfe22, 0xfe23,
  0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186, 0x1d187, 0x1d188,
  0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac, 0x1d1ad, 0x1d242, 0x1d243, 0x1d244,
];

export const KITTY_DIACRITICS: readonly string[] = DIACRITIC_CODEPOINTS.map((cp) =>
  String.fromCodePoint(cp)
);

export function idToHexColor(id: number): string {
  return "#" + (id & 0xffffff).toString(16).padStart(6, "0");
}

export function allocateImageIdPair(): readonly [number, number] {
  const base = 0x100000 + Math.floor(Math.random() * 0xeefffe);
  return [base, base + 1];
}

export function wrapTmuxPassthrough(seq: string): string {
  return "\x1bPtmux;" + seq.replace(/\x1b/g, "\x1b\x1b") + "\x1b\\";
}

export function canUseLocalFileTransfer(
  env: Record<string, string | undefined> = process.env
): boolean {
  return !(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);
}

export function computeFittedGrid(
  boxW: number,
  boxH: number,
  srcW: number,
  srcH: number,
  cellAspect = 2
): { cols: number; rows: number } {
  const maxDim = KITTY_DIACRITICS.length;
  const clampedW = Math.max(1, Math.min(maxDim, Math.floor(boxW)));
  const clampedH = Math.max(1, Math.min(maxDim, Math.floor(boxH)));
  if (srcW <= 0 || srcH <= 0) {
    return { cols: clampedW, rows: clampedH };
  }
  const aspect = cellAspect > 0 ? cellAspect : 2;
  const displayAspect = (srcW / srcH) * aspect;
  const scale = Math.min(clampedW / displayAspect, clampedH);
  const cols = Math.max(1, Math.min(clampedW, Math.round(displayAspect * scale)));
  const rows = Math.max(1, Math.min(clampedH, Math.round(scale)));
  return { cols, rows };
}

export function buildPlaceholderRows(cols: number, rows: number): string[] {
  const maxDim = KITTY_DIACRITICS.length;
  const safeCols = Math.max(1, Math.min(maxDim, Math.floor(cols)));
  const safeRows = Math.max(1, Math.min(maxDim, Math.floor(rows)));
  const lines: string[] = [];
  for (let r = 0; r < safeRows; r++) {
    const rowDiacritic = KITTY_DIACRITICS[r];
    let row = "";
    for (let c = 0; c < safeCols; c++) {
      row += PLACEHOLDER_CHAR + rowDiacritic + KITTY_DIACRITICS[c];
    }
    lines.push(row);
  }
  return lines;
}

export function buildVirtualFileUploadSequence(params: {
  id: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  filePath: string;
  inTmux: boolean;
}): string {
  const b64Path = Buffer.from(params.filePath, "utf8").toString("base64");
  const seq = `\x1b_Ga=T,U=1,f=32,s=${params.width},v=${params.height},t=f,i=${params.id},c=${params.cols},r=${params.rows},q=2;${b64Path}\x1b\\`;
  return params.inTmux ? wrapTmuxPassthrough(seq) : seq;
}

export function buildVirtualUploadSequence(params: {
  id: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  rgba: Uint8Array;
  inTmux: boolean;
  chunkSize?: number;
}): string {
  const compressed = zlib.deflateSync(params.rgba, { level: 1 });
  const b64 = compressed.toString("base64");
  const chunkLen = Math.max(256, params.chunkSize ?? 2048);
  const parts: string[] = [];

  for (let offset = 0, idx = 0; offset < b64.length; offset += chunkLen, idx++) {
    const chunk = b64.slice(offset, offset + chunkLen);
    const more = offset + chunkLen < b64.length ? 1 : 0;
    const seq =
      idx === 0
        ? `\x1b_Ga=T,U=1,f=32,s=${params.width},v=${params.height},o=z,t=d,i=${params.id},c=${params.cols},r=${params.rows},q=2,m=${more};${chunk}\x1b\\`
        : `\x1b_Gm=${more},q=2;${chunk}\x1b\\`;
    parts.push(params.inTmux ? wrapTmuxPassthrough(seq) : seq);
  }

  return parts.join("");
}

export function buildDeleteImageSequence(id: number, inTmux: boolean): string {
  const seq = `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`;
  return inTmux ? wrapTmuxPassthrough(seq) : seq;
}

export interface PlaceholderFrameState {
  id: number;
  fg: string;
  cols: number;
  rows: number;
  lines: string[];
}

export class KittyPlaceholderSession {
  private readonly ids = allocateImageIdPair();
  private readonly inTmux: boolean;
  private readonly filePaths: readonly [string, string];
  private useFileTransfer: boolean;
  private slot = 0;
  private lastKey = "";
  private committedKey = "";
  private generation = 0;
  private disposed = false;
  private chain: Promise<void> = Promise.resolve();
  private cachedGrid: { cols: number; rows: number; lines: string[] } | undefined;
  private readonly exitCleanup = () => {
    this.cleanupFiles();
  };

  constructor(options?: {
    useFileTransfer?: boolean;
    tmpDir?: string;
    inTmux?: boolean;
  }) {
    this.inTmux = options?.inTmux ?? true;
    this.useFileTransfer = options?.useFileTransfer ?? canUseLocalFileTransfer();
    const rawTmp = options?.tmpDir ?? os.tmpdir();
    let resolvedTmp = rawTmp;
    try {
      resolvedTmp = fs.realpathSync(rawTmp);
    } catch {
      resolvedTmp = rawTmp;
    }
    this.filePaths = [
      path.join(resolvedTmp, `opencode-office-${process.pid}-${this.ids[0]}.rgba`),
      path.join(resolvedTmp, `opencode-office-${process.pid}-${this.ids[1]}.rgba`),
    ];
    process.once("exit", this.exitCleanup);
  }

  uploadFrame(
    rgba: Uint8Array,
    width: number,
    height: number,
    cols: number,
    rows: number,
    key: string,
    waitForIdle: () => Promise<void>,
    onReady: (state: PlaceholderFrameState) => void
  ): void {
    if (this.disposed || key === this.lastKey) return;
    this.lastKey = key;

    const frameCopy = new Uint8Array(rgba);
    const gen = ++this.generation;

    this.chain = this.chain
      .then(async () => {
        if (this.disposed || gen !== this.generation) return;
        await waitForIdle();
        if (this.disposed || gen !== this.generation) return;

        const slotIdx = this.slot;
        const nextId = this.ids[slotIdx];
        this.slot = 1 - slotIdx;

        let payload: string;
        if (this.useFileTransfer) {
          try {
            const filePath = this.filePaths[slotIdx];
            fs.writeFileSync(filePath, frameCopy);
            payload = buildVirtualFileUploadSequence({
              id: nextId,
              width,
              height,
              cols,
              rows,
              filePath,
              inTmux: this.inTmux,
            });
          } catch {
            this.useFileTransfer = false;
            payload = buildVirtualUploadSequence({
              id: nextId,
              width,
              height,
              cols,
              rows,
              rgba: frameCopy,
              inTmux: this.inTmux,
            });
          }
        } else {
          payload = buildVirtualUploadSequence({
            id: nextId,
            width,
            height,
            cols,
            rows,
            rgba: frameCopy,
            inTmux: this.inTmux,
          });
        }

        if (!this.cachedGrid || this.cachedGrid.cols !== cols || this.cachedGrid.rows !== rows) {
          this.cachedGrid = {
            cols,
            rows,
            lines: buildPlaceholderRows(cols, rows),
          };
        }

        process.stdout.write(payload);
        this.committedKey = key;
        onReady({
          id: nextId,
          fg: idToHexColor(nextId),
          cols,
          rows,
          lines: this.cachedGrid.lines,
        });
      })
      .catch(() => {
        // Ignore write errors during shutdown
      });
  }

  cancelPending(): void {
    this.generation++;
    this.lastKey = this.committedKey;
  }

  private cleanupFiles(): void {
    for (const filePath of this.filePaths) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  dispose(waitForIdle: () => Promise<void>): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    process.off("exit", this.exitCleanup);
    this.cleanupFiles();
    const cleanup =
      buildDeleteImageSequence(this.ids[0], this.inTmux) +
      buildDeleteImageSequence(this.ids[1], this.inTmux);
    void waitForIdle()
      .then(() => {
        process.stdout.write(cleanup);
      })
      .catch(() => {
        // Ignore cleanup errors on shutdown
      });
  }
}
