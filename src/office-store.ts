import { createMemo } from "solid-js";
import type { PermissionRequest, Project, SessionInfo, SessionMessageInfo } from "@opencode/client";
import { getOfficeSyncSnapshot } from "./office-sync.js";
import { buildOfficeBuildings } from "./state.js";
import type { OfficeBuilding, OfficeFloor, PluginContext } from "./types.js";

/**
 * Resolves the configured company / HQ name from plugin options, defaulting to "Office".
 */
export function getOfficeName(ctx: PluginContext): string {
  const raw = ctx.options?.name;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return "Office";
}

/**
 * Creates a reactive memo computing all active OfficeBuildings (1 repo = 1 building)
 * by merging local OpenCode TUI data with cross-repo sessions synced from the server.
 */
export function createOfficeBuildingsMemo(ctx: PluginContext): () => OfficeBuilding[] {
  return createMemo(() => {
    const sync = getOfficeSyncSnapshot(ctx);

    // Merge local + remote sessions (preferring fresher updated timestamp or local copy)
    const sessionMap = new Map<string, SessionInfo>();
    for (const s of Object.values(sync.sessions)) {
      if (!s.time.archived) sessionMap.set(s.id, s);
    }
    for (const s of ctx.data.session.list()) {
      if (s.time.archived) continue;
      const existing = sessionMap.get(s.id);
      if (!existing || s.time.updated >= existing.time.updated) {
        sessionMap.set(s.id, s);
      }
    }

    // Merge local + remote projects
    const projectMap = new Map<string, Project>();
    for (const p of sync.projects) {
      projectMap.set(p.id, p);
    }
    for (const p of ctx.data.project.list()) {
      projectMap.set(p.id, p);
    }

    const configuredAgents = ctx.data.location.agent.list() ?? [];
    const rawHidden = ctx.options?.hiddenAgents;
    const hiddenAgents = Array.isArray(rawHidden)
      ? rawHidden.filter((v): v is string => typeof v === "string")
      : undefined;

    // Compute root & family across the merged session set so remote subagents resolve cleanly
    const childrenByParent = new Map<string, string[]>();
    for (const s of sessionMap.values()) {
      if (s.parentID) {
        const list = childrenByParent.get(s.parentID) ?? [];
        list.push(s.id);
        childrenByParent.set(s.parentID, list);
      }
    }

    const resolveRootID = (sessionID: string): string => {
      let current = sessionMap.get(sessionID);
      const visited = new Set<string>();
      while (current?.parentID && !visited.has(current.id)) {
        visited.add(current.id);
        const parent = sessionMap.get(current.parentID);
        if (!parent) break;
        current = parent;
      }
      if (current) return current.id;
      return ctx.data.session.root(sessionID) || sessionID;
    };

    const resolveFamilyIDs = (rootID: string): string[] => {
      const localFamily = ctx.data.session.family(rootID);
      const family = new Set<string>([rootID, ...localFamily]);
      const queue = [rootID];
      while (queue.length > 0) {
        const id = queue.shift()!;
        const kids = childrenByParent.get(id);
        if (!kids) continue;
        for (const kid of kids) {
          if (!family.has(kid)) {
            family.add(kid);
            queue.push(kid);
          }
        }
      }
      return Array.from(family);
    };

    return buildOfficeBuildings({
      sessions: Array.from(sessionMap.values()),
      projects: Array.from(projectMap.values()),
      configuredAgents,
      hiddenAgents,
      getRootID: resolveRootID,
      getFamilyIDs: resolveFamilyIDs,
      getStatus: (id) =>
        ctx.data.session.status(id) === "running" || sync.activeIDs[id] === true
          ? "running"
          : "idle",
      getMessages: (id) => {
        const local = ctx.data.session.message.list(id);
        return local.length > 0 ? local : (sync.messagesBySession[id] ?? []);
      },
      getPermissions: (id) => {
        const local = ctx.data.session.permission.list(id) ?? [];
        const remote = sync.permissionsBySession[id] ?? [];
        if (remote.length === 0) return local;
        if (local.length === 0) return remote;
        const byID = new Map<string, PermissionRequest>();
        for (const p of remote) byID.set(p.id, p);
        for (const p of local) byID.set(p.id, p);
        return Array.from(byID.values());
      },
      getForms: (id) => ctx.data.session.form.list(id),
      getCost: (id) => ctx.data.session.cost(id),
    });
  });
}

/**
 * Creates a reactive memo returning all OfficeFloors flattened in building display order.
 */
export function createOfficeFloorsMemo(ctx: PluginContext): () => OfficeFloor[] {
  const buildings = createOfficeBuildingsMemo(ctx);
  return createMemo(() => buildings().flatMap((b) => b.floors));
}

export function getSessionMessages(
  ctx: PluginContext,
  sessionID: string
): readonly SessionMessageInfo[] {
  const local = ctx.data.session.message.list(sessionID);
  if (local.length > 0) return local;
  return getOfficeSyncSnapshot(ctx).messagesBySession[sessionID] ?? [];
}

export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return text.slice(0, maxLen);
  return text.slice(0, maxLen - 1) + "…";
}
