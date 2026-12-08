import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const assetsDir = path.join(rootDir, "assets");
const uiDir = path.join(assetsDir, "ui");
const floorsDir = path.join(assetsDir, "floors");
const spritesDir = path.join(assetsDir, "sprites");

const FLOOR_WIDTH = 576;
const FLOOR_HEIGHT = 240;
const SPRITE_WIDTH = 36;
const SPRITE_HEIGHT = 44;

const FLOORS = ["startup-loft.png", "executive-suite.png", "cyber-ops.png"];
const ROLES = [
  "orchestrator",
  "analyst",
  "scout",
  "implementer",
  "tester",
  "reviewer",
  "documenter",
  "default",
];

// Shared UI palette (high contrast on both sunlit loft & dark cyber-ops)
const PALETTE = {
  outline: [20, 25, 35, 255],
  paper: [248, 250, 252, 255],
  shade: [203, 213, 225, 255],
  goldBright: [253, 224, 71, 255],
  goldMid: [250, 204, 21, 255],
  goldDark: [202, 138, 4, 255],
  red: [239, 68, 68, 255],
  redBright: [254, 226, 226, 255],
  amber: [245, 158, 11, 255],
  violet: [139, 92, 246, 255],
  cyan: [14, 165, 233, 255],
  cyanBright: [56, 189, 248, 255],
  emerald: [16, 185, 129, 255],
  emeraldBright: [52, 211, 153, 255],
  indigo: [99, 102, 241, 255],
  slate: [71, 85, 105, 255],
};

// --- Minimal pure-Node PNG encoder & validator ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeCanvas(width, height) {
  return {
    width,
    height,
    data: new Uint8Array(width * height * 4),
  };
}

function setPx(canvas, x, y, color) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= canvas.width || iy >= canvas.height) return;
  const idx = (iy * canvas.width + ix) * 4;
  canvas.data[idx] = color[0];
  canvas.data[idx + 1] = color[1];
  canvas.data[idx + 2] = color[2];
  canvas.data[idx + 3] = color[3];
}

function fillRect(canvas, x, y, w, h, color) {
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      setPx(canvas, x + dx, y + dy, color);
    }
  }
}

function drawSpeechBubbleBase(w, h, fillColor, borderColor = PALETTE.outline, shadeColor = PALETTE.shade) {
  const c = makeCanvas(w, h);
  const bodyH = h - 3;
  for (let y = 0; y < bodyH; y++) {
    for (let x = 0; x < w; x++) {
      const isCorner =
        (x === 0 || x === w - 1) && (y === 0 || y === bodyH - 1);
      if (isCorner) continue;
      const isBorder =
        x === 0 ||
        x === w - 1 ||
        y === 0 ||
        y === bodyH - 1 ||
        ((x === 1 || x === w - 2) && (y === 1 || y === bodyH - 2));
      if (isBorder) {
        setPx(c, x, y, borderColor);
      } else if (y === bodyH - 2) {
        setPx(c, x, y, shadeColor);
      } else {
        setPx(c, x, y, fillColor);
      }
    }
  }
  // 2px pointer tail at bottom center-left
  const tx = Math.floor(w * 0.35);
  fillRect(c, tx, bodyH - 1, 4, 1, fillColor);
  setPx(c, tx - 1, bodyH, borderColor);
  fillRect(c, tx, bodyH, 3, 1, fillColor);
  setPx(c, tx + 3, bodyH, borderColor);
  setPx(c, tx, bodyH + 1, borderColor);
  setPx(c, tx + 1, bodyH + 1, fillColor);
  setPx(c, tx + 2, bodyH + 1, borderColor);
  setPx(c, tx + 1, bodyH + 2, borderColor);
  return c;
}

function drawCloudBubbleBase(w, h) {
  const c = makeCanvas(w, h);
  const bodyH = h - 4;
  for (let y = 0; y < bodyH; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - w / 2) / (w / 2 - 0.5);
      const ny = (y + 0.5 - bodyH / 2) / (bodyH / 2 - 0.5);
      const d = nx * nx + ny * ny;
      if (d <= 1.02) {
        if (d >= 0.72) {
          setPx(c, x, y, PALETTE.outline);
        } else if (ny > 0.45) {
          setPx(c, x, y, PALETTE.shade);
        } else {
          setPx(c, x, y, PALETTE.paper);
        }
      }
    }
  }
  // Thought dots
  fillRect(c, 5, h - 4, 3, 2, PALETTE.outline);
  setPx(c, 6, h - 4, PALETTE.paper);
  fillRect(c, 3, h - 2, 2, 2, PALETTE.outline);
  return c;
}

