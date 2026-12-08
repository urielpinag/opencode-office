import type { AgentActivity, OfficeAgent } from "../types.js";
import { assertNever } from "../util.js";
import {
  resolveAgentPlacements,
  type FloorAssetInfo,
  type RoleKey,
} from "./asset-layout.js";

export const DEFAULT_TWEEN_DURATION_MS = 460;
export const TWEEN_TICK_MS = 110;
export const WORK_TICK_MS = 500;
export const IDLE_TICK_MS = 1400;

export interface ActivityClip {
  readonly spriteMode: "work" | "idle";
  readonly spritePeriodMs: number;
  readonly bubblePrefix:
    | "perm"
    | "question"
    | "edit"
    | "run"
    | "read"
    | "search"
    | "think"
    | "sleep";
  readonly bubblePeriodMs: number;
  readonly bubbleFrameCount: 2 | 3;
  readonly bobPx: readonly [number, number];
  readonly bubbleRisePx: number;
}

export const ACTIVITY_CLIPS: Readonly<Record<AgentActivity, ActivityClip>> = {
  waiting_permission: {
    spriteMode: "work",
    spritePeriodMs: 420,
    bubblePrefix: "perm",
    bubblePeriodMs: 420,
    bubbleFrameCount: 2,
    bobPx: [0, -1],
    bubbleRisePx: 0,
  },
  waiting_form: {
    spriteMode: "work",
    spritePeriodMs: 520,
    bubblePrefix: "question",
    bubblePeriodMs: 520,
    bubbleFrameCount: 2,
    bobPx: [0, -1],
    bubbleRisePx: 0,
  },
  editing: {
    spriteMode: "work",
    spritePeriodMs: 480,
    bubblePrefix: "edit",
    bubblePeriodMs: 480,
    bubbleFrameCount: 2,
    bobPx: [0, 0],
    bubbleRisePx: 0,
  },
  running: {
    spriteMode: "work",
    spritePeriodMs: 400,
    bubblePrefix: "run",
    bubblePeriodMs: 400,
    bubbleFrameCount: 2,
    bobPx: [0, -1],
    bubbleRisePx: 0,
  },
  reading: {
    spriteMode: "work",
    spritePeriodMs: 750,
    bubblePrefix: "read",
    bubblePeriodMs: 750,
    bubbleFrameCount: 2,
    bobPx: [0, 0],
    bubbleRisePx: 0,
  },
  searching: {
    spriteMode: "work",
    spritePeriodMs: 560,
    bubblePrefix: "search",
    bubblePeriodMs: 560,
    bubbleFrameCount: 2,
    bobPx: [0, -1],
    bubbleRisePx: 0,
  },
  thinking: {
    spriteMode: "work",
    spritePeriodMs: 720,
    bubblePrefix: "think",
    bubblePeriodMs: 720,
    bubbleFrameCount: 3,
    bobPx: [0, 0],
    bubbleRisePx: 0,
  },
  idle: {
    spriteMode: "idle",
    spritePeriodMs: 1400,
    bubblePrefix: "sleep",
    bubblePeriodMs: 1400,
    bubbleFrameCount: 3,
    bobPx: [0, 0],
    bubbleRisePx: 1,
  },
};

export function getActivityClip(activity: AgentActivity): ActivityClip {
  switch (activity) {
    case "waiting_permission":
      return ACTIVITY_CLIPS.waiting_permission;
    case "waiting_form":
      return ACTIVITY_CLIPS.waiting_form;
    case "editing":
      return ACTIVITY_CLIPS.editing;
    case "running":
      return ACTIVITY_CLIPS.running;
    case "reading":
      return ACTIVITY_CLIPS.reading;
    case "searching":
      return ACTIVITY_CLIPS.searching;
    case "thinking":
      return ACTIVITY_CLIPS.thinking;
    case "idle":
      return ACTIVITY_CLIPS.idle;
    default:
      return assertNever(activity, "Unhandled AgentActivity");
  }
}

export function easeOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - (1 - u) ** 3;
}

export interface AnimatedAgentPose {
  idx: number;
  agentId: string;
  roleKey: RoleKey;
  activity: AgentActivity;
  x: number;
  y: number;
  bobY: number;
  isMoving: boolean;
  spriteFile: string;
  fallbackSpriteFile: string;
  bubbleFile: string;
  bubbleRise: number;
}

export interface AnimatedSceneSample {
  poses: AnimatedAgentPose[];
  arrowFrame: 1 | 2;
  hasActiveTweens: boolean;
  hasWorkingAgent: boolean;
  recommendedIntervalMs: number;
  poseKey: string;
}

interface AgentTrack {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startMs: number;
  durationMs: number;
}

/**
 * Data-driven animation sampler with smooth easeOutCubic slot-walk tweens,
 * aligned per-activity clip clocks, and painter's z-order sorting.
 */
export class OfficeAnimator {
  private readonly tracks = new Map<string, AgentTrack>();
  private readonly tweenDurationMs: number;
  private lastFloorKey = "";

