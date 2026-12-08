import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const assetsDir = path.join(rootDir, "assets");

const WIDTH = 320;
const HEIGHT = 176;

function findAtelierCommand() {
  if (process.env.ATELIER_BIN) {
    return { bin: process.env.ATELIER_BIN, prefixArgs: [] };
  }
  try {
    execFileSync("atelier", ["--version"], { stdio: "ignore" });
    return { bin: "atelier", prefixArgs: [] };
  } catch {
    return { bin: "nix", prefixArgs: ["develop", "-c", "atelier"] };
  }
}

const atelierCmd = findAtelierCommand();

function callAtelier(homeDir, tool, payload) {
  const stdout = execFileSync(
    atelierCmd.bin,
    [...atelierCmd.prefixArgs, "call", "--home", homeDir, tool, JSON.stringify(payload)],
    { cwd: rootDir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
  );
  return JSON.parse(stdout);
}

function applyOps(homeDir, docId, ops) {
  for (let i = 0; i < ops.length; i += 200) {
    const chunk = ops.slice(i, i + 200);
    callAtelier(homeDir, "doc_apply", {
      doc_id: docId,
      ops: chunk,
    });
  }
}

function isoFloorDiamondOps(cx, topY, rx, ry, theme) {
  const ops = [];
  const gridN = 8;

  // Back-left wall
  const wallH = 34;
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "polygon",
      layer: 0,
      frame: 0,
      fill: true,
      color: theme.wallLeft,
      points: [
        [cx - rx, topY + ry],
        [cx, topY],
        [cx, topY - wallH],
        [cx - rx, topY + ry - wallH],
      ],
    },
  });

  // Back-right wall
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "polygon",
      layer: 0,
      frame: 0,
      fill: true,
      color: theme.wallRight,
      points: [
        [cx, topY],
        [cx + rx, topY + ry],
        [cx + rx, topY + ry - wallH],
        [cx, topY - wallH],
      ],
    },
  });

  // Wall top cap + trim
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx - rx,
      y0: topY + ry - wallH,
      x1: cx,
      y1: topY - wallH,
      color: "#111827",
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx,
      y0: topY - wallH,
      x1: cx + rx,
      y1: topY + ry - wallH,
      color: "#111827",
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx,
      y0: topY - wallH,
      x1: cx,
      y1: topY,
      color: theme.wallTrim,
    },
  });

  // Baseboard trim
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx - rx,
      y0: topY + ry - 2,
      x1: cx,
      y1: topY - 2,
      color: theme.wallTrim,
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx,
      y0: topY - 2,
      x1: cx + rx,
      y1: topY + ry - 2,
      color: theme.wallTrim,
    },
  });

  // 8x8 isometric floor diamond tiles
  for (let gx = 0; gx < gridN; gx++) {
    for (let gy = 0; gy < gridN; gy++) {
      const u0 = gx / gridN;
      const u1 = (gx + 1) / gridN;
      const v0 = gy / gridN;
      const v1 = (gy + 1) / gridN;
      const pt = (u, v) => [
        Math.round(cx + (u - v) * rx),
        Math.round(topY + (u + v) * ry),
      ];
      const color = (gx + gy) % 2 === 0 ? theme.floorA : theme.floorB;
      ops.push({
        name: "doc_draw",
        arguments: {
          op: "polygon",
          layer: 0,
          frame: 0,
          fill: true,
          color,
          points: [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)],
        },
      });
    }
  }

  // Cutaway exterior facade under front edges
  const baseH = 10;
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "polygon",
      layer: 0,
      frame: 0,
      fill: true,
      color: theme.extLeft,
      points: [
        [cx - rx, topY + ry],
        [cx, topY + 2 * ry],
        [cx, topY + 2 * ry + baseH],
        [cx - rx, topY + ry + baseH],
      ],
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "polygon",
      layer: 0,
      frame: 0,
      fill: true,
      color: theme.extRight,
      points: [
        [cx, topY + 2 * ry],
        [cx + rx, topY + ry],
        [cx + rx, topY + ry + baseH],
        [cx, topY + 2 * ry + baseH],
      ],
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx - rx,
      y0: topY + ry,
      x1: cx,
      y1: topY + 2 * ry,
      color: "#111827",
    },
  });
  ops.push({
    name: "doc_draw",
    arguments: {
      op: "line",
      layer: 0,
      frame: 0,
      x0: cx,
      y0: topY + 2 * ry,
      x1: cx + rx,
      y1: topY + ry,
      color: "#111827",
    },
  });

  // Angled windows on both back walls
  for (const side of [-1, 1]) {
    for (let w = 0; w < 2; w++) {
      const t0 = 0.22 + w * 0.34;
      const t1 = t0 + 0.22;
      const x0 = Math.round(cx + side * t0 * rx);
      const x1 = Math.round(cx + side * t1 * rx);
      const y0 = Math.round(topY + t0 * ry);
      const y1 = Math.round(topY + t1 * ry);

      ops.push({
        name: "doc_draw",
        arguments: {
          op: "polygon",
          layer: 0,
          frame: 0,
          fill: true,
          color: theme.windowSky,
          points: [
            [x0, y0 - 30],
            [x1, y1 - 30],
            [x1, y1 - 12],
            [x0, y0 - 12],
          ],
        },
      });
      ops.push({
        name: "doc_draw",
        arguments: {
          op: "polygon",
          layer: 0,
          frame: 0,
          fill: false,
          color: "#334155",
          points: [
            [x0, y0 - 30],
            [x1, y1 - 30],
            [x1, y1 - 12],
            [x0, y0 - 12],
          ],
        },
      });
      // Window reflection highlight
      const mx = Math.round((x0 + x1) / 2);
      const my = Math.round((y0 + y1) / 2) - 21;
      ops.push({
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: mx - 3,
          y0: my - 4,
          x1: mx + 3,
          y1: my + 4,
          color: theme.windowHighlight,
        },
      });
    }
  }

  return ops;
}

