import type { PermissionRequest } from "@opencode/client";
import type { Plugin } from "@opencode/plugin/tui";

export type PluginContext = Plugin.Context;
export type PluginRoute = ReturnType<PluginContext["ui"]["router"]["current"]>;

export type AgentActivity =
  | "idle"
  | "thinking"
  | "reading"
  | "editing"
  | "running"
  | "searching"
  | "waiting_permission"
  | "waiting_form";

export interface AgentInvocation {
  sessionID: string;
  title: string;
  status: "running" | "idle";
  activity: AgentActivity;
  currentTool?: string;
  detail?: string;
  updatedAt: number;
  permissionsCount: number;
  formsCount: number;
  isRoot: boolean;
}

export interface OfficeAgent {
  id: string;
  sessionID: string;
  activeSessionID?: string;
  hasRun: boolean;
  name: string;
  role: "primary" | "subagent";
  color: string;
  activity: AgentActivity;
  currentTool?: string;
  detail?: string;
  updatedAt: number;
  invocations: AgentInvocation[];
}

export interface PendingPermission {
  id: string;
  sessionID: string;
  agentName: string;
  action: string;
  summary: string;
  raw: PermissionRequest;
}

export interface OfficeFloor {
  floorNumber: number;
  buildingID: string;
  buildingName: string;
  rootSessionID: string;
  title: string;
  directory?: string;
  status: "running" | "idle";
  cost: number;
  updatedAt: number;
  agents: OfficeAgent[];
  permissions: PendingPermission[];
  formsCount: number;
}

export interface OfficeBuilding {
  id: string;
  name: string;
  directory?: string;
  status: "running" | "idle";
  pendingPermissions: number;
  pendingForms: number;
  updatedAt: number;
  floors: OfficeFloor[];
}
