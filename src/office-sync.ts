import crypto from "node:crypto";
import os from "node:os";
import type {
  PermissionRequest,
  Project,
  SessionInfo,
  SessionMessageInfo,
} from "@opencode/client";
import type { PluginContext } from "./types.js";
import { isRecord } from "./util.js";

export interface InstancePresence {
  directory?: string;
  openSessionIDs: string[];
  lastSeen: number;
}

export interface OfficeSyncSnapshot {
  projects: Project[];
  sessions: Record<string, SessionInfo>;
  activeIDs: Record<string, true>;
  messagesBySession: Record<string, SessionMessageInfo[]>;
  permissionsBySession: Record<string, PermissionRequest[]>;
}

const INSTANCE_TTL_MS = 25_000;
const HEARTBEAT_MS = 8_000;
const POLL_MS = 4_000;
const IDLE_POLL_MS = 12_000;
const DEBOUNCE_MS = 500;
const MAX_RECENT_PROJECTS = 4;
const MAX_CONTEXT_FETCHES = 8;
const MAX_CACHED_MESSAGE_SESSIONS = 40;

export function extractActiveSessionIDs(raw: unknown): Record<string, true> {
  const activeIDs: Record<string, true> = {};
  if (!isRecord(raw)) return activeIDs;
  const record = isRecord(raw.data) ? raw.data : raw;
  for (const sid of Object.keys(record)) {
    activeIDs[sid] = true;
  }
  return activeIDs;
}

export function evictStaleMessageEntries(
  messagesBySession: Record<string, SessionMessageInfo[]>,
  lastMsgSigs: Map<string, string>,
  keepIDs: ReadonlySet<string>,
  maxEntries = MAX_CACHED_MESSAGE_SESSIONS
): string[] {
  const evicted: string[] = [];
  for (const sid of Object.keys(messagesBySession)) {
    if (!keepIDs.has(sid)) {
      delete messagesBySession[sid];
      lastMsgSigs.delete(sid);
      evicted.push(sid);
    }
  }
  const remaining = Object.keys(messagesBySession);
  if (remaining.length > maxEntries) {
    const excess = remaining.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      const sid = remaining[i];
      delete messagesBySession[sid];
      lastMsgSigs.delete(sid);
      evicted.push(sid);
    }
  }
  return evicted;
}

export function messageListSignature(msgs: readonly SessionMessageInfo[]): string {
  const len = msgs.length;
  if (len === 0) return "0";
  const last = msgs[len - 1];
  if (last.type === "assistant") {
    const partsLen = last.content.length;
    const lastPart = partsLen > 0 ? last.content[partsLen - 1] : undefined;
    const lastTextLen =
      lastPart && lastPart.type === "text" ? lastPart.text.length : 0;
    return `${len}:${last.id}:${last.time.completed ?? 0}:${partsLen}:${lastTextLen}`;
  }
  if (last.type === "user") {
    return `${len}:${last.id}:${last.text.length}`;
  }
  return `${len}:${last.id}`;
}

interface SyncController {
  snapshot: OfficeSyncSnapshot;
  trigger: () => void;
  fetchContext: (sessionID: string) => Promise<SessionMessageInfo[]>;
  dispose: () => void;
}

const controllers = new WeakMap<PluginContext, SyncController>();

function normalizeDir(dir?: string): string | undefined {
  if (!dir) return undefined;
  return dir.replace(/[/\\]+$/, "") || "/";
}

function getOwnOpenSessionIDs(ctx: PluginContext): string[] {
  const ids = new Set<string>();
  const route = ctx.ui.router.current();
  if (route.type === "session" && route.sessionID) {
    ids.add(route.sessionID);
  }
  try {
    for (const tab of ctx.ui.tabs.list()) {
      if (tab.sessionID) ids.add(tab.sessionID);
    }
  } catch {
    // Tabs may not be enabled
  }
  return Array.from(ids);
}

export function getOfficeSyncSnapshot(ctx: PluginContext): OfficeSyncSnapshot {
  return (
    controllers.get(ctx)?.snapshot ?? {
      projects: [],
      sessions: {},
      activeIDs: {},
      messagesBySession: {},
      permissionsBySession: {},
    }
  );
}