function isoBoxOps(cx, cy, rx, ry, h, top, left, right, outline = "#111827") {
  const ops = [
    {
      name: "doc_draw",
      arguments: {
        op: "polygon",
        layer: 0,
        frame: 0,
        fill: true,
        color: top,
        points: [
          [cx, cy - ry],
          [cx + rx, cy],
          [cx, cy + ry],
          [cx - rx, cy],
        ],
      },
    },
    {
      name: "doc_draw",
      arguments: {
        op: "polygon",
        layer: 0,
        frame: 0,
        fill: true,
        color: left,
        points: [
          [cx - rx, cy],
          [cx, cy + ry],
          [cx, cy + ry + h],
          [cx - rx, cy + h],
        ],
      },
    },
    {
      name: "doc_draw",
      arguments: {
        op: "polygon",
        layer: 0,
        frame: 0,
        fill: true,
        color: right,
        points: [
          [cx, cy + ry],
          [cx + rx, cy],
          [cx + rx, cy + h],
          [cx, cy + ry + h],
        ],
      },
    },
  ];

  if (outline) {
    ops.push(
      {
        name: "doc_draw",
        arguments: {
          op: "polygon",
          layer: 0,
          frame: 0,
          fill: false,
          color: outline,
          points: [
            [cx, cy - ry],
            [cx + rx, cy],
            [cx, cy + ry],
            [cx - rx, cy],
          ],
        },
      },
      {
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: cx - rx,
          y0: cy,
          x1: cx - rx,
          y1: cy + h,
          color: outline,
        },
      },
      {
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: cx,
          y0: cy + ry,
          x1: cx,
          y1: cy + ry + h,
          color: outline,
        },
      },
      {
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: cx + rx,
          y0: cy,
          x1: cx + rx,
          y1: cy + h,
          color: outline,
        },
      },
      {
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: cx - rx,
          y0: cy + h,
          x1: cx,
          y1: cy + ry + h,
          color: outline,
        },
      },
      {
        name: "doc_draw",
        arguments: {
          op: "line",
          layer: 0,
          frame: 0,
          x0: cx,
          y0: cy + ry + h,
          x1: cx + rx,
          y1: cy + h,
          color: outline,
        },
      }
    );
  }
  return ops;
}

const DESK_ANCHORS = [
  { x: 86, y: 76 },
  { x: 116, y: 91 },
  { x: 146, y: 106 },
  { x: 176, y: 121 },
  { x: 60, y: 94 },
  { x: 90, y: 109 },
  { x: 120, y: 124 },
  { x: 150, y: 139 },
];