function generateContactShadow() {
  const w = 30;
  const h = 8;
  const c = makeCanvas(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - w / 2) / (w / 2);
      const ny = (y + 0.5 - h / 2) / (h / 2);
      const d = nx * nx + ny * ny;
      if (d < 1.0) {
        const alpha = Math.round((1.0 - d) * 115);
        setPx(c, x, y, [10, 14, 22, alpha]);
      }
    }
  }
  return c;
}

function generateSelectRing() {
  const w = 34;
  const h = 12;
  const c = makeCanvas(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - w / 2) / (w / 2 - 1);
      const ny = (y + 0.5 - h / 2) / (h / 2 - 1);
      const d = nx * nx + ny * ny;
      if (d >= 0.48 && d <= 1.08) {
        if (d < 0.60 || d > 0.96) {
          setPx(c, x, y, PALETTE.outline);
        } else if (ny > 0.2) {
          setPx(c, x, y, PALETTE.goldDark);
        } else {
          setPx(c, x, y, PALETTE.goldBright);
        }
      }
    }
  }
  return c;
}

function generateSelectArrow(offsetY) {
  const w = 16;
  const h = 12;
  const c = makeCanvas(w, h);
  const rows = [
    [6, 4],
    [6, 4],
    [2, 12],
    [3, 10],
    [4, 8],
    [5, 6],
    [6, 4],
    [7, 2],
  ];
  // Outline
  for (let r = 0; r < rows.length; r++) {
    const [sx, len] = rows[r];
    const y = r + 1 + offsetY;
    fillRect(c, sx - 1, y - 1, len + 2, 3, PALETTE.outline);
  }
  // Gold fill
  for (let r = 0; r < rows.length; r++) {
    const [sx, len] = rows[r];
    const y = r + 1 + offsetY;
    fillRect(c, sx, y, len, 1, r < 3 ? PALETTE.goldBright : PALETTE.goldMid);
  }
  return c;
}

function generatePerm(frame) {
  const bg = frame === 1 ? PALETTE.red : PALETTE.amber;
  const c = drawSpeechBubbleBase(24, 18, bg, PALETTE.outline, PALETTE.red);
  // 2px bold '!'
  fillRect(c, 10, 3, 4, 7, PALETTE.outline);
  fillRect(c, 11, 3, 2, 6, PALETTE.paper);
  fillRect(c, 10, 11, 4, 3, PALETTE.outline);
  fillRect(c, 11, 11, 2, 2, PALETTE.paper);
  return c;
}

function generateQuestion(frame) {
  const bg = frame === 1 ? PALETTE.violet : PALETTE.indigo;
  const c = drawSpeechBubbleBase(24, 18, bg, PALETTE.outline, PALETTE.indigo);
  // 2px bold '?'
  fillRect(c, 9, 3, 6, 2, PALETTE.paper);
  fillRect(c, 13, 5, 2, 3, PALETTE.paper);
  fillRect(c, 11, 7, 2, 3, PALETTE.paper);
  fillRect(c, 11, 11, 2, 2, PALETTE.paper);
  return c;
}

function generateEdit(frame) {
  const c = drawSpeechBubbleBase(24, 18, PALETTE.paper);
  const accent = PALETTE.cyan;
  if (frame === 1) {
    // '<>' / code brackets (2px strokes)
    fillRect(c, 5, 6, 2, 2, accent);
    fillRect(c, 7, 4, 2, 2, accent);
    fillRect(c, 7, 8, 2, 2, accent);
    fillRect(c, 11, 4, 2, 6, PALETTE.outline);
    fillRect(c, 17, 6, 2, 2, accent);
    fillRect(c, 15, 4, 2, 2, accent);
    fillRect(c, 15, 8, 2, 2, accent);
  } else {
    // Pencil writing stroke
    fillRect(c, 5, 10, 14, 2, PALETTE.shade);
    fillRect(c, 6, 8, 6, 2, accent);
    fillRect(c, 10, 6, 6, 2, PALETTE.amber);
    fillRect(c, 14, 4, 4, 2, PALETTE.goldBright);
  }
  return c;
}