export function triggerOfficeSync(ctx: PluginContext): void {
  controllers.get(ctx)?.trigger();
}

export async function fetchSessionContext(
  ctx: PluginContext,
  sessionID: string
): Promise<SessionMessageInfo[]> {
  const local = ctx.data.session.message.list(sessionID);
  if (local.length > 0) return local;
  const ctrl = controllers.get(ctx);
  if (ctrl) return ctrl.fetchContext(sessionID);
  try {
    const msgs = await ctx.client.session.context({ sessionID });
    return Array.isArray(msgs) ? msgs : [];
  } catch {
    return [];
  }
}

export interface StartOfficeSyncOptions {
  onSyncError?: (stage: string, error: unknown) => void;
}

export function startOfficeSync(
  ctx: PluginContext,
  options?: StartOfficeSyncOptions
): () => void {
  const existing = controllers.get(ctx);
  if (existing) return existing.dispose;

  const reportError = options?.onSyncError;

  const instanceID = crypto.randomUUID();
  const homeDir = normalizeDir(os.homedir());

  const [presenceStore, updatePresence] = ctx.storage.store<{
    instances: Record<string, InstancePresence>;
  }>("office-instances", {
    initial: { instances: {} },
  });

  const [snapshot, updateSnapshot] = ctx.storage.memory<OfficeSyncSnapshot>(
    "office-remote-snapshot",
    {
      initial: {
        projects: [],
        sessions: {},
        activeIDs: {},
        messagesBySession: {},
        permissionsBySession: {},
      },
    }
  );

  let disposed = false;
  let syncing = false;
  let pendingResync = false;
  let lastSyncAt = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  let lastProjectsSig = "";
  let lastSessionsSig = "";
  let lastActiveSig = "";
  let lastPermsSig = "";
  const lastMsgSigs = new Map<string, string>();

  async function publishPresence(): Promise<void> {
    if (disposed) return;
    const now = Date.now();
    const dir = normalizeDir(ctx.location?.directory ?? ctx.data.location.default()?.directory);
    const openSessionIDs = getOwnOpenSessionIDs(ctx);
    try {
      await updatePresence((draft) => {
        for (const [id, info] of Object.entries(draft.instances)) {
          if (now - info.lastSeen > INSTANCE_TTL_MS) {
            delete draft.instances[id];
          }
        }
        draft.instances[instanceID] = {
          directory: dir,
          openSessionIDs,
          lastSeen: now,
        };
      });
    } catch (err) {
      reportError?.("publishPresence", err);
    }
  }

  async function runSync(): Promise<void> {
    if (disposed) return;
    if (syncing) {
      pendingResync = true;
      return;
    }
    syncing = true;
    try {
      const [projectsRes, activeRes] = await Promise.allSettled([
        ctx.client.project.list(),
        ctx.client.session.active(),
      ]);

      if (disposed) return;

      const remoteProjects: Project[] =
        projectsRes.status === "fulfilled" && Array.isArray(projectsRes.value)
          ? projectsRes.value
          : [];
      const localProjects = ctx.data.project.list() ?? [];
      const projectMap = new Map<string, Project>();
      for (const p of [...localProjects, ...remoteProjects]) {
        projectMap.set(p.id, p);
      }

      const activeIDs =
        activeRes.status === "fulfilled"
          ? extractActiveSessionIDs(activeRes.value)
          : {};

      const peerDirs = new Set<string>();
      const peerOpenSessions = new Set<string>();
      const now = Date.now();
      for (const peer of Object.values(presenceStore.instances)) {
        if (now - peer.lastSeen > INSTANCE_TTL_MS) continue;
        const nd = normalizeDir(peer.directory);
        if (nd) peerDirs.add(nd);
        for (const sid of peer.openSessionIDs ?? []) {
          peerOpenSessions.add(sid);
        }
      }
      const ownDir = normalizeDir(ctx.location?.directory);
      if (ownDir) peerDirs.add(ownDir);

      // Ensure active running sessions or peer-open sessions are resolved even if their project wasn't matched yet
      const fetchedSessions = new Map<string, SessionInfo>();
      const neededSessionIDs = new Set<string>([
        ...Object.keys(activeIDs),
        ...peerOpenSessions,
      ]);

      await Promise.allSettled(
        Array.from(neededSessionIDs)
          .slice(0, 16)
          .map(async (sid) => {
            const local = ctx.data.session.get(sid);
            if (local) {
              fetchedSessions.set(sid, local);
              return;
            }
            const info = await ctx.client.session.get({ sessionID: sid });
            if (info) fetchedSessions.set(info.id, info);
          })
      );

      // Select target projects: peer TUI directories, projects with active sessions, and top recent repos
      const targetProjects = new Map<string, Project>();
      for (const p of projectMap.values()) {
        const canonical = normalizeDir(p.canonical);
        if (canonical && peerDirs.has(canonical)) {
          targetProjects.set(p.id, p);
        }
      }
      for (const s of fetchedSessions.values()) {
        const p = projectMap.get(s.projectID);
        if (p) targetProjects.set(p.id, p);
      }

      const sortedRecent = Array.from(projectMap.values())
        .filter((p) => {
          const canonical = normalizeDir(p.canonical);
          return canonical && canonical !== homeDir;
        })
        .sort((a, b) => {
          const aTime = a.time.active ?? a.time.updated ?? 0;
          const bTime = b.time.active ?? b.time.updated ?? 0;
          return bTime - aTime;
        });

      for (const p of sortedRecent.slice(0, MAX_RECENT_PROJECTS)) {
        targetProjects.set(p.id, p);
      }

      const permissionsBySession: Record<string, PermissionRequest[]> = {};

      await Promise.allSettled(
        Array.from(targetProjects.values()).map(async (p) => {
          const [sessRes, permRes] = await Promise.allSettled([
            ctx.client.session.list({ project: p.id, limit: 15 }),
            ctx.client.permission.request.list({
              location: { directory: p.canonical },
            }),
          ]);

          if (sessRes.status === "fulfilled" && Array.isArray(sessRes.value?.data)) {
            for (const s of sessRes.value.data) {
              if (!s.time.archived) {
                fetchedSessions.set(s.id, s);
              }
            }
          }

          if (permRes.status === "fulfilled" && Array.isArray(permRes.value?.data)) {
            for (const req of permRes.value.data) {
              const list = permissionsBySession[req.sessionID] ?? [];
              list.push(req);
              permissionsBySession[req.sessionID] = list;
            }
          }
        })
      );

      // Fetch message context for running or peer-open remote sessions not already in local data
      const contextCandidates = new Set<string>([
        ...Object.keys(activeIDs),
        ...Object.keys(permissionsBySession),
        ...peerOpenSessions,
      ]);

      const messagesBySession: Record<string, SessionMessageInfo[]> = {
        ...snapshot.messagesBySession,
      };
      let fetches = 0;
      await Promise.allSettled(
        Array.from(contextCandidates).map(async (sid) => {
          if (fetches >= MAX_CONTEXT_FETCHES) return;
          if (ctx.data.session.message.list(sid).length > 0) return;
          fetches++;
          const msgs = await ctx.client.session.context({ sessionID: sid });
          if (Array.isArray(msgs)) {
            messagesBySession[sid] = msgs;
          }
        })
      );

      const keepMessageIDs = new Set<string>([
        ...fetchedSessions.keys(),
        ...ctx.data.session.list().map((s) => s.id),
        ...Object.keys(activeIDs),
        ...peerOpenSessions,
      ]);
      const evictedMsgIDs = evictStaleMessageEntries(
        messagesBySession,
        lastMsgSigs,
        keepMessageIDs
      );

      if (disposed) return;
      lastSyncAt = Date.now();

      const nextProjects = Array.from(projectMap.values());
      const projectsSig = nextProjects
        .map((p) => `${p.id}:${p.name ?? ""}:${p.canonical ?? ""}:${p.time.active ?? p.time.updated ?? 0}`)
        .sort()
        .join("|");

      const nextSessions = Object.fromEntries(fetchedSessions.entries());
      const sessionsSig = Object.values(nextSessions)
        .map((s) => `${s.id}:${s.time.updated}:${s.title ?? ""}:${s.cost ?? 0}:${s.agent ?? ""}:${s.parentID ?? ""}`)
        .sort()
        .join("|");

      const activeSig = Object.keys(activeIDs).sort().join("|");

      const permsSig = Object.entries(permissionsBySession)
        .map(([sid, list]) => `${sid}:${list.map((r) => r.id).sort().join(",")}`)
        .sort()
        .join("|");

      const changedMsgEntries: Array<[string, SessionMessageInfo[]]> = [];
      for (const [sid, msgs] of Object.entries(messagesBySession)) {
        const sig = messageListSignature(msgs);
        if (lastMsgSigs.get(sid) !== sig) {
          changedMsgEntries.push([sid, msgs]);
        }
      }

      const projectsChanged = projectsSig !== lastProjectsSig;
      const sessionsChanged = sessionsSig !== lastSessionsSig;
      const activeChanged = activeSig !== lastActiveSig;
      const permsChanged = permsSig !== lastPermsSig;
      const msgsChanged = changedMsgEntries.length > 0 || evictedMsgIDs.length > 0;

      if (
        projectsChanged ||
        sessionsChanged ||
        activeChanged ||
        permsChanged ||
        msgsChanged
      ) {
        updateSnapshot((draft) => {
          if (projectsChanged) draft.projects = nextProjects;
          if (sessionsChanged) draft.sessions = nextSessions;
          if (activeChanged) draft.activeIDs = activeIDs;
          if (permsChanged) draft.permissionsBySession = permissionsBySession;
          if (msgsChanged) {
            for (const sid of evictedMsgIDs) {
              delete draft.messagesBySession[sid];
            }
            for (const [sid, msgs] of changedMsgEntries) {
              draft.messagesBySession[sid] = msgs;
            }
          }
        });
        lastProjectsSig = projectsSig;
        lastSessionsSig = sessionsSig;
        lastActiveSig = activeSig;
        lastPermsSig = permsSig;
        for (const [sid, msgs] of changedMsgEntries) {
          lastMsgSigs.set(sid, messageListSignature(msgs));
        }
      }
    } catch (err) {
      reportError?.("runSync", err);
    } finally {
      syncing = false;
      if (pendingResync && !disposed) {
        pendingResync = false;
        scheduleSync();
      }
    }
  }

  function scheduleSync() {
    if (disposed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      void runSync();
    }, DEBOUNCE_MS);
  }

  const unlisten = ctx.data.listen(({ details }) => {
    const type = details.type;
    if (type.startsWith("session.message.part.")) {
      return;
    }
    if (
      type.startsWith("session.") ||
      type.startsWith("permission.") ||
      type.startsWith("form.") ||
      type === "project.updated"
    ) {
      scheduleSync();
    }
  });

  const heartbeatInterval = setInterval(() => {
    void publishPresence();
  }, HEARTBEAT_MS);

  const pollInterval = setInterval(() => {
    const route = ctx.ui.router.current();
    const onOffice = route.type === "plugin" && route.name === "office";
    const hasActive = Object.keys(snapshot.activeIDs).length > 0;
    if (!onOffice && !hasActive && Date.now() - lastSyncAt < IDLE_POLL_MS) {
      return;
    }
    void runSync();
  }, POLL_MS);

  // Initial presence + sync
  void publishPresence().then(() => runSync());

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    controllers.delete(ctx);
    clearInterval(heartbeatInterval);
    clearInterval(pollInterval);
    if (debounceTimer) clearTimeout(debounceTimer);
    unlisten();
    void updatePresence((draft) => {
      delete draft.instances[instanceID];
    }).catch(() => {});
  };

  controllers.set(ctx, {
    snapshot,
    trigger: () => {
      void publishPresence();
      void runSync();
    },
    fetchContext: async (sessionID: string) => {
      const local = ctx.data.session.message.list(sessionID);
      if (local.length > 0) return local;
      try {
        const msgs = await ctx.client.session.context({ sessionID });
        if (Array.isArray(msgs) && !disposed) {
          const sig = messageListSignature(msgs);
          if (lastMsgSigs.get(sessionID) !== sig) {
            updateSnapshot((draft) => {
              draft.messagesBySession[sessionID] = msgs;
            });
            lastMsgSigs.set(sessionID, sig);
          }
          return msgs;
        }
      } catch (err) {
        reportError?.("fetchContext", err);
      }
      return snapshot.messagesBySession[sessionID] ?? [];
    },
    dispose,
  });

  return dispose;
}