const VENDING_GRID = [
  "..OOOOOOOOOOOO..",
  ".ORRRRRRRRRRRRO.",
  ".ORGGGGGGGGGGRO.",
  ".ORGYYYYGGGGGRO.",
  ".ORGGGGGGGGGGRO.",
  ".ORBBBBBBBBBBRO.",
  ".ORRRRRRRRRRRRO.",
  ".ORROOOOOOOORRO.",
  ".ORRODDDDDDORRO.",
  ".ORROOOOOOOORRO.",
  ".ORRRRRRRRRRRRO.",
  "..OOOOOOOOOOOO..",
];

const WHITEBOARD_GRID = [
  "OOOOOOOOOOOOOOOOOO",
  "OWWWWWWWWWWWWWWWWO",
  "OWWRRWWBBBBWWWWWWWO",
  "OWWWWWWWWWGGWWWWWO",
  "OWWWYYWWWWWWWWWWWO",
  "OOOOOOOOOOOOOOOOOO",
  "...O..........O...",
  "...O..........O...",
];

const AQUARIUM_GRID = [
  "..OOOOOOOOOOOO..",
  ".OKKKKKKKKKKKKO.",
  ".OKCCCCCCCCCCKO.",
  ".OKCCBBCCCCCCKO.",
  ".OKCCCCCCGGCCKO.",
  ".OKGGGGGGGGGGKO.",
  ".OKKKKKKKKKKKKO.",
  "..OOOOOOOOOOOO..",
];

const PLANT_GRID = [
  "...OOOOOO...",
  "..OLLLLLLO..",
  ".OLLDDDDLLO.",
  ".OLDDDDDDLO.",
  "..OODDDDOO..",
  "...OPPPPO...",
  "...OPPPPO...",
  "....OOOO....",
];

