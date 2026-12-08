import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NativeImage, type ResourceContext } from "@opentui/core";
import type { OfficeFloor } from "../types.js";
import {
  OfficeAnimator,
  type AnimatedAgentPose,
  type AnimatedSceneSample,
} from "./animator.js";
import {
  ASSET_HEIGHT,
  ASSET_WIDTH,
  FLOOR_ASSETS,
  getFloorAssetById,
  type FloorAssetId,
  type FloorAssetInfo,
} from "./asset-layout.js";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export function resolveAssetsDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "assets"),
    path.resolve(here, "../assets"),
    path.resolve(here, "../../assets"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "floors"))) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Fast 32-bit FNV-1a hash over an RGBA buffer for deterministic golden tests.
 */
export function hashRgbaFnv1a(data: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Pure-JS straight-alpha source-over blit into a destination RGBA8 buffer.
 * Clips safely to destination bounds with zero allocations.
 */
export function blitRgbaSourceOver(
  dst: Uint8Array,
  dstW: number,
  dstH: number,
  src: RgbaImage,
  left: number,
  top: number
): void {
  const dstX0 = Math.round(left);
  const dstY0 = Math.round(top);
  const x0 = Math.max(0, dstX0);
  const y0 = Math.max(0, dstY0);
  const x1 = Math.min(dstW, dstX0 + src.width);
  const y1 = Math.min(dstH, dstY0 + src.height);
  if (x0 >= x1 || y0 >= y1) return;

  const srcData = src.data;
  const srcW = src.width;

  for (let dy = y0; dy < y1; dy++) {
    const sy = dy - dstY0;
    let dIdx = (dy * dstW + x0) * 4;
    let sIdx = (sy * srcW + (x0 - dstX0)) * 4;

    for (let dx = x0; dx < x1; dx++, dIdx += 4, sIdx += 4) {
      const sa = srcData[sIdx + 3];
      if (sa === 0) continue;

      if (sa === 255) {
        dst[dIdx] = srcData[sIdx];
        dst[dIdx + 1] = srcData[sIdx + 1];
        dst[dIdx + 2] = srcData[sIdx + 2];
        dst[dIdx + 3] = 255;
        continue;
      }

      const da = dst[dIdx + 3];
      const invA = 255 - sa;
      if (da === 255) {
        dst[dIdx] = ((srcData[sIdx] * sa + dst[dIdx] * invA + 127) / 255) | 0;
        dst[dIdx + 1] = ((srcData[sIdx + 1] * sa + dst[dIdx + 1] * invA + 127) / 255) | 0;
        dst[dIdx + 2] = ((srcData[sIdx + 2] * sa + dst[dIdx + 2] * invA + 127) / 255) | 0;
        dst[dIdx + 3] = 255;
        continue;
      }

      const daInv = (da * invA) / 255;
      const outA = sa + daInv;
      if (outA <= 0) continue;
      dst[dIdx] = Math.round((srcData[sIdx] * sa + dst[dIdx] * daInv) / outA);
      dst[dIdx + 1] = Math.round((srcData[sIdx + 1] * sa + dst[dIdx + 1] * daInv) / outA);
      dst[dIdx + 2] = Math.round((srcData[sIdx + 2] * sa + dst[dIdx + 2] * daInv) / outA);
      dst[dIdx + 3] = Math.min(255, Math.round(outA));
    }
  }
}

export interface ComposeSceneRgbaParams {
  bg: RgbaImage;
  dst: Uint8Array;
  poses: readonly AnimatedAgentPose[];
  selectedAgentIndex: number;
  contactShadow?: RgbaImage;
  selectRing?: RgbaImage;
  selectArrow?: RgbaImage;
  loadSprite: (file: string, fallback: string) => RgbaImage | undefined;
  loadBubble: (file: string) => RgbaImage | undefined;
}

/**
 * Pure scene compositor: copies the floor background into `dst` and composites
 * grounded contact shadows, selection rings, z-ordered sprites, and readable
 * per-activity bubbles. Testable without native OpenTUI FFI.
 */
export function composeSceneRgba(params: ComposeSceneRgbaParams): RgbaImage {
  const { bg, dst, poses, selectedAgentIndex } = params;
  dst.set(bg.data);

  for (const p of poses) {
    const isSelected = p.idx === selectedAgentIndex;
    const spriteY = p.y + p.bobY;

    if (params.contactShadow) {
      blitRgbaSourceOver(
        dst,
        bg.width,
        bg.height,
        params.contactShadow,
        p.x + 3,
        p.y + 37
      );
    }

    if (isSelected && params.selectRing) {
      blitRgbaSourceOver(
        dst,
        bg.width,
        bg.height,
        params.selectRing,
        p.x + 1,
        p.y + 34
      );
    }

    const spriteImg = params.loadSprite(p.spriteFile, p.fallbackSpriteFile);
    if (spriteImg) {
      blitRgbaSourceOver(dst, bg.width, bg.height, spriteImg, p.x, spriteY);
    }

    if (isSelected && params.selectArrow) {
      blitRgbaSourceOver(
        dst,
        bg.width,
        bg.height,
        params.selectArrow,
        p.x + 10,
        Math.max(1, spriteY - 11)
      );
    }

    const bubbleImg =
      params.loadBubble(p.bubbleFile) ?? params.loadBubble("work-1.png");
    if (bubbleImg) {
      const top = Math.max(
        1,
        spriteY - 17 - (isSelected ? 11 : 0) + p.bubbleRise
      );
      blitRgbaSourceOver(dst, bg.width, bg.height, bubbleImg, p.x + 6, top);
    }
  }

  return {
    width: bg.width,
    height: bg.height,
    data: dst,
  };
}

/**
 * Composites pre-rendered Kairosoft-style isometric office floors, animated
 * role-matched agent sprites, grounded contact shadows, and readable bubbles
 * into a reusable RGBA8 buffer with zero per-frame native allocations.
 */
export class PngOfficeCompositor {
  private readonly owner: ResourceContext;
  private readonly assetsDir: string;
  private readonly cache = new Map<string, RgbaImage>();
  private readonly ring: NativeImage[] = [];
  private frameBuf = new Uint8Array(ASSET_WIDTH * ASSET_HEIGHT * 4);
  private disposed = false;

  constructor(owner: ResourceContext, assetsDir?: string) {
    this.owner = owner;
    const resolved = assetsDir ?? resolveAssetsDir();
    if (!resolved) {
      throw new Error("Could not locate assets/ directory for opencode-office.");
    }
    this.assetsDir = resolved;
  }

  private loadRgba(relPath: string): RgbaImage | undefined {
    if (this.disposed) return undefined;
    const cached = this.cache.get(relPath);
    if (cached) return cached;

    const fullPath = path.join(this.assetsDir, relPath);
    if (!fs.existsSync(fullPath)) return undefined;
    const bytes = fs.readFileSync(fullPath);
    const img = NativeImage.decode(bytes, { owner: this.owner });
    const raw = img.takeRaw();
    try {
      const rgba: RgbaImage = {
        width: raw.width,
        height: raw.height,
        data: new Uint8Array(raw.data),
      };
      this.cache.set(relPath, rgba);
      return rgba;
    } finally {
      raw.dispose();
      img.dispose();
    }
  }

  composeRgbaFromSample(
    floorInfo: FloorAssetInfo,
    sample: AnimatedSceneSample,
    selectedAgentIndex: number
  ): RgbaImage | null {
    if (this.disposed) return null;

    const bg = this.loadRgba(path.join("floors", floorInfo.file));
    if (!bg) return null;

    if (this.frameBuf.length !== bg.data.length) {
      this.frameBuf = new Uint8Array(bg.data.length);
    }

    return composeSceneRgba({
      bg,
      dst: this.frameBuf,
      poses: sample.poses,
      selectedAgentIndex,
      contactShadow: this.loadRgba(path.join("ui", "contact-shadow.png")),
      selectRing: this.loadRgba(path.join("ui", "select-ring.png")),
      selectArrow: this.loadRgba(path.join("ui", `select-arrow-${sample.arrowFrame}.png`)),
      loadSprite: (file, fallback) =>
        this.loadRgba(path.join("sprites", file)) ??
        this.loadRgba(path.join("sprites", fallback)),
      loadBubble: (file) => this.loadRgba(path.join("ui", file)),
    });
  }

  composeRgba(
    floor: OfficeFloor,
    options: { frame: number; selectedAgentIndex: number; themeId?: FloorAssetId }
  ): RgbaImage | null {
    const floorInfo = getFloorAssetById(options.themeId);
    const stateless = new OfficeAnimator(0);
    const sample = stateless.sample(
      `${floor.rootSessionID}:${floorInfo.id}`,
      floorInfo,
      floor.agents,
      options.selectedAgentIndex,
      options.frame * 500
    );
    return this.composeRgbaFromSample(floorInfo, sample, options.selectedAgentIndex);
  }

  createNativeImage(rgba: RgbaImage): NativeImage | null {
    if (this.disposed) return null;
    return NativeImage.fromRgba(
      rgba.data,
      rgba.width,
      rgba.height,
      rgba.width * 4,
      { owner: this.owner }
    );
  }

  composeFrame(
    floor: OfficeFloor,
    options: { frame: number; selectedAgentIndex: number; themeId?: FloorAssetId }
  ): NativeImage | null {
    const rgba = this.composeRgba(floor, options);
    if (!rgba) return null;

    const canvas = this.createNativeImage(rgba);
    if (!canvas) return null;

    this.ring.push(canvas);
    while (this.ring.length > 3) {
      const oldest = this.ring.shift();
      try {
        oldest?.dispose();
      } catch {
        // Ignore disposal errors
      }
    }

    return canvas;
  }

  getFloorLabel(themeId?: FloorAssetId): string {
    return getFloorAssetById(themeId).label ?? FLOOR_ASSETS[0].label;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const img of this.ring) {
      try {
        img.dispose();
      } catch {
        // Ignore
      }
    }
    this.ring.length = 0;
    this.cache.clear();
  }
}
