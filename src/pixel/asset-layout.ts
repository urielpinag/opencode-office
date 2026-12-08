import type { OfficeAgent } from "../types.js";

export const ASSET_WIDTH = 576;
export const ASSET_HEIGHT = 240;

export const SPRITE_WIDTH = 36;
export const SPRITE_HEIGHT = 44;

export type FloorAssetId = "startup-loft" | "executive-suite" | "cyber-ops";

export const DEFAULT_FLOOR_THEME: FloorAssetId = "startup-loft";

export type RoleKey =
  | "orchestrator"
  | "analyst"
  | "scout"
  | "implementer"
  | "tester"
  | "reviewer"
  | "documenter"
  | "default";

export const ROLE_KEYS: readonly RoleKey[] = [
  "orchestrator",
  "analyst",
  "scout",
  "implementer",
  "tester",
  "reviewer",
  "documenter",
  "default",
];

export const ROLE_ZONE_LABELS: Record<RoleKey, string> = {
  orchestrator: "Boss Office",
  analyst: "Analytics Desk",
  scout: "Recon Desk",
  implementer: "Dev Station",
  tester: "QA Lab",
  reviewer: "Audit Desk",
  documenter: "Docs Library",
  default: "Flex Desk",
};

export interface Point2D {
  x: number;
  y: number;
}

export interface FloorAssetInfo {
  id: FloorAssetId;
  label: string;
  description: string;
  file: string;
  roleDesks: Record<RoleKey, Point2D>;
  deskSlots: readonly Point2D[];
  bossIdleSlot: Point2D;
  loungeSlots: readonly Point2D[];
}

export const FLOOR_ASSETS: readonly FloorAssetInfo[] = [
  {
    id: "startup-loft",
    label: "Startup Loft",
    description: "Sunlit indie studio with soda machine, whiteboard, and aquarium",
    file: "startup-loft.png",
    roleDesks: {
      orchestrator: { x: 248, y: 65 },
      analyst: { x: 184, y: 91 },
      scout: { x: 358, y: 111 },
      implementer: { x: 120, y: 123 },
      tester: { x: 302, y: 141 },
      reviewer: { x: 242, y: 171 },
      documenter: { x: 178, y: 117 },
      default: { x: 124, y: 39 },
    },
    deskSlots: [
      { x: 248, y: 65 },
      { x: 184, y: 91 },
      { x: 358, y: 111 },
      { x: 120, y: 123 },
      { x: 302, y: 141 },
      { x: 242, y: 171 },
      { x: 178, y: 117 },
      { x: 124, y: 39 },
    ],
    bossIdleSlot: { x: 287, y: 49 },
    loungeSlots: [
      { x: 330, y: 62 },
      { x: 376, y: 80 },
      { x: 386, y: 164 },
      { x: 338, y: 184 },
      { x: 134, y: 178 },
      { x: 394, y: 96 },
      { x: 96, y: 156 },
      { x: 62, y: 138 },
    ],
  },
  {
    id: "executive-suite",
    label: "Executive Suite",
    description: "Wood-paneled HQ with panoramic skyline windows and espresso bar",
    file: "executive-suite.png",
    roleDesks: {
      orchestrator: { x: 272, y: 6 },
      analyst: { x: 196, y: 40 },
      scout: { x: 268, y: 72 },
      implementer: { x: 68, y: 103 },
      tester: { x: 136, y: 139 },
      reviewer: { x: 216, y: 83 },
      documenter: { x: 148, y: 47 },
      default: { x: 342, y: 39 },
    },
    deskSlots: [
      { x: 272, y: 6 },
      { x: 196, y: 40 },
      { x: 268, y: 72 },
      { x: 68, y: 103 },
      { x: 136, y: 139 },
      { x: 216, y: 83 },
      { x: 148, y: 47 },
      { x: 342, y: 39 },
    ],
    bossIdleSlot: { x: 342, y: 126 },
    loungeSlots: [
      { x: 304, y: 144 },
      { x: 258, y: 154 },
      { x: 212, y: 168 },
      { x: 332, y: 180 },
      { x: 280, y: 180 },
      { x: 118, y: 184 },
      { x: 164, y: 180 },
      { x: 64, y: 164 },
    ],
  },
  {
    id: "cyber-ops",
    label: "Cyber Ops",
    description: "Dark-mode engineering room with server racks and wall telemetry",
    file: "cyber-ops.png",
    roleDesks: {
      orchestrator: { x: 210, y: 41 },
      analyst: { x: 146, y: 71 },
      scout: { x: 82, y: 103 },
      implementer: { x: 178, y: 143 },
      tester: { x: 240, y: 111 },
      reviewer: { x: 300, y: 81 },
      documenter: { x: 184, y: 75 },
      default: { x: 236, y: 59 },
    },
    deskSlots: [
      { x: 210, y: 41 },
      { x: 146, y: 71 },
      { x: 82, y: 103 },
      { x: 178, y: 143 },
      { x: 240, y: 111 },
      { x: 300, y: 81 },
      { x: 184, y: 75 },
      { x: 236, y: 59 },
    ],
    bossIdleSlot: { x: 346, y: 108 },
    loungeSlots: [
      { x: 382, y: 134 },
      { x: 422, y: 150 },
      { x: 364, y: 166 },
      { x: 314, y: 172 },
      { x: 264, y: 186 },
      { x: 124, y: 186 },
      { x: 70, y: 168 },
      { x: 398, y: 190 },
    ],
  },
];

