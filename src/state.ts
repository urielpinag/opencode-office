import path from "node:path";
import type {
  AgentInfo,
  FormInfo,
  PermissionRequest,
  Project,
  SessionInfo,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageInfo,
} from "@opencode/client";
import type {
  AgentActivity,
  AgentInvocation,
  OfficeAgent,
  OfficeBuilding,
  OfficeFloor,
  PendingPermission,
} from "./types.js";
import { assertNever } from "./util.js";

const FALLBACK_PALETTE = [
  "#8b5cf6",
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#22d3ee",
  "#a78bfa",
  "#fb7185",
];

/**
 * Compact status badge for a session/floor:
 *  [+] pending permission or question
 *  [*] running
 *  [·] idle
 */
export function statusBadge(floor: Pick<OfficeFloor, "permissions" | "formsCount" | "status">): string {
  if (floor.permissions.length > 0 || floor.formsCount > 0) return "[+]";
  if (floor.status === "running") return "[*]";
  return "[·]";
}

/**
 * Maps an OpenCode tool name to a visual office activity.
 */
export function classifyToolActivity(toolName: string): AgentActivity {
  const name = toolName.toLowerCase();
  if (
    name === "read" ||
    name === "view" ||
    name === "read_file" ||
    name === "list_dir" ||
    name === "lsp" ||
    name.includes("read")
  ) {
    return "reading";
  }
  if (
    name === "edit" ||
    name === "write" ||
    name === "patch" ||
    name === "multiedit" ||
    name.includes("write") ||
    name.includes("edit")
  ) {
    return "editing";
  }
  if (
    name === "bash" ||
    name === "shell" ||
    name === "run" ||
    name === "command" ||
    name.includes("bash") ||
    name.includes("exec") ||
    name.includes("pty")
  ) {
    return "running";
  }
  if (
    name === "grep" ||
    name === "glob" ||
    name === "search" ||
    name === "find" ||
    name === "webfetch" ||
    name === "websearch" ||
    name.includes("search") ||
    name.includes("grep") ||
    name.includes("glob")
  ) {
    return "searching";
  }
  return "thinking";
}

/**
 * Generates a deterministic hex color for an agent name when none is configured.
 */
export function deterministicColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}

export function activityLabel(activity: AgentActivity): string {
  switch (activity) {
    case "waiting_permission":
      return "PERMISSION!";
    case "waiting_form":
      return "QUESTION";
    case "editing":
      return "editing";
    case "reading":
      return "reading";
    case "running":
      return "running";
    case "searching":
      return "searching";
    case "thinking":
      return "thinking";
    case "idle":
      return "idle";
    default:
      return assertNever(activity, "Unhandled AgentActivity");
  }
}

export function resolveBuildingName(
  project?: Project,
  directory?: string
): string {
  const explicit = project?.name?.trim();
  if (explicit) return explicit;

  const rawPath = (project?.canonical || directory || "").replace(/[/\\]+$/, "");
  if (rawPath) {
    const base = path.posix.basename(rawPath.replaceAll("\\", "/"));
    if (base && base !== "/" && base !== ".") return base;
  }
  return "workspace";
}

function summarizePermission(req: PermissionRequest): string {
  const resources = req.resources.filter(Boolean);
  if (resources.length > 0) {
    const first = resources[0];
    const extra = resources.length > 1 ? ` (+${resources.length - 1})` : "";
    return `${req.action}: ${first}${extra}`;
  }
  if (req.message) return `${req.action}: ${req.message}`;
  return req.action;
}

function isAssistantMessage(msg: SessionMessageInfo): msg is SessionMessageAssistant {
  return msg.type === "assistant";
}

function isActiveToolPart(
  part: SessionMessageAssistant["content"][number]
): part is SessionMessageAssistantTool {
  if (part.type !== "tool") return false;
  const status = part.state.status;
  return status === "running" || status === "streaming";
}