function buildFloor(homeDir, theme, outPath) {
  const doc = callAtelier(homeDir, "doc_new", {
    name: theme.id,
    width: WIDTH,
    height: HEIGHT,
  });
  const docId = doc.doc_id;

  const ops = [
    {
      name: "doc_draw",
      arguments: { op: "fill_cel", layer: 0, frame: 0, color: theme.bg },
    },
    ...isoFloorDiamondOps(160, 34, 134, 67, theme),
  ];

  // Whiteboard at back center
  ops.push({
    name: "doc_paint_grid",
    arguments: {
      layer: 0,
      frame: 0,
      x: 150,
      y: 10,
      rows: WHITEBOARD_GRID,
      legend: {
        O: "#334155",
        W: "#f8fafc",
        R: "#ef4444",
        B: "#3b82f6",
        G: "#22c55e",
        Y: "#eab308",
      },
    },
  });

  // Left corner feature prop
  if (theme.prop === "vending") {
    ops.push({
      name: "doc_paint_grid",
      arguments: {
        layer: 0,
        frame: 0,
        x: 24,
        y: 62,
        rows: VENDING_GRID,
        legend: {
          O: "#111827",
          R: "#dc2626",
          G: "#4ade80",
          Y: "#facc15",
          B: "#38bdf8",
          D: "#1e293b",
        },
      },
    });
  } else if (theme.prop === "server") {
    ops.push(...isoBoxOps(32, 66, 9, 5, 20, "#334155", "#1e293b", "#0f172a"));
    ops.push({
      name: "doc_draw",
      arguments: { op: "rect", layer: 0, frame: 0, x0: 26, y0: 71, x1: 30, y1: 73, color: "#22c55e" },
    });
    ops.push({
      name: "doc_draw",
      arguments: { op: "rect", layer: 0, frame: 0, x0: 26, y0: 77, x1: 30, y1: 79, color: "#38bdf8" },
    });
  } else {
    ops.push(...isoBoxOps(32, 66, 10, 5, 18, "#92400e", "#78350f", "#451a03"));
    ops.push({
      name: "doc_draw",
      arguments: { op: "rect", layer: 0, frame: 0, x0: 26, y0: 71, x1: 29, y1: 74, color: "#ef4444" },
    });
    ops.push({
      name: "doc_draw",
      arguments: { op: "rect", layer: 0, frame: 0, x0: 30, y0: 72, x1: 33, y1: 75, color: "#3b82f6" },
    });
  }

  // Plants
  const plantLegend = {
    O: "#111827",
    L: "#22c55e",
    D: "#15803d",
    P: "#b45309",
  };
  ops.push({
    name: "doc_paint_grid",
    arguments: { layer: 0, frame: 0, x: 42, y: 54, rows: PLANT_GRID, legend: plantLegend },
  });
  ops.push({
    name: "doc_paint_grid",
    arguments: { layer: 0, frame: 0, x: 264, y: 60, rows: PLANT_GRID, legend: plantLegend },
  });

  // Aquarium at bottom right
  ops.push({
    name: "doc_paint_grid",
    arguments: {
      layer: 0,
      frame: 0,
      x: 194,
      y: 138,
      rows: AQUARIUM_GRID,
      legend: {
        O: "#111827",
        K: "#334155",
        C: "#38bdf8",
        B: "#f97316",
        G: "#4ade80",
      },
    },
  });

  // Lounge benches + glass coffee table on right side
  ops.push(...isoBoxOps(240, 82, 16, 8, 5, theme.loungeWood, theme.loungeSide, "#1e1b18"));
  ops.push(...isoBoxOps(254, 94, 14, 7, 5, "#bae6fd", "#7dd3fc", "#38bdf8"));
  ops.push(...isoBoxOps(268, 106, 16, 8, 5, theme.loungeWood, theme.loungeSide, "#1e1b18"));

  // 8 Isometric desks with chairs, mats & monitors
  for (const d of DESK_ANCHORS) {
    // Chair behind desk
    ops.push(...isoBoxOps(d.x - 4, d.y - 4, 6, 3, 5, "#475569", "#334155", "#1e293b"));
    // Desk
    ops.push(...isoBoxOps(d.x, d.y, 14, 7, 8, theme.deskTop, theme.deskLeft, theme.deskRight));
    // Green/cyan desk mat
    ops.push({
      name: "doc_draw",
      arguments: {
        op: "polygon",
        layer: 0,
        frame: 0,
        fill: true,
        color: theme.deskMat,
        points: [
          [d.x - 1, d.y - 1],
          [d.x + 5, d.y + 1],
          [d.x - 1, d.y + 3],
          [d.x - 7, d.y + 1],
        ],
      },
    });
    // Monitor
    ops.push(...isoBoxOps(d.x + 3, d.y - 6, 5, 2, 6, "#334155", "#1e293b", "#0f172a"));
    ops.push({
      name: "doc_draw",
      arguments: {
        op: "rect",
        layer: 0,
        frame: 0,
        x0: d.x - 1,
        y0: d.y - 5,
        x1: d.x + 3,
        y1: d.y - 1,
        color: theme.monitorScreen,
      },
    });
  }

  applyOps(homeDir, docId, ops);
  callAtelier(homeDir, "doc_export", {
    doc_id: docId,
    op: "sheet",
    out_path: outPath,
    scale: 1,
    color_mode: "rgba",
  });
}

const CHARACTER_BASE = [
  "......OOOOOOOO......",
  ".....OHhhhhhhHO.....",
  "....OHHHHHHHHHHO....",
  "....OHSSSSSSSSHO....",
  "....OHSEESSSEESHO...",
  "....OHSSSSSSSSHO....",
  ".....OSSSSSSSSO.....",
  "......OOKKKKOO......",
  "....OOCCCCCCCCOO....",
  "...OOCCCCCCCCCCOO...",
  "...OCOCCCCCOCOCCO...",
  "...OCOCCCCCOCOCCO...",
  "...O..OCCCCCCOO.O...",
  "......OPPPPPPO......",
  "......OPP..PPO......",
  "......OBB..BBO......",
];

const AGENT_SPECS = [
  { id: "orchestrator", color: "#8b5cf6", hair: "#1e1b4b", skin: "#f3c6a5", accessory: "headset" },
  { id: "analyst", color: "#38bdf8", hair: "#3f2314", skin: "#e8b48e", accessory: "glasses-cyan" },
  { id: "scout", color: "#22d3ee", hair: "#713f12", skin: "#f3c6a5", accessory: "cap" },
  { id: "implementer", color: "#34d399", hair: "#0f172a", skin: "#d49a6a", accessory: "headphones" },
  { id: "tester", color: "#f472b6", hair: "#581c87", skin: "#f7d5ba", accessory: "goggles" },
  { id: "reviewer", color: "#fbbf24", hair: "#1e1b4b", skin: "#e8b48e", accessory: "glasses-amber" },
  { id: "documenter", color: "#a78bfa", hair: "#9a3412", skin: "#f3c6a5", accessory: "beret" },
  { id: "default", color: "#64748b", hair: "#334155", skin: "#f3c6a5", accessory: "none" },
];