export const DESK_SLOTS: readonly Point2D[] = FLOOR_ASSETS[0].deskSlots;
export const LOUNGE_SLOTS: readonly Point2D[] = FLOOR_ASSETS[0].loungeSlots;

export function resolveRoleKey(agentName: string): RoleKey {
  const lower = agentName.toLowerCase();
  for (const role of ROLE_KEYS) {
    if (role !== "default" && (lower === role || lower.includes(role))) {
      return role;
    }
  }
  return "default";
}

export interface AgentPlacement {
  idx: number;
  x: number;
  y: number;
  roleKey: RoleKey;
  isWorking: boolean;
}

export function resolveAgentPlacements(
  floorInfo: FloorAssetInfo,
  agents: readonly Pick<OfficeAgent, "name" | "activity">[]
): AgentPlacement[] {
  const usedDesks = new Set<string>();
  const keyOf = (p: Point2D) => `${p.x},${p.y}`;
  const placements: AgentPlacement[] = [];
  let loungeCursor = 0;
  let bossIdleUsed = false;

  for (let idx = 0; idx < agents.length; idx++) {
    const agent = agents[idx];
    const roleKey = resolveRoleKey(agent.name);
    const isWorking = agent.activity !== "idle";

    if (isWorking) {
      const preferred = floorInfo.roleDesks[roleKey];
      let chosen: Point2D | undefined;
      if (!usedDesks.has(keyOf(preferred))) {
        chosen = preferred;
      } else {
        chosen = floorInfo.deskSlots.find((s) => !usedDesks.has(keyOf(s)));
      }
      if (chosen) {
        usedDesks.add(keyOf(chosen));
        placements.push({ idx, x: chosen.x, y: chosen.y, roleKey, isWorking: true });
        continue;
      }
    }

    if (roleKey === "orchestrator" && !bossIdleUsed) {
      bossIdleUsed = true;
      placements.push({
        idx,
        x: floorInfo.bossIdleSlot.x,
        y: floorInfo.bossIdleSlot.y,
        roleKey,
        isWorking: false,
      });
      continue;
    }

    const lounge = floorInfo.loungeSlots[loungeCursor % floorInfo.loungeSlots.length];
    loungeCursor++;
    placements.push({
      idx,
      x: lounge.x,
      y: lounge.y,
      roleKey,
      isWorking: false,
    });
  }

  return placements;
}

export function getFloorAssetById(id: string | undefined): FloorAssetInfo {
  if (id) {
    const match = FLOOR_ASSETS.find((f) => f.id === id);
    if (match) return match;
  }
  return FLOOR_ASSETS[0];
}

export function parseFloorThemeArg(input: string): FloorAssetId | undefined {
  const norm = input.trim().toLowerCase();
  if (!norm) return undefined;
  if (norm === "startup-loft" || norm === "startup" || norm === "loft") {
    return "startup-loft";
  }
  if (norm === "executive-suite" || norm === "executive" || norm === "suite" || norm === "exec") {
    return "executive-suite";
  }
  if (norm === "cyber-ops" || norm === "cyber" || norm === "ops" || norm === "dark") {
    return "cyber-ops";
  }
  return undefined;
}