function inferSessionActivity(
  sessionStatus: "idle" | "running",
  messages: readonly SessionMessageInfo[],
  hasPermission: boolean,
  hasForm: boolean,
  fallbackAgentName: string
): { agentName: string; activity: AgentActivity; currentTool?: string; detail?: string } {
  let agentName = fallbackAgentName;
  let activeTool: SessionMessageAssistantTool | undefined;
  let lastTool: SessionMessageAssistantTool | undefined;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!isAssistantMessage(msg)) continue;
    if (msg.agent && agentName === fallbackAgentName) {
      agentName = msg.agent;
    }
    for (let j = msg.content.length - 1; j >= 0; j--) {
      const part = msg.content[j];
      if (part.type === "tool") {
        if (!lastTool) lastTool = part;
        if (!activeTool && isActiveToolPart(part)) {
          activeTool = part;
          break;
        }
      }
    }
    if (activeTool || msg.agent) break;
  }

  if (hasPermission) {
    return {
      agentName,
      activity: "waiting_permission",
      currentTool: activeTool?.name ?? lastTool?.name,
      detail: "Waiting for approval",
    };
  }

  if (hasForm) {
    return {
      agentName,
      activity: "waiting_form",
      currentTool: activeTool?.name ?? lastTool?.name,
      detail: "Waiting for input",
    };
  }

  if (activeTool) {
    const activity = classifyToolActivity(activeTool.name);
    const title =
      "title" in activeTool.state && typeof activeTool.state.title === "string"
        ? activeTool.state.title
        : undefined;
    return {
      agentName,
      activity,
      currentTool: activeTool.name,
      detail: title ?? activeTool.name,
    };
  }

  if (sessionStatus === "running") {
    return {
      agentName,
      activity: "thinking",
      detail: "Thinking...",
    };
  }

  return {
    agentName,
    activity: "idle",
    detail: lastTool ? `Last: ${lastTool.name}` : "Idle",
  };
}

export interface BuildOfficeFloorsInput {
  sessions: readonly SessionInfo[];
  projects?: readonly Project[];
  configuredAgents: readonly AgentInfo[];
  hiddenAgents?: readonly string[];
  getRootID: (sessionID: string) => string;
  getFamilyIDs: (rootSessionID: string) => readonly string[];
  getStatus: (sessionID: string) => "idle" | "running";
  getMessages: (sessionID: string) => readonly SessionMessageInfo[];
  getPermissions: (sessionID: string) => readonly PermissionRequest[] | undefined;
  getForms: (sessionID: string) => readonly FormInfo[] | undefined;
  getCost: (sessionID: string) => number;
}

function compareFloors(a: OfficeFloor, b: OfficeFloor): number {
  const aAlert = a.permissions.length + a.formsCount > 0 ? 1 : 0;
  const bAlert = b.permissions.length + b.formsCount > 0 ? 1 : 0;
  if (aAlert !== bAlert) return bAlert - aAlert;

  const aRun = a.status === "running" ? 1 : 0;
  const bRun = b.status === "running" ? 1 : 0;
  if (aRun !== bRun) return bRun - aRun;

  return b.updatedAt - a.updatedAt;
}

function compareInvocations(a: AgentInvocation, b: AgentInvocation): number {
  const aAlert = a.permissionsCount + a.formsCount > 0 ? 1 : 0;
  const bAlert = b.permissionsCount + b.formsCount > 0 ? 1 : 0;
  if (aAlert !== bAlert) return bAlert - aAlert;

  const aRun = a.status === "running" ? 1 : 0;
  const bRun = b.status === "running" ? 1 : 0;
  if (aRun !== bRun) return bRun - aRun;

  return b.updatedAt - a.updatedAt;
}

/**
 * Groups active OpenCode sessions into OfficeBuildings (1 repo/project = 1 building)
 * and OfficeFloors (1 root session = 1 floor), maintaining a fixed roster of configured
 * agents per floor and grouping repeated subagent calls into invocation history.
 */
