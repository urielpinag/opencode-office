import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMessageInfo } from "@opencode/client";
import {
  evictStaleMessageEntries,
  extractActiveSessionIDs,
  fetchSessionContext,
  getOfficeSyncSnapshot,
  startOfficeSync,
  triggerOfficeSync,
} from "../src/office-sync.js";
import type { PluginContext } from "../src/types.js";

function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 35));
}

test("extractActiveSessionIDs parses both plain records and data envelopes", () => {
  assert.deepEqual(extractActiveSessionIDs(null), {});
  assert.deepEqual(extractActiveSessionIDs("invalid"), {});
  assert.deepEqual(extractActiveSessionIDs({ s1: {}, s2: {} }), {
    s1: true,
    s2: true,
  });
  assert.deepEqual(extractActiveSessionIDs({ data: { s3: { status: "running" } } }), {
    s3: true,
  });
});

test("evictStaleMessageEntries removes unreferenced sessions and enforces maxEntries", () => {
  const messagesBySession: Record<string, SessionMessageInfo[]> = {
    keep1: [],
    keep2: [],
    keep3: [],
    stale1: [],
  };
  const sigs = new Map<string, string>([
    ["keep1", "0"],
    ["keep2", "0"],
    ["keep3", "0"],
    ["stale1", "0"],
  ]);

  const evicted = evictStaleMessageEntries(
    messagesBySession,
    sigs,
    new Set(["keep1", "keep2", "keep3"]),
    2
  );

  assert.ok(evicted.includes("stale1"));
  assert.equal(Object.keys(messagesBySession).length, 2);
  assert.equal(sigs.has("stale1"), false);
});

test("startOfficeSync populates snapshot, skips duplicate writes, ignores part chunks, and handles errors", async () => {
  let snapshotUpdates = 0;
  let sessionListCalls = 0;
  let listenHandler: ((event: { details: { type: string } }) => void) | undefined;

  const storeMap = new Map<string, Record<string, unknown>>();
  const errors: string[] = [];

  const project = {
    id: "proj-1",
    name: "demo-repo",
    canonical: "/tmp/demo-repo",
    time: { created: 1, updated: 100, active: 100 },
  };
  const session = {
    id: "sess-1",
    projectID: "proj-1",
    title: "Main task",
    time: { created: 1, updated: 100 },
  };

  let shouldFailContext = false;

  const mockCtx = {
    location: { directory: "/tmp/demo-repo" },
    storage: {
      store<T extends object>(key: string, opts: { initial: T }) {
        if (!storeMap.has(key)) storeMap.set(key, structuredClone(opts.initial) as Record<string, unknown>);
        const state = storeMap.get(key) as T;
        return [
          state,
          async (mutate: (draft: T) => void) => {
            mutate(state);
          },
        ] as const;
      },
      memory<T extends object>(key: string, opts: { initial: T }) {
        if (!storeMap.has(key)) storeMap.set(key, structuredClone(opts.initial) as Record<string, unknown>);
        const state = storeMap.get(key) as T;
        return [
          state,
          (mutate: (draft: T) => void) => {
            snapshotUpdates++;
            mutate(state);
          },
        ] as const;
      },
    },
    data: {
      listen(handler: (event: { details: { type: string } }) => void) {
        listenHandler = handler;
        return () => {};
      },
      project: { list: () => [project] },
      session: {
        list: () => [session],
        get: () => undefined,
        message: { list: () => [] },
      },
      location: { default: () => ({ directory: "/tmp/demo-repo" }) },
    },
    ui: {
      router: { current: () => ({ type: "plugin", id: "office", name: "office" }) },
      tabs: { list: () => [{ sessionID: "sess-1" }] },
    },
    client: {
      project: { list: async () => [project] },
      session: {
        active: async () => ({ "sess-1": true }),
        get: async () => session,
        list: async () => {
          sessionListCalls++;
          return { data: [session] };
        },
        context: async () => {
          if (shouldFailContext) throw new Error("network down");
          return [{ id: "m1", type: "user", text: "hello" }];
        },
      },
      permission: { request: { list: async () => ({ data: [] }) } },
    },
  } as unknown as PluginContext;

  const stop = startOfficeSync(mockCtx, {
    onSyncError: (stage) => errors.push(stage),
  });

  await flushAsync();
  const snap = getOfficeSyncSnapshot(mockCtx);
  assert.equal(snap.projects.length, 1);
  assert.equal(snap.activeIDs["sess-1"], true);
  assert.equal(snap.sessions["sess-1"]?.title, "Main task");
  assert.equal(snapshotUpdates, 1);
  const callsAfterFirst = sessionListCalls;

  // Identical second sync must NOT trigger updateSnapshot
  triggerOfficeSync(mockCtx);
  await flushAsync();
  assert.equal(snapshotUpdates, 1);
  assert.ok(sessionListCalls > callsAfterFirst);

  // High-frequency message.part.* events must be ignored
  const callsBeforePart = sessionListCalls;
  listenHandler?.({ details: { type: "session.message.part.updated" } });
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(sessionListCalls, callsBeforePart);

  // fetchSessionContext catches errors cleanly via onSyncError and returns cached messages
  shouldFailContext = true;
  const fallback = await fetchSessionContext(mockCtx, "sess-1");
  assert.equal(fallback.length, 1);
  assert.deepEqual(errors, ["fetchContext"]);

  stop();
});