function buildSprite(homeDir, spec, outPath) {
  const rows = CHARACTER_BASE.slice();
  let accColor = "#94a3b8";

  if (spec.accessory === "headset") {
    rows[4] = "...OAASEESSSEESO....";
    accColor = "#cbd5e1";
  } else if (spec.accessory === "glasses-cyan") {
    rows[4] = "...OOAASEESSAAEOO...";
    accColor = "#38bdf8";
  } else if (spec.accessory === "glasses-amber") {
    rows[4] = "...OOAASEESSAAEOO...";
    accColor = "#fbbf24";
  } else if (spec.accessory === "cap") {
    rows[1] = "....OOOOOOOOOOOO....";
    rows[2] = "...OAAAAAAAAAAAAO...";
    accColor = "#f59e0b";
  } else if (spec.accessory === "headphones") {
    rows[2] = "...OAAHHHHHHAAO.....";
    rows[3] = "...OAHSSSSSSHAO.....";
    accColor = "#e2e8f0";
  } else if (spec.accessory === "goggles") {
    rows[3] = "....OAAAAAAAAO......";
    accColor = "#67e8f9";
  } else if (spec.accessory === "beret") {
    rows[0] = "....OOOOOOOOOO......";
    rows[1] = "...OAAAAAAAAAAO.....";
    accColor = "#f43f5e";
  }

  const doc = callAtelier(homeDir, "doc_new", {
    name: `sprite-${spec.id}`,
    width: 20,
    height: 24,
  });

  applyOps(homeDir, doc.doc_id, [
    {
      name: "doc_paint_grid",
      arguments: {
        layer: 0,
        frame: 0,
        x: 0,
        y: 4,
        rows,
        legend: {
          O: "#111827",
          H: spec.hair,
          h: "#f8fafc",
          S: spec.skin,
          E: "#0f172a",
          A: accColor,
          C: spec.color,
          K: "#f8fafc",
          P: "#1e293b",
          B: "#0f172a",
        },
      },
    },
  ]);

  callAtelier(homeDir, "doc_export", {
    doc_id: doc.doc_id,
    op: "sheet",
    out_path: outPath,
    scale: 1,
    color_mode: "rgba",
  });
}

function buildUiBubble(homeDir, name, width, height, rows, legend, outPath) {
  const doc = callAtelier(homeDir, "doc_new", { name, width, height });
  applyOps(homeDir, doc.doc_id, [
    {
      name: "doc_paint_grid",
      arguments: { layer: 0, frame: 0, x: 0, y: 0, rows, legend },
    },
  ]);
  callAtelier(homeDir, "doc_export", {
    doc_id: doc.doc_id,
    op: "sheet",
    out_path: outPath,
    scale: 1,
    color_mode: "rgba",
  });
}