export function buildOfficeBuildings(input: BuildOfficeFloorsInput): OfficeBuilding[] {
  const hiddenSet = new Set(
    (input.hiddenAgents ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );

  const visibleConfigured = input.configuredAgents
    .filter(
      (a) =>
        !a.hidden &&
        !hiddenSet.has(a.id.toLowerCase()) &&
        !hiddenSet.has(a.name.toLowerCase())
    )
    .slice()
    .sort((a, b) => {
      const aPri = a.mode === "primary" ? 0 : 1;
      const bPri = b.mode === "primary" ? 0 : 1;
      if (aPri !== bPri) return aPri - bPri;
      return a.name.localeCompare(b.name);
    });

  const agentMetaMap = new Map<string, AgentInfo>();
  for (const agent of input.configuredAgents) {
    agentMetaMap.set(agent.name.toLowerCase(), agent);
    agentMetaMap.set(agent.id.toLowerCase(), agent);
  }

  const projectByID = new Map<string, Project>();
  for (const project of input.projects ?? []) {
    projectByID.set(project.id, project);
  }

  const sessionByID = new Map<string, SessionInfo>();
  const rootsMap = new Map<string, SessionInfo>();

  for (const session of input.sessions) {
    if (session.time.archived) continue;
    sessionByID.set(session.id, session);
  }

  for (const session of sessionByID.values()) {
    const rootID = input.getRootID(session.id) || session.id;
    if (!rootsMap.has(rootID)) {
      const rootSession = sessionByID.get(rootID) ?? session;
      if (!rootSession.time.archived) {
        rootsMap.set(rootID, rootSession);
      }
    }
  }

  const buildingMap = new Map<
    string,
    { id: string; name: string; directory?: string; floors: OfficeFloor[] }
  >();

  for (const [rootID, rootSession] of rootsMap.entries()) {
    const rawFamily = input.getFamilyIDs(rootID);
    const familySet = new Set<string>([rootID, ...rawFamily]);
    for (const s of sessionByID.values()) {
      if (input.getRootID(s.id) === rootID) {
        familySet.add(s.id);
      }
    }

    const permissions: PendingPermission[] = [];
    let formsCount = 0;
    let floorRunning = false;
    let latestUpdated = rootSession.time.updated;

    const invocationsByAgent = new Map<string, AgentInvocation[]>();
    const orderedIDs = [rootID, ...Array.from(familySet).filter((id) => id !== rootID)];

    for (const sid of orderedIDs) {
      const s = sessionByID.get(sid);
      const isRoot = sid === rootID;
      const status = input.getStatus(sid);
      if (status === "running") floorRunning = true;
      if (s && s.time.updated > latestUpdated) {
        latestUpdated = s.time.updated;
      }

      const perms = input.getPermissions(sid) ?? [];
      const forms = input.getForms(sid) ?? [];
      formsCount += forms.length;

      const messages = input.getMessages(sid);
      const fallbackName = s?.agent ?? (isRoot ? "orchestrator" : "subagent");
      const inferred = inferSessionActivity(
        status,
        messages,
        perms.length > 0,
        forms.length > 0,
        fallbackName
      );

      for (const perm of perms) {
        permissions.push({
          id: perm.id,
          sessionID: sid,
          agentName: inferred.agentName,
          action: perm.action,
          summary: summarizePermission(perm),
          raw: perm,
        });
      }

      const key = inferred.agentName.toLowerCase();
      const list = invocationsByAgent.get(key) ?? [];
      list.push({
        sessionID: sid,
        title: s?.title?.trim() || (isRoot ? "Main session" : `Run ${list.length + 1}`),
        status,
        activity: inferred.activity,
        currentTool: inferred.currentTool,
        detail: inferred.detail,
        updatedAt: s?.time.updated ?? latestUpdated,
        permissionsCount: perms.length,
        formsCount: forms.length,
        isRoot,
      });
      invocationsByAgent.set(key, list);
    }

    // Assemble fixed roster: all visible configured agents + any ad-hoc agents seen in this session
    const rosterKeys: string[] = [];
    const seenKeys = new Set<string>();

    for (const cfg of visibleConfigured) {
      const key = cfg.name.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        rosterKeys.push(key);
      }
    }
    for (const key of invocationsByAgent.keys()) {
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        rosterKeys.push(key);
      }
    }

    const agents: OfficeAgent[] = [];
    for (const key of rosterKeys) {
      const cfg = agentMetaMap.get(key);
      const invocations = (invocationsByAgent.get(key) ?? []).slice().sort(compareInvocations);
      const top = invocations[0];
      const name = cfg?.name ?? key;
      const role: "primary" | "subagent" =
        cfg?.mode === "primary" || top?.isRoot ? "primary" : "subagent";
      const color = cfg?.color ?? deterministicColor(name);

      agents.push({
        id: `${rootID}:${key}`,
        sessionID: top?.sessionID ?? rootID,
        activeSessionID: top?.sessionID,
        hasRun: invocations.length > 0,
        name,
        role,
        color,
        activity: top?.activity ?? "idle",
        currentTool: top?.currentTool,
        detail: top?.detail ?? "In lounge",
        updatedAt: top?.updatedAt ?? rootSession.time.updated,
        invocations,
      });
    }

    const project = projectByID.get(rootSession.projectID);
    const directory = project?.canonical ?? rootSession.location?.directory;
    const normalizedDir = directory?.replace(/[/\\]+$/, "");
    const buildingID = rootSession.projectID || normalizedDir || "workspace";
    const buildingName = resolveBuildingName(project, directory);

    const title = rootSession.title?.trim() || `Session ${rootID.slice(0, 8)}`;

    const floor: OfficeFloor = {
      floorNumber: 0,
      buildingID,
      buildingName,
      rootSessionID: rootID,
      title,
      directory,
      status: floorRunning ? "running" : "idle",
      cost: input.getCost(rootID) || rootSession.cost || 0,
      updatedAt: latestUpdated,
      agents,
      permissions,
      formsCount,
    };

    let group = buildingMap.get(buildingID);
    if (!group) {
      group = {
        id: buildingID,
        name: buildingName,
        directory,
        floors: [],
      };
      buildingMap.set(buildingID, group);
    }
    group.floors.push(floor);
  }

  const buildings: OfficeBuilding[] = [];

  for (const group of buildingMap.values()) {
    group.floors.sort(compareFloors);
    const total = group.floors.length;
    let pendingPermissions = 0;
    let pendingForms = 0;
    let running = false;
    let updatedAt = 0;

    for (let i = 0; i < total; i++) {
      const f = group.floors[i];
      f.floorNumber = total - i;
      pendingPermissions += f.permissions.length;
      pendingForms += f.formsCount;
      if (f.status === "running") running = true;
      if (f.updatedAt > updatedAt) updatedAt = f.updatedAt;
    }

    buildings.push({
      id: group.id,
      name: group.name,
      directory: group.directory,
      status: running ? "running" : "idle",
      pendingPermissions,
      pendingForms,
      updatedAt,
      floors: group.floors,
    });
  }

  buildings.sort((a, b) => {
    const aAlert = a.pendingPermissions + a.pendingForms > 0 ? 1 : 0;
    const bAlert = b.pendingPermissions + b.pendingForms > 0 ? 1 : 0;
    if (aAlert !== bAlert) return bAlert - aAlert;

    const aRun = a.status === "running" ? 1 : 0;
    const bRun = b.status === "running" ? 1 : 0;
    if (aRun !== bRun) return bRun - aRun;

    return b.updatedAt - a.updatedAt;
  });

  return buildings;
}

/**
 * Convenience helper returning all OfficeFloors flattened in building display order.
 */
export function buildOfficeFloors(input: BuildOfficeFloorsInput): OfficeFloor[] {
  return buildOfficeBuildings(input).flatMap((b) => b.floors);
}