function generateRun(frame) {
  const c = drawSpeechBubbleBase(24, 18, PALETTE.outline, PALETTE.outline, PALETTE.slate);
  // Emerald '>_' prompt
  fillRect(c, 5, 5, 2, 2, PALETTE.emeraldBright);
  fillRect(c, 7, 7, 2, 2, PALETTE.emeraldBright);
  fillRect(c, 5, 9, 2, 2, PALETTE.emeraldBright);
  if (frame === 1) {
    fillRect(c, 11, 9, 7, 2, PALETTE.emeraldBright);
  } else {
    fillRect(c, 11, 5, 5, 6, PALETTE.emerald);
  }
  return c;
}

function generateRead(frame) {
  const c = drawSpeechBubbleBase(24, 18, PALETTE.paper);
  // Open book / document lines (2px thick)
  fillRect(c, 4, 4, 7, 8, PALETTE.cyanBright);
  fillRect(c, 13, 4, 7, 8, PALETTE.cyanBright);
  fillRect(c, 11, 4, 2, 8, PALETTE.outline);
  fillRect(c, 5, 5, 5, 1, PALETTE.paper);
  fillRect(c, 5, 7, 5, 1, PALETTE.paper);
  fillRect(c, 14, 5, 5, 1, PALETTE.paper);
  fillRect(c, 14, 7, 5, 1, PALETTE.paper);
  // Moving scan highlight
  const scanY = frame === 1 ? 6 : 9;
  fillRect(c, 5, scanY, 5, 2, PALETTE.amber);
  fillRect(c, 14, scanY, 5, 2, PALETTE.amber);
  return c;
}

function generateSearch(frame) {
  const c = drawSpeechBubbleBase(24, 18, PALETTE.paper);
  const ox = frame === 1 ? 0 : 2;
  // 2px-stroke magnifying glass
  fillRect(c, 6 + ox, 3, 6, 2, PALETTE.amber);
  fillRect(c, 6 + ox, 9, 6, 2, PALETTE.amber);
  fillRect(c, 5 + ox, 4, 2, 6, PALETTE.amber);
  fillRect(c, 11 + ox, 4, 2, 6, PALETTE.amber);
  fillRect(c, 7 + ox, 5, 4, 4, PALETTE.cyanBright);
  fillRect(c, 12 + ox, 9, 3, 2, PALETTE.outline);
  fillRect(c, 14 + ox, 11, 3, 2, PALETTE.outline);
  return c;
}

function generateThink(frame) {
  const c = drawCloudBubbleBase(24, 18);
  const dots = [6, 11, 16];
  for (let i = 0; i < frame; i++) {
    fillRect(c, dots[i], 5, 3, 3, PALETTE.indigo);
  }
  return c;
}

function generateSleep(frame) {
  const c = drawCloudBubbleBase(24, 18);
  // Crisp 2px-thick 'z' letters
  if (frame >= 1) {
    fillRect(c, 5, 7, 4, 2, PALETTE.slate);
    fillRect(c, 6, 9, 2, 1, PALETTE.slate);
    fillRect(c, 5, 10, 4, 2, PALETTE.slate);
  }
  if (frame >= 2) {
    fillRect(c, 10, 5, 4, 2, PALETTE.indigo);
    fillRect(c, 11, 7, 2, 1, PALETTE.indigo);
    fillRect(c, 10, 8, 4, 2, PALETTE.indigo);
  }
  if (frame >= 3) {
    fillRect(c, 15, 3, 5, 2, PALETTE.violet);
    fillRect(c, 16, 5, 3, 1, PALETTE.violet);
    fillRect(c, 15, 6, 5, 2, PALETTE.violet);
  }
  return c;
}