  constructor(tweenDurationMs = DEFAULT_TWEEN_DURATION_MS) {
    this.tweenDurationMs = Math.max(0, tweenDurationMs);
  }

  sample(
    floorKey: string,
    floorInfo: FloorAssetInfo,
    agents: readonly Pick<OfficeAgent, "id" | "name" | "activity">[],
    selectedAgentIndex: number,
    nowMs: number
  ): AnimatedSceneSample {
    if (floorKey !== this.lastFloorKey) {
      this.tracks.clear();
      this.lastFloorKey = floorKey;
    }

    const placements = resolveAgentPlacements(floorInfo, agents);
    const seenIds = new Set<string>();
    const poses: AnimatedAgentPose[] = [];
    let hasActiveTweens = false;
    let hasWorkingAgent = false;

    for (const p of placements) {
      const agent = agents[p.idx];
      const agentId = agent.id || `${p.idx}:${agent.name}`;
      seenIds.add(agentId);

      if (agent.activity !== "idle") {
        hasWorkingAgent = true;
      }

      let track = this.tracks.get(agentId);
      if (!track) {
        track = {
          fromX: p.x,
          fromY: p.y,
          toX: p.x,
          toY: p.y,
          startMs: nowMs,
          durationMs: 0,
        };
        this.tracks.set(agentId, track);
      } else if (track.toX !== p.x || track.toY !== p.y) {
        let curX = track.toX;
        let curY = track.toY;
        if (track.durationMs > 0 && nowMs < track.startMs + track.durationMs) {
          const eased = easeOutCubic((nowMs - track.startMs) / track.durationMs);
          curX = Math.round(track.fromX + (track.toX - track.fromX) * eased);
          curY = Math.round(track.fromY + (track.toY - track.fromY) * eased);
        }
        track = {
          fromX: curX,
          fromY: curY,
          toX: p.x,
          toY: p.y,
          startMs: nowMs,
          durationMs: this.tweenDurationMs,
        };
        this.tracks.set(agentId, track);
      }

      let x = track.toX;
      let y = track.toY;
      let isMoving = false;
      if (track.durationMs > 0 && nowMs < track.startMs + track.durationMs) {
        const eased = easeOutCubic((nowMs - track.startMs) / track.durationMs);
        x = Math.round(track.fromX + (track.toX - track.fromX) * eased);
        y = Math.round(track.fromY + (track.toY - track.fromY) * eased);
        isMoving = true;
        hasActiveTweens = true;
      }

      const clip = getActivityClip(agent.activity);
      const phaseMs = Math.max(0, nowMs + p.idx * 170);

      let spriteFile: string;
      let fallbackSpriteFile: string;
      let bobY: number;

      if (isMoving) {
        const walkStep = Math.floor(phaseMs / 140) % 2;
        spriteFile = `${p.roleKey}-work-${walkStep + 1}.png`;
        fallbackSpriteFile = `default-work-${walkStep + 1}.png`;
        bobY = walkStep === 0 ? -1 : 0;
      } else {
        const spriteStep = Math.floor(phaseMs / clip.spritePeriodMs) % 2;
        spriteFile = `${p.roleKey}-${clip.spriteMode}-${spriteStep + 1}.png`;
        fallbackSpriteFile = `default-${clip.spriteMode}-${spriteStep + 1}.png`;
        bobY = clip.bobPx[spriteStep];
      }

      const bubbleStep = Math.floor(phaseMs / clip.bubblePeriodMs) % clip.bubbleFrameCount;
      const bubbleFile = `${clip.bubblePrefix}-${bubbleStep + 1}.png`;
      const bubbleRise = -bubbleStep * clip.bubbleRisePx;

      poses.push({
        idx: p.idx,
        agentId,
        roleKey: p.roleKey,
        activity: agent.activity,
        x,
        y,
        bobY,
        isMoving,
        spriteFile,
        fallbackSpriteFile,
        bubbleFile,
        bubbleRise,
      });
    }

    for (const id of this.tracks.keys()) {
      if (!seenIds.has(id)) {
        this.tracks.delete(id);
      }
    }

    poses.sort((a, b) => a.y - b.y || a.idx - b.idx);

    const arrowFrame: 1 | 2 = Math.floor(Math.max(0, nowMs) / 500) % 2 === 0 ? 1 : 2;
    const recommendedIntervalMs = hasActiveTweens
      ? TWEEN_TICK_MS
      : hasWorkingAgent
        ? WORK_TICK_MS
        : IDLE_TICK_MS;

    const poseSig = poses
      .map(
        (p) =>
          `${p.idx}:${p.x},${p.y + p.bobY}:${p.spriteFile}:${p.bubbleFile}:${p.bubbleRise}`
      )
      .join(";");
    const poseKey = `${floorKey}:${selectedAgentIndex}:${arrowFrame}|${poseSig}`;

    return {
      poses,
      arrowFrame,
      hasActiveTweens,
      hasWorkingAgent,
      recommendedIntervalMs,
      poseKey,
    };
  }
}
