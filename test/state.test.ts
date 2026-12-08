import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentInfo,
  PermissionRequest,
  Project,
  SessionInfo,
  SessionMessageInfo,
} from "@opencode/client";
import {
  activityLabel,
  buildOfficeBuildings,
  classifyToolActivity,
  deterministicColor,
  resolveBuildingName,
  statusBadge,
} from "../src/state.js";

function makeSession(
  overrides: Partial<SessionInfo> & { id: string; projectID?: string; dir?: string }
): SessionInfo {
  return {
    id: overrides.id,
    parentID: overrides.parentID,
    projectID: (overrides.projectID ?? "proj_1") as SessionInfo["projectID"],
    agent: overrides.agent,
    cost: overrides.cost ?? 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
    time: overrides.time ?? { created: 1000, updated: 2000 },
    title: overrides.title,
    location: {
      directory: overrides.dir ?? "/Users/ur/Repositorios/opencode-office",
    } as SessionInfo["location"],
  };
}

test("statusBadge maps permissions, running, and idle to [+], [*], and [·]", () => {
  assert.equal(
    statusBadge({ permissions: [{} as never], formsCount: 0, status: "running" }),
    "[+]"
  );
  assert.equal(
    statusBadge({ permissions: [], formsCount: 1, status: "idle" }),
    "[+]"
  );
  assert.equal(
    statusBadge({ permissions: [], formsCount: 0, status: "running" }),
    "[*]"
  );
  assert.equal(
    statusBadge({ permissions: [], formsCount: 0, status: "idle" }),
    "[·]"
  );
});

test("classifyToolActivity and activityLabel map tools to English office labels", () => {
  assert.equal(classifyToolActivity("read"), "reading");
  assert.equal(classifyToolActivity("edit"), "editing");
  assert.equal(classifyToolActivity("write"), "editing");
  assert.equal(classifyToolActivity("bash"), "running");
  assert.equal(classifyToolActivity("grep"), "searching");
  assert.equal(classifyToolActivity("unknown_tool"), "thinking");

  assert.equal(activityLabel("waiting_permission"), "PERMISSION!");
  assert.equal(activityLabel("waiting_form"), "QUESTION");
  assert.equal(activityLabel("editing"), "editing");
  assert.equal(activityLabel("idle"), "idle");
});

test("deterministicColor and resolveBuildingName produce stable values", () => {
  assert.equal(deterministicColor("orchestrator"), deterministicColor("orchestrator"));
  assert.match(deterministicColor("analyst"), /^#[0-9a-f]{6}$/i);

  assert.equal(
    resolveBuildingName(
      { id: "p1", canonical: "/Users/ur/Repositorios/project-a", name: "Project Alpha" } as Project,
      undefined
    ),
    "Project Alpha"
  );
  assert.equal(
    resolveBuildingName(undefined, "/Users/ur/Repositorios/project-epackenvios/"),
    "project-epackenvios"
  );
});

test("buildOfficeBuildings maintains fixed agent roster and groups repeated subagent invocations", () => {
  const root = makeSession({
    id: "sess_root",
    projectID: "proj_a",
    dir: "/Users/ur/Repositorios/repo-alpha",
    title: "Refactor auth",
    agent: "orchestrator",
    time: { created: 1000, updated: 5000 },
    cost: 0.12,
  });
  const sub1 = makeSession({
    id: "sess_sub_1",
    parentID: "sess_root",
    projectID: "proj_a",
    dir: "/Users/ur/Repositorios/repo-alpha",
    title: "Analyst run 1",
    agent: "analyst",
    time: { created: 1100, updated: 5100 },
  });
  const sub2 = makeSession({
    id: "sess_sub_2",
    parentID: "sess_root",
    projectID: "proj_a",
    dir: "/Users/ur/Repositorios/repo-alpha",
    title: "Analyst run 2",
    agent: "analyst",
    time: { created: 1200, updated: 5200 },
  });

  const configuredAgents: AgentInfo[] = [
    {
      id: "orchestrator" as AgentInfo["id"],
      name: "orchestrator",
      mode: "primary",
      hidden: false,
      color: "#8b5cf6",
      permissions: [],
      request: {} as AgentInfo["request"],
    },
    {
      id: "analyst" as AgentInfo["id"],
      name: "analyst",
      mode: "subagent",
      hidden: false,
      color: "#38bdf8",
      permissions: [],
      request: {} as AgentInfo["request"],
    },
    {
      id: "scout" as AgentInfo["id"],
      name: "scout",
      mode: "subagent",
      hidden: false,
      color: "#22d3ee",
      permissions: [],
      request: {} as AgentInfo["request"],
    },
  ];

  const perm: PermissionRequest = {
    id: "perm_1" as PermissionRequest["id"],
    sessionID: "sess_sub_2" as PermissionRequest["sessionID"],
    action: "bash",
    resources: ["npm test"],
  };

  const messagesBySession: Record<string, SessionMessageInfo[]> = {
    sess_sub_2: [
      {
        id: "msg_1" as SessionMessageInfo["id"],
        type: "assistant",
        agent: "analyst" as AgentInfo["id"],
        model: { providerID: "p", modelID: "m" } as never,
        time: { created: 1000 },
        content: [
          {
            type: "tool",
            id: "tool_1",
            name: "bash",
            state: { status: "running" } as never,
            time: { created: 1000 },
          },
        ],
      },
    ],
  };

  const buildings = buildOfficeBuildings({
    sessions: [root, sub1, sub2],
    projects: [],
    configuredAgents,
    getRootID: (id) => (id.startsWith("sess_sub") ? "sess_root" : id),
    getFamilyIDs: () => ["sess_root", "sess_sub_1", "sess_sub_2"],
    getStatus: (id) => (id === "sess_sub_2" ? "running" : "idle"),
    getMessages: (id) => messagesBySession[id] ?? [],
    getPermissions: (id) => (id === "sess_sub_2" ? [perm] : []),
    getForms: () => [],
    getCost: () => 0.12,
  });

  assert.equal(buildings.length, 1);
  const floor = buildings[0].floors[0];
  // Fixed roster has all 3 visible configured agents (including unused scout)
  assert.equal(floor.agents.length, 3);
  assert.equal(floor.agents[0].name, "orchestrator");
  assert.equal(floor.agents[0].invocations.length, 1);

  const analyst = floor.agents.find((a) => a.name === "analyst")!;
  assert.equal(analyst.invocations.length, 2);
  assert.equal(analyst.activity, "waiting_permission");
  assert.equal(analyst.hasRun, true);

  const scout = floor.agents.find((a) => a.name === "scout")!;
  assert.equal(scout.invocations.length, 0);
  assert.equal(scout.hasRun, false);
  assert.equal(scout.activity, "idle");

  // hiddenAgents filters out unused agents matching id or name
  const filteredBuildings = buildOfficeBuildings({
    sessions: [root, sub1, sub2],
    projects: [],
    configuredAgents,
    hiddenAgents: ["scout"],
    getRootID: (id) => (id.startsWith("sess_sub") ? "sess_root" : id),
    getFamilyIDs: () => ["sess_root", "sess_sub_1", "sess_sub_2"],
    getStatus: (id) => (id === "sess_sub_2" ? "running" : "idle"),
    getMessages: (id) => messagesBySession[id] ?? [],
    getPermissions: (id) => (id === "sess_sub_2" ? [perm] : []),
    getForms: () => [],
    getCost: () => 0.12,
  });
  assert.equal(
    filteredBuildings[0].floors[0].agents.some((a) => a.name === "scout"),
    false
  );
});