function main() {
  fs.mkdirSync(path.join(assetsDir, "floors"), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, "sprites"), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, "ui"), { recursive: true });

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "atelier-home-"));
  try {
    const floorThemes = [
      {
        id: "startup-loft",
        bg: "#1e293b",
        wallLeft: "#cbd5e1",
        wallRight: "#e2e8f0",
        wallTrim: "#94a3b8",
        extLeft: "#7c2d12",
        extRight: "#451a03",
        floorA: "#854d27",
        floorB: "#78421f",
        windowSky: "#38bdf8",
        windowHighlight: "#e0f2fe",
        deskTop: "#d6b892",
        deskLeft: "#9a7b56",
        deskRight: "#7d603f",
        deskMat: "#16a34a",
        monitorScreen: "#38bdf8",
        loungeWood: "#78350f",
        loungeSide: "#451a03",
        prop: "vending",
      },
      {
        id: "cyber-ops",
        bg: "#090d16",
        wallLeft: "#1e293b",
        wallRight: "#273549",
        wallTrim: "#0284c7",
        extLeft: "#1e293b",
        extRight: "#0f172a",
        floorA: "#162032",
        floorB: "#1e293b",
        windowSky: "#020617",
        windowHighlight: "#fef08a",
        deskTop: "#475569",
        deskLeft: "#334155",
        deskRight: "#1e293b",
        deskMat: "#06b6d4",
        monitorScreen: "#22c55e",
        loungeWood: "#334155",
        loungeSide: "#1e293b",
        prop: "server",
      },
      {
        id: "executive-suite",
        bg: "#171412",
        wallLeft: "#44403c",
        wallRight: "#57534e",
        wallTrim: "#d97706",
        extLeft: "#57534e",
        extRight: "#292524",
        floorA: "#5c3a21",
        floorB: "#4e301a",
        windowSky: "#0f172a",
        windowHighlight: "#fde047",
        deskTop: "#b45309",
        deskLeft: "#78350f",
        deskRight: "#451a03",
        deskMat: "#15803d",
        monitorScreen: "#60a5fa",
        loungeWood: "#713f12",
        loungeSide: "#422006",
        prop: "bookshelf",
      },
    ];

    for (const theme of floorThemes) {
      const outPath = path.join(assetsDir, "floors", `${theme.id}.png`);
      buildFloor(tmpHome, theme, outPath);
      console.log(`Exported ${outPath}`);
    }

    for (const spec of AGENT_SPECS) {
      const outPath = path.join(assetsDir, "sprites", `${spec.id}.png`);
      buildSprite(tmpHome, spec, outPath);
      console.log(`Exported ${outPath}`);
    }

    buildUiBubble(
      tmpHome,
      "bubble-permission",
      16,
      10,
      [
        "..OOOOOOOOOOOO..",
        ".OWWWWWWWWWWWWO.",
        "OWWWWW.RR.WWWWWO",
        "OWWWWW.RR.WWWWWO",
        "OWWWWW....WWWWWO",
        "OWWWWW.RR.WWWWWO",
        ".OWWWWWWWWWWWWO.",
        "..OOOOOWWOOOOO..",
        "......OOWO......",
        ".......OO.......",
      ],
      { O: "#111827", W: "#fef2f2", R: "#dc2626" },
      path.join(assetsDir, "ui", "bubble-permission.png")
    );

    buildUiBubble(
      tmpHome,
      "bubble-question",
      16,
      10,
      [
        "..OOOOOOOOOOOO..",
        ".OWWWWWWWWWWWWO.",
        "OWWWWWAAAAWWWWWO",
        "OWWWWW...AWWWWWO",
        "OWWWWW..AAWWWWWO",
        "OWWWWW..A.WWWWWO",
        ".OWWWWWWWWWWWWO.",
        "..OOOOOWWOOOOO..",
        "......OOWO......",
        ".......OO.......",
      ],
      { O: "#111827", W: "#fefce8", A: "#ca8a04" },
      path.join(assetsDir, "ui", "bubble-question.png")
    );

    buildUiBubble(
      tmpHome,
      "bubble-working",
      16,
      10,
      [
        "..OOOOOOOOOOOO..",
        ".OWWWWWWWWWWWWO.",
        "OWWW.AAAAAA.WWWO",
        "OWWW.AAAA.WWWWWO",
        "OWWW.AAAAAA.WWWO",
        ".OWWWWWWWWWWWWO.",
        "..OOOOOWWOOOOO..",
        "......OOWO......",
        ".......OO.......",
        "................",
      ],
      { O: "#111827", W: "#f8fafc", A: "#10b981" },
      path.join(assetsDir, "ui", "bubble-working.png")
    );

    buildUiBubble(
      tmpHome,
      "bubble-thinking",
      16,
      10,
      [
        "..OOOOOOOOOOOO..",
        ".OWWWWWWWWWWWWO.",
        "OWWW.A..A..AWWWO",
        "OWWWWWWWWWWWWWWO",
        ".OWWWWWWWWWWWWO.",
        "..OOOOOWWOOOOO..",
        "......OOWO......",
        ".......OO.......",
        "................",
        "................",
      ],
      { O: "#111827", W: "#f8fafc", A: "#64748b" },
      path.join(assetsDir, "ui", "bubble-thinking.png")
    );

    buildUiBubble(
      tmpHome,
      "select-arrow",
      10,
      6,
      [
        "OOOOOOOOOO",
        "OYYYYYYYYO",
        ".OYYYYYYO.",
        "..OYYYYO..",
        "...OYYO...",
        "....OO....",
      ],
      { O: "#111827", Y: "#facc15" },
      path.join(assetsDir, "ui", "select-arrow.png")
    );

    console.log("All Atelier assets exported.");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

main();
