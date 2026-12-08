import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import {
  ACTIVITY_CLIPS,
  DEFAULT_TWEEN_DURATION_MS,
  IDLE_TICK_MS,
  OfficeAnimator,
  TWEEN_TICK_MS,
  WORK_TICK_MS,
  easeOutCubic,
  getActivityClip,
} from "../src/pixel/animator.js";
import {
  ASSET_HEIGHT,
  ASSET_WIDTH,
  DEFAULT_FLOOR_THEME,
  FLOOR_ASSETS,
  ROLE_KEYS,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
  getFloorAssetById,
  parseFloorThemeArg,
  resolveAgentPlacements,
} from "../src/pixel/asset-layout.js";
import { rgbaToHalfBlockRows } from "../src/pixel/halfblock-fallback.js";
import {
  detectTmuxPassthrough,
  resetTmuxPassthroughCache,
  selectOfficeRenderMode,
} from "../src/pixel/image-protocol.js";
import {
  KITTY_DIACRITICS,
  PLACEHOLDER_CHAR,
  buildPlaceholderRows,
  buildVirtualFileUploadSequence,
  buildVirtualUploadSequence,
  canUseLocalFileTransfer,
  computeFittedGrid,
} from "../src/pixel/kitty-placeholder.js";
import {
  blitRgbaSourceOver,
  composeSceneRgba,
  hashRgbaFnv1a,
  type RgbaImage,
} from "../src/pixel/png-compositor.js";
import type { AgentActivity } from "../src/types.js";

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgbaNode(filePath: string): RgbaImage {
  const buf = fs.readFileSync(filePath);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  assert.equal(colorType, 6, `Expected RGBA8 PNG (colorType=6) for ${filePath}`);

  const idatParts: Buffer[] = [];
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
  const stride = width * 4;
  const out = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const rowIn = y * (stride + 1);
    const filter = raw[rowIn];
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + 1 + x];
      const a = x >= 4 ? out[rowOut + x - 4] : 0;
      const b = y > 0 ? out[prevOut + x] : 0;
      const c = y > 0 && x >= 4 ? out[prevOut + x - 4] : 0;

      let recon: number;
      if (filter === 0) recon = val;
      else if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter ${filter}`);

      out[rowOut + x] = recon;
    }
  }

  return { width, height, data: out };
}

test("getFloorAssetById and parseFloorThemeArg resolve valid environments and aliases", () => {
  assert.equal(ASSET_WIDTH, 576);
  assert.equal(ASSET_HEIGHT, 240);
  assert.equal(SPRITE_WIDTH, 36);
  assert.equal(SPRITE_HEIGHT, 44);

  assert.equal(getFloorAssetById(undefined).id, DEFAULT_FLOOR_THEME);
  assert.equal(getFloorAssetById("unknown").id, DEFAULT_FLOOR_THEME);
  assert.equal(getFloorAssetById("cyber-ops").id, "cyber-ops");
  assert.equal(getFloorAssetById("executive-suite").id, "executive-suite");

  assert.equal(parseFloorThemeArg("startup"), "startup-loft");
  assert.equal(parseFloorThemeArg("Executive-Suite"), "executive-suite");
  assert.equal(parseFloorThemeArg("dark"), "cyber-ops");
  assert.equal(parseFloorThemeArg("nonexistent"), undefined);
});

test("every floor environment has calibrated role desks, bossIdleSlot, and lounge slots within bounds", () => {
  for (const floor of FLOOR_ASSETS) {
    assert.ok(floor.deskSlots.length >= 8, `${floor.id} needs >= 8 deskSlots`);
    assert.ok(floor.loungeSlots.length >= 8, `${floor.id} needs >= 8 loungeSlots`);
    for (const slot of [
      ...Object.values(floor.roleDesks),
      ...floor.deskSlots,
      floor.bossIdleSlot,
      ...floor.loungeSlots,
    ]) {
      assert.ok(
        slot.x >= 0 && slot.x + SPRITE_WIDTH <= ASSET_WIDTH,
        `${floor.id} slot x=${slot.x} out of bounds`
      );
      assert.ok(
        slot.y >= 0 && slot.y + SPRITE_HEIGHT <= ASSET_HEIGHT,
        `${floor.id} slot y=${slot.y} out of bounds`
      );
    }
  }
});

test("resolveAgentPlacements assigns orchestrator to Boss Office and spreads idle agents cleanly", () => {
  const floorInfo = getFloorAssetById("startup-loft");
  const working = resolveAgentPlacements(floorInfo, [
    { name: "orchestrator", activity: "thinking" },
    { name: "implementer", activity: "editing" },
  ]);
  assert.equal(working[0].x, floorInfo.roleDesks.orchestrator.x);
  assert.equal(working[0].y, floorInfo.roleDesks.orchestrator.y);
  assert.equal(working[1].x, floorInfo.roleDesks.implementer.x);
  assert.equal(working[1].y, floorInfo.roleDesks.implementer.y);

  const idle = resolveAgentPlacements(floorInfo, [
    { name: "orchestrator", activity: "idle" },
    { name: "analyst", activity: "idle" },
    { name: "tester", activity: "idle" },
  ]);
  assert.equal(idle[0].x, floorInfo.bossIdleSlot.x);
  assert.equal(idle[0].y, floorInfo.bossIdleSlot.y);
  assert.equal(idle[1].x, floorInfo.loungeSlots[0].x);
  assert.equal(idle[2].x, floorInfo.loungeSlots[1].x);
});

test("rgbaToHalfBlockRows downsamples RGBA cleanly into merged half-block spans", () => {
  const rgba = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 17;
    rgba[i + 1] = 34;
    rgba[i + 2] = 51;
    rgba[i + 3] = 255;
  }
  const rows = rgbaToHalfBlockRows(rgba, 4, 4, 4, 2);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].length, 1);
  assert.equal(rows[0][0].text, "▀▀▀▀");
  assert.equal(rows[0][0].fg, "#112233");
  assert.equal(rows[0][0].bg, "#112233");
});

test("Kairosoft PNG assets exist with valid PNG headers and expected dimensions", () => {
  const assetsDir = path.resolve(process.cwd(), "assets");
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  for (const floor of FLOOR_ASSETS) {
    const file = path.join(assetsDir, "floors", floor.file);
    const buf = fs.readFileSync(file);
    assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid PNG signature: ${file}`);
    assert.equal(buf.readUInt32BE(16), ASSET_WIDTH);
    assert.equal(buf.readUInt32BE(20), ASSET_HEIGHT);
  }

  for (const role of ROLE_KEYS) {
    for (const suffix of ["work-1", "work-2", "idle-1", "idle-2"]) {
      const file = path.join(assetsDir, "sprites", `${role}-${suffix}.png`);
      const buf = fs.readFileSync(file);
      assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid sprite PNG: ${file}`);
      assert.equal(buf.readUInt32BE(16), SPRITE_WIDTH);
      assert.equal(buf.readUInt32BE(20), SPRITE_HEIGHT);
    }
  }

  for (const ui of [
    "sleep-1.png",
    "sleep-2.png",
    "sleep-3.png",
    "work-1.png",
    "work-2.png",
    "work-3.png",
    "think-1.png",
    "think-2.png",
    "think-3.png",
    "perm-1.png",
    "perm-2.png",
    "question-1.png",
    "question-2.png",
    "select-arrow-1.png",
    "select-arrow-2.png",
    "select-ring.png",
  ]) {
    const file = path.join(assetsDir, "ui", ui);
    const buf = fs.readFileSync(file);
    assert.ok(buf.subarray(0, 8).equals(pngSig), `Invalid UI PNG: ${file}`);
    assert.ok(buf.readUInt32BE(16) > 0);
    assert.ok(buf.readUInt32BE(20) > 0);
  }
});

test("KITTY_DIACRITICS matches official 297-entry table and builds valid placeholders", () => {
  assert.equal(KITTY_DIACRITICS.length, 297);
  assert.equal(KITTY_DIACRITICS[0], "\u0305");
  assert.equal(KITTY_DIACRITICS[296], "\u{1D244}");

  const rows = buildPlaceholderRows(3, 2);
  assert.equal(rows.length, 2);
  const cps0 = [...rows[0]].map((c) => c.codePointAt(0));
  assert.deepEqual(cps0, [
    PLACEHOLDER_CHAR.codePointAt(0),
    0x0305,
    0x0305,
    PLACEHOLDER_CHAR.codePointAt(0),
    0x0305,
    0x030d,
    PLACEHOLDER_CHAR.codePointAt(0),
    0x0305,
    0x030e,
  ]);
  const cps1 = [...rows[1]].map((c) => c.codePointAt(0));
  assert.equal(cps1[1], 0x030d);
  assert.equal(cps1[2], 0x0305);
});

test("buildVirtualUploadSequence wraps tmux passthrough and emits U=1 virtual placement", () => {
  const rgba = new Uint8Array(4 * 2 * 2).fill(255);
  const seq = buildVirtualUploadSequence({
    id: 0x123456,
    width: 2,
    height: 2,
    cols: 4,
    rows: 2,
    rgba,
    inTmux: true,
    chunkSize: 1024,
  });
  assert.ok(seq.startsWith("\x1bPtmux;\x1b\x1b_G"));
  assert.ok(seq.endsWith("\x1b\\"));
  assert.ok(seq.includes("a=T,U=1,f=32,s=2,v=2,o=z,t=d,i=1193046,c=4,r=2,q=2,m=0;"));
});

test("computeFittedGrid preserves aspect ratio within box bounds", () => {
  const grid = computeFittedGrid(100, 20, 320, 176, 2);
  assert.ok(grid.cols > 0 && grid.cols <= 100);
  assert.ok(grid.rows > 0 && grid.rows <= 20);
  assert.equal(grid.rows, 20);
  assert.ok(grid.cols >= 70 && grid.cols <= 75);
});

test("selectOfficeRenderMode selects kitty-tmux-placeholder only inside tmux with kitty and passthrough on", () => {
  const tmuxCaps = {
    multiplexer: "tmux" as const,
    kitty_graphics: false,
    image_protocol: "auto" as const,
  };

  assert.deepEqual(
    selectOfficeRenderMode({
      capabilities: tmuxCaps as never,
      env: { TMUX: "/tmp/tmux-1/default,1,0", KITTY_WINDOW_ID: "1" },
      tmuxPassthrough: true,
    }),
    { kind: "kitty-tmux-placeholder" }
  );

  assert.deepEqual(
    selectOfficeRenderMode({
      capabilities: tmuxCaps as never,
      env: { TMUX: "/tmp/tmux-1/default,1,0", KITTY_WINDOW_ID: "1" },
      tmuxPassthrough: false,
    }),
    { kind: "native-image", protocol: "auto" }
  );

  assert.deepEqual(
    selectOfficeRenderMode({
      capabilities: tmuxCaps as never,
      env: { TMUX: "/tmp/tmux-1/default,1,0", TERM_PROGRAM: "Alacritty" },
      tmuxPassthrough: true,
    }),
    { kind: "native-image", protocol: "auto" }
  );

  assert.deepEqual(
    selectOfficeRenderMode({
      capabilities: { multiplexer: "none", kitty_graphics: true, image_protocol: "auto" } as never,
      env: { KITTY_WINDOW_ID: "1" },
      tmuxPassthrough: false,
    }),
    { kind: "native-image", protocol: "auto" }
  );

  assert.deepEqual(
    selectOfficeRenderMode({
      capabilities: tmuxCaps as never,
      env: { TMUX: "/tmp/tmux-1/default,1,0", KITTY_WINDOW_ID: "1" },
      optionProtocol: "blocks",
      tmuxPassthrough: true,
    }),
    { kind: "native-image", protocol: "blocks" }
  );
});

test("buildVirtualFileUploadSequence emits compact t=f,f=32 sequence with base64 path", () => {
  const filePath = "/private/tmp/opencode-office-123-1048576.rgba";
  const seq = buildVirtualFileUploadSequence({
    id: 0x100000,
    width: 576,
    height: 240,
    cols: 72,
    rows: 15,
    filePath,
    inTmux: true,
  });
  assert.ok(seq.startsWith("\x1bPtmux;\x1b\x1b_G"));
  assert.ok(seq.endsWith("\x1b\\"));
  assert.ok(seq.length < 220);
  const expectedB64 = Buffer.from(filePath, "utf8").toString("base64");
  assert.ok(seq.includes(`a=T,U=1,f=32,s=576,v=240,t=f,i=1048576,c=72,r=15,q=2;${expectedB64}`));

  const direct = buildVirtualFileUploadSequence({
    id: 0x100000,
    width: 576,
    height: 240,
    cols: 72,
    rows: 15,
    filePath,
    inTmux: false,
  });
  assert.ok(direct.startsWith("\x1b_Ga=T,"));
  assert.ok(!direct.includes("Ptmux;"));
});

test("canUseLocalFileTransfer detects local vs SSH environments", () => {
  assert.equal(canUseLocalFileTransfer({}), true);
  assert.equal(canUseLocalFileTransfer({ SSH_CONNECTION: "1.2.3.4 22 5.6.7.8 22" }), false);
  assert.equal(canUseLocalFileTransfer({ SSH_CLIENT: "1.2.3.4 22" }), false);
  assert.equal(canUseLocalFileTransfer({ SSH_TTY: "/dev/pts/0" }), false);
});

test("blitRgbaSourceOver handles transparent, opaque, semi-transparent, and clipped pixels", () => {
  const dst = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < dst.length; i += 4) {
    dst[i] = 100;
    dst[i + 1] = 100;
    dst[i + 2] = 100;
    dst[i + 3] = 255;
  }

  const src = {
    width: 2,
    height: 2,
    data: new Uint8Array([
      200, 0, 0, 0,     // (0,0) transparent
      200, 0, 0, 255,   // (1,0) opaque red
      200, 0, 0, 128,   // (0,1) ~50% red
      0, 200, 0, 255,   // (1,1) opaque green
    ]),
  };

  blitRgbaSourceOver(dst, 4, 4, src, -1, 0);
  // (-1, 0) clipped; (0, 0) gets src(1, 0) opaque red
  assert.deepEqual(Array.from(dst.subarray(0, 4)), [200, 0, 0, 255]);
  // (0, 1) gets src(1, 1) opaque green
  const row1Col0 = (1 * 4 + 0) * 4;
  assert.deepEqual(Array.from(dst.subarray(row1Col0, row1Col0 + 4)), [0, 200, 0, 255]);
  // (1, 0) untouched
  assert.deepEqual(Array.from(dst.subarray(4, 8)), [100, 100, 100, 255]);

  // Test semi-transparent blend at (1, 1)
  blitRgbaSourceOver(dst, 4, 4, src, 1, 1);
  const blendedIdx = (2 * 4 + 1) * 4;
  assert.ok(dst[blendedIdx] > 140 && dst[blendedIdx] < 160);
  assert.ok(dst[blendedIdx + 1] > 40 && dst[blendedIdx + 1] < 60);
  assert.equal(dst[blendedIdx + 3], 255);
});

test("ACTIVITY_CLIPS covers all 8 AgentActivity variants and every UI asset exists", () => {
  const activities: AgentActivity[] = [
    "idle",
    "thinking",
    "reading",
    "editing",
    "running",
    "searching",
    "waiting_permission",
    "waiting_form",
  ];
  const uiDir = path.resolve(process.cwd(), "assets", "ui");
  assert.ok(fs.existsSync(path.join(uiDir, "contact-shadow.png")));

  for (const act of activities) {
    const clip = getActivityClip(act);
    assert.equal(clip, ACTIVITY_CLIPS[act]);
    for (let i = 1; i <= clip.bubbleFrameCount; i++) {
      const file = path.join(uiDir, `${clip.bubblePrefix}-${i}.png`);
      assert.ok(fs.existsSync(file), `Missing UI bubble frame: ${file}`);
    }
  }
});

test("OfficeAnimator smoothly tweens between lounge and desk, sorts z-order, and preserves dirty poseKey", () => {
  const animator = new OfficeAnimator(DEFAULT_TWEEN_DURATION_MS);
  const floorInfo = getFloorAssetById("startup-loft");

  const s0 = animator.sample(
    "sess1:startup-loft",
    floorInfo,
    [{ id: "a1", name: "implementer", activity: "idle" }],
    0,
    1000
  );
  assert.equal(s0.hasActiveTweens, false);
  assert.equal(s0.recommendedIntervalMs, IDLE_TICK_MS);
  assert.equal(s0.poses[0].x, floorInfo.loungeSlots[0].x);
  assert.equal(s0.poses[0].y, floorInfo.loungeSlots[0].y);

  // Dirty-check: identical timestamp window returns identical poseKey
  const s0Same = animator.sample(
    "sess1:startup-loft",
    floorInfo,
    [{ id: "a1", name: "implementer", activity: "idle" }],
    0,
    1050
  );
  assert.equal(s0.poseKey, s0Same.poseKey);

  // Transition idle -> editing starts walk tween at t=1230, mid-walk at t=1460
  assert.ok(easeOutCubic(0.5) > 0.5);
  const startTween = animator.sample(
    "sess1:startup-loft",
    floorInfo,
    [{ id: "a1", name: "implementer", activity: "editing" }],
    0,
    1230
  );
  assert.equal(startTween.hasActiveTweens, true);
  assert.equal(startTween.recommendedIntervalMs, TWEEN_TICK_MS);

  const mid = animator.sample(
    "sess1:startup-loft",
    floorInfo,
    [{ id: "a1", name: "implementer", activity: "editing" }],
    0,
    1460
  );
  assert.equal(mid.hasActiveTweens, true);
  assert.equal(mid.recommendedIntervalMs, TWEEN_TICK_MS);
  assert.notEqual(mid.poses[0].x, floorInfo.loungeSlots[0].x);
  assert.notEqual(mid.poses[0].x, floorInfo.roleDesks.implementer.x);

  // After tween completes, arrives at desk at work cadence
  const done = animator.sample(
    "sess1:startup-loft",
    floorInfo,
    [{ id: "a1", name: "implementer", activity: "editing" }],
    0,
    1750
  );
  assert.equal(done.hasActiveTweens, false);
  assert.equal(done.recommendedIntervalMs, WORK_TICK_MS);
  assert.equal(done.poses[0].x, floorInfo.roleDesks.implementer.x);
  assert.equal(done.poses[0].y, floorInfo.roleDesks.implementer.y);

  // Z-order check with multiple agents
  const multi = animator.sample(
    "sess2:startup-loft",
    floorInfo,
    [
      { id: "a1", name: "reviewer", activity: "thinking" },
      { id: "a2", name: "orchestrator", activity: "thinking" },
    ],
    0,
    2000
  );
  assert.ok(multi.poses[0].y <= multi.poses[1].y);
});

test("golden compositor test produces deterministic RGBA output with contact shadow", () => {
  const assetsDir = path.resolve(process.cwd(), "assets");
  const bg = decodePngRgbaNode(path.join(assetsDir, "floors", "startup-loft.png"));
  const shadow = decodePngRgbaNode(path.join(assetsDir, "ui", "contact-shadow.png"));
  const ring = decodePngRgbaNode(path.join(assetsDir, "ui", "select-ring.png"));
  const arrow = decodePngRgbaNode(path.join(assetsDir, "ui", "select-arrow-1.png"));
  const sprite = decodePngRgbaNode(path.join(assetsDir, "sprites", "orchestrator-work-1.png"));
  const bubble = decodePngRgbaNode(path.join(assetsDir, "ui", "edit-1.png"));

  const floorInfo = getFloorAssetById("startup-loft");
  const animator = new OfficeAnimator(0);
  const sample = animator.sample(
    "golden:startup-loft",
    floorInfo,
    [{ id: "o1", name: "orchestrator", activity: "editing" }],
    0,
    1000
  );

  const dst1 = new Uint8Array(bg.data.length);
  const dst2 = new Uint8Array(bg.data.length);

  const runCompose = (dst: Uint8Array) =>
    composeSceneRgba({
      bg,
      dst,
      poses: sample.poses,
      selectedAgentIndex: 0,
      contactShadow: shadow,
      selectRing: ring,
      selectArrow: arrow,
      loadSprite: () => sprite,
      loadBubble: () => bubble,
    });

  runCompose(dst1);
  runCompose(dst2);

  const bgHash = hashRgbaFnv1a(bg.data);
  const h1 = hashRgbaFnv1a(dst1);
  const h2 = hashRgbaFnv1a(dst2);
  assert.equal(h1, h2);
  assert.notEqual(h1, bgHash);
});

test("all role sprites have >= 5% differing pixels between frame 1 and frame 2", () => {
  const spritesDir = path.resolve(process.cwd(), "assets", "sprites");
  for (const role of ROLE_KEYS) {
    const w1 = decodePngRgbaNode(path.join(spritesDir, `${role}-work-1.png`));
    const w2 = decodePngRgbaNode(path.join(spritesDir, `${role}-work-2.png`));
    const i1 = decodePngRgbaNode(path.join(spritesDir, `${role}-idle-1.png`));
    const i2 = decodePngRgbaNode(path.join(spritesDir, `${role}-idle-2.png`));

    let wDiff = 0;
    let iDiff = 0;
    for (let k = 0; k < w1.data.length; k += 4) {
      if (
        w1.data[k] !== w2.data[k] ||
        w1.data[k + 1] !== w2.data[k + 1] ||
        w1.data[k + 2] !== w2.data[k + 2] ||
        w1.data[k + 3] !== w2.data[k + 3]
      ) {
        wDiff++;
      }
      if (
        i1.data[k] !== i2.data[k] ||
        i1.data[k + 1] !== i2.data[k + 1] ||
        i1.data[k + 2] !== i2.data[k + 2] ||
        i1.data[k + 3] !== i2.data[k + 3]
      ) {
        iDiff++;
      }
    }
    const totalPixels = SPRITE_WIDTH * SPRITE_HEIGHT;
    assert.ok(wDiff / totalPixels >= 0.05, `${role} work frames too similar`);
    assert.ok(iDiff / totalPixels >= 0.05, `${role} idle frames too similar`);
  }
});

test("rgbaToHalfBlockRows averages semi-transparent alpha over dark backdrop", () => {
  const rgba = new Uint8Array([
    255, 255, 255, 0, // fully transparent -> backdrop #0f141e
    255, 255, 255, 0,
    255, 255, 255, 255, // opaque white -> #ffffff
    255, 255, 255, 255,
  ]);
  const rows = rgbaToHalfBlockRows(rgba, 2, 2, 1, 1);
  assert.equal(rows[0][0].fg, "#0f141e");
  assert.equal(rows[0][0].bg, "#ffffff");
});

test("detectTmuxPassthrough caches result across calls", () => {
  resetTmuxPassthroughCache();
  const first = detectTmuxPassthrough();
  const second = detectTmuxPassthrough();
  assert.equal(first, second);
});