function generateWork(frame) {
  const c = drawSpeechBubbleBase(24, 18, PALETTE.paper);
  const colors = [PALETTE.cyan, PALETTE.emerald, PALETTE.amber];
  for (let i = 0; i < 3; i++) {
    const col = i === frame - 1 ? colors[i] : PALETTE.shade;
    fillRect(c, 5 + i * 5, 6, 4, 4, col);
  }
  return c;
}

function writeCanvasPng(filePath, canvas) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, encodePngRgba(canvas.width, canvas.height, canvas.data));
}

function readPngHeaderAndIdat(filePath) {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buf.subarray(0, 8).equals(pngSig)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const idatParts = [];
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    if (type === "IDAT") {
      idatParts.push(buf.subarray(offset + 8, offset + 8 + len));
    }
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  return { width, height, raw };
}

function validateBaseAssets() {
  for (const floorFile of FLOORS) {
    const full = path.join(floorsDir, floorFile);
    const { width, height } = readPngHeaderAndIdat(full);
    if (width !== FLOOR_WIDTH || height !== FLOOR_HEIGHT) {
      throw new Error(`${floorFile} expected ${FLOOR_WIDTH}x${FLOOR_HEIGHT}, got ${width}x${height}`);
    }
  }

  for (const role of ROLES) {
    const w1 = readPngHeaderAndIdat(path.join(spritesDir, `${role}-work-1.png`));
    const w2 = readPngHeaderAndIdat(path.join(spritesDir, `${role}-work-2.png`));
    const i1 = readPngHeaderAndIdat(path.join(spritesDir, `${role}-idle-1.png`));
    const i2 = readPngHeaderAndIdat(path.join(spritesDir, `${role}-idle-2.png`));

    for (const [label, info] of [
      [`${role}-work-1`, w1],
      [`${role}-work-2`, w2],
      [`${role}-idle-1`, i1],
      [`${role}-idle-2`, i2],
    ]) {
      if (info.width !== SPRITE_WIDTH || info.height !== SPRITE_HEIGHT) {
        throw new Error(`${label} expected ${SPRITE_WIDTH}x${SPRITE_HEIGHT}, got ${info.width}x${info.height}`);
      }
    }

    const workDiff = w1.raw.reduce((acc, b, idx) => acc + (b !== w2.raw[idx] ? 1 : 0), 0);
    const idleDiff = i1.raw.reduce((acc, b, idx) => acc + (b !== i2.raw[idx] ? 1 : 0), 0);
    if (workDiff / w1.raw.length < 0.05) {
      throw new Error(`${role} work frames differ by less than 5%`);
    }
    if (idleDiff / i1.raw.length < 0.05) {
      throw new Error(`${role} idle frames differ by less than 5%`);
    }
  }
}

function main() {
  const uiAssets = [
    ["contact-shadow.png", generateContactShadow()],
    ["select-ring.png", generateSelectRing()],
    ["select-arrow-1.png", generateSelectArrow(0)],
    ["select-arrow-2.png", generateSelectArrow(1)],
    ["perm-1.png", generatePerm(1)],
    ["perm-2.png", generatePerm(2)],
    ["question-1.png", generateQuestion(1)],
    ["question-2.png", generateQuestion(2)],
    ["edit-1.png", generateEdit(1)],
    ["edit-2.png", generateEdit(2)],
    ["run-1.png", generateRun(1)],
    ["run-2.png", generateRun(2)],
    ["read-1.png", generateRead(1)],
    ["read-2.png", generateRead(2)],
    ["search-1.png", generateSearch(1)],
    ["search-2.png", generateSearch(2)],
    ["think-1.png", generateThink(1)],
    ["think-2.png", generateThink(2)],
    ["think-3.png", generateThink(3)],
    ["sleep-1.png", generateSleep(1)],
    ["sleep-2.png", generateSleep(2)],
    ["sleep-3.png", generateSleep(3)],
    ["work-1.png", generateWork(1)],
    ["work-2.png", generateWork(2)],
    ["work-3.png", generateWork(3)],
  ];

  for (const [name, canvas] of uiAssets) {
    writeCanvasPng(path.join(uiDir, name), canvas);
  }

  validateBaseAssets();
  console.log(`Generated ${uiAssets.length} UI PNGs and validated ${FLOORS.length} floors + ${ROLES.length * 4} sprites.`);
}

main();
