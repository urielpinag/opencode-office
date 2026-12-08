import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NativeImage, type ResourceContext } from "@opentui/core";
import type { AgentActivity, OfficeFloor } from "../types.js";
import {
  ASSET_HEIGHT,
  ASSET_WIDTH,
  FLOOR_ASSETS,
  getFloorAssetById,
  resolveAgentPlacements,
  type FloorAssetId,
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

function bubbleFileForActivity(
  activity: AgentActivity,
  phase: number,
  frame: number
): string | undefined {
  switch (activity) {
    case "waiting_permission":
      return `perm-${(frame % 2) + 1}.png`;
    case "waiting_form":
      return `question-${(frame % 2) + 1}.png`;
    case "editing":
    case "running":
    case "reading":
    case "searching":
      return `work-${(phase % 3) + 1}.png`;
    case "thinking":
      return `think-${(phase % 3) + 1}.png`;
    case "idle":
      return `sleep-${(phase % 3) + 1}.png`;
  }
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

/**
 * Composites pre-rendered Kairosoft-style isometric office floors, animated
 * role-matched agent sprites, sleeping/working bubbles, and selection highlights
 * into a reusable RGBA8 buffer with zero per-frame native image allocations.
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

  composeRgba(
    floor: OfficeFloor,
    options: { frame: number; selectedAgentIndex: number; themeId?: FloorAssetId }
  ): RgbaImage | null {
    if (this.disposed) return null;

    const floorInfo = getFloorAssetById(options.themeId);
    const bg = this.loadRgba(path.join("floors", floorInfo.file));
    if (!bg) return null;

    if (this.frameBuf.length !== bg.data.length) {
      this.frameBuf = new Uint8Array(bg.data.length);
    }
    this.frameBuf.set(bg.data);

    const placements = resolveAgentPlacements(floorInfo, floor.agents);
    placements.sort((a, b) => a.y - b.y);

    const ringImg = this.loadRgba(path.join("ui", "select-ring.png"));
    const arrowImg = this.loadRgba(
      path.join("ui", `select-arrow-${(options.frame % 2) + 1}.png`)
    );

    for (const p of placements) {
      const agent = floor.agents[p.idx];
      const phase = (options.frame + p.idx) % 6;
      const isSelected = p.idx === options.selectedAgentIndex;

      if (isSelected && ringImg) {
        blitRgbaSourceOver(this.frameBuf, bg.width, bg.height, ringImg, p.x + 2, p.y + 35);
      }

      const spriteFile = p.isWorking
        ? `${p.roleKey}-work-${(options.frame + p.idx) % 2 === 0 ? 1 : 2}.png`
        : `${p.roleKey}-idle-${phase < 3 ? 1 : 2}.png`;
      const fallbackFile = p.isWorking
        ? `default-work-${(options.frame + p.idx) % 2 === 0 ? 1 : 2}.png`
        : `default-idle-${phase < 3 ? 1 : 2}.png`;

      const spriteImg =
        this.loadRgba(path.join("sprites", spriteFile)) ??
        this.loadRgba(path.join("sprites", fallbackFile));

      if (spriteImg) {
        blitRgbaSourceOver(this.frameBuf, bg.width, bg.height, spriteImg, p.x, p.y);
      }

      if (isSelected && arrowImg) {
        blitRgbaSourceOver(
          this.frameBuf,
          bg.width,
          bg.height,
          arrowImg,
          p.x + 11,
          Math.max(1, p.y - 10)
        );
      }

      const bubbleFile = bubbleFileForActivity(agent.activity, phase, options.frame);
      if (bubbleFile) {
        const bubbleImg = this.loadRgba(path.join("ui", bubbleFile));
        if (bubbleImg) {
          const sleepRise = agent.activity === "idle" ? -(phase % 3) : 0;
          const top = Math.max(
            1,
            p.y - 14 - (isSelected ? 10 : 0) + sleepRise
          );
          blitRgbaSourceOver(this.frameBuf, bg.width, bg.height, bubbleImg, p.x + 8, top);
        }
      }
    }

    return {
      width: bg.width,
      height: bg.height,
      data: this.frameBuf,
    };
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
