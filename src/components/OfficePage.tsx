/** @jsxImportSource @opentui/solid */
import { CliRenderEvents, type BoxRenderable, type NativeImage, type ScrollBoxRenderable, type SyntaxStyle } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { ErrorBoundary, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { extractConversationBlocks, type ConversationBlock } from "../conversation.js";
import { createOfficeSyntaxStyle } from "../markdown-style.js";
import { createOfficeActions, getPromptTarget } from "../office-actions.js";
import { getOfficeSettings } from "../office-settings.js";
import {
  createOfficeBuildingsMemo,
  getOfficeName,
  getSessionMessages,
  truncate,
} from "../office-store.js";
import { fetchSessionContext, triggerOfficeSync } from "../office-sync.js";
import { IDLE_TICK_MS, OfficeAnimator } from "../pixel/animator.js";
import {
  ASSET_HEIGHT,
  ASSET_WIDTH,
  ROLE_ZONE_LABELS,
  getFloorAssetById,
  resolveRoleKey,
} from "../pixel/asset-layout.js";
import { resolveOfficeRenderMode } from "../pixel/image-protocol.js";
import {
  computeFittedGrid,
  KittyPlaceholderSession,
  type PlaceholderFrameState,
} from "../pixel/kitty-placeholder.js";
import { PngOfficeCompositor, type RgbaImage } from "../pixel/png-compositor.js";
import type { PluginContext, PluginRoute } from "../types.js";
import { OfficeCanvas } from "./OfficeCanvas.js";
import { OfficeChatPanel } from "./OfficeChatPanel.js";
import { OfficeSidebar } from "./OfficeSidebar.js";

export interface OfficePageProps {
  ctx: PluginContext;
  returnTo?: PluginRoute;
}

export function OfficePage(props: OfficePageProps) {
  const buildings = createOfficeBuildingsMemo(props.ctx);
  const floors = createMemo(() => buildings().flatMap((b) => b.floors));
  const officeName = getOfficeName(props.ctx);
  const settings = getOfficeSettings(props.ctx);
  const dims = useTerminalDimensions();

  const [selectedFloorIdx, setSelectedFloorIdx] = createSignal(0);
  const [selectedAgentIdx, setSelectedAgentIdx] = createSignal(0);
  const [selectedInvIdx, setSelectedInvIdx] = createSignal(0);
  const [clockMs, setClockMs] = createSignal(Date.now());
  const [tickIntervalMs, setTickIntervalMs] = createSignal(IDLE_TICK_MS);
  const [showChat, setShowChat] = createSignal(true);
  const [prompting, setPrompting] = createSignal(false);
  const [promptForceRoot, setPromptForceRoot] = createSignal(false);
  const [promptText, setPromptText] = createSignal("");
  const [busyAction, setBusyAction] = createSignal(false);
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [windowFocused, setWindowFocused] = createSignal(true);
  const [frameImage, setFrameImage] = createSignal<NativeImage | null>(null);
  const [modalImage, setModalImage] = createSignal<NativeImage | null>(null);
  const [placeholderFrame, setPlaceholderFrame] = createSignal<PlaceholderFrameState | null>(null);
  const [canvasBoxSize, setCanvasBoxSize] = createSignal({
    width: Math.max(20, (props.ctx.renderer.width || 100) - 34),
    height: Math.max(8, Math.floor(((props.ctx.renderer.height || 36) - 6) * 0.5) - 4),
  });

  const modalActive = createMemo(
    () =>
      dialogOpen() ||
      settings.pickerOpen() ||
      props.ctx.keymap.mode.current() !== "base"
  );

  const renderMode = resolveOfficeRenderMode(props.ctx);
  const kittySession =
    renderMode.kind === "kitty-tmux-placeholder"
      ? new KittyPlaceholderSession()
      : undefined;
  const animator = new OfficeAnimator();

  let chatScrollRef: ScrollBoxRenderable | undefined;
  let sidebarScrollRef: ScrollBoxRenderable | undefined;
  let canvasBoxEl: BoxRenderable | undefined;
  let syncSizeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastRgba: RgbaImage | null = null;
  let ownedModalImg: NativeImage | null = null;
  let lastVisualKey = "";

  function releaseOwnedModalImg() {
    const old = ownedModalImg;
    ownedModalImg = null;
    if (!old) return;
    void props.ctx.renderer
      .idle()
      .then(() => {
        try {
          old.dispose();
        } catch {
          // Ignore disposal errors
        }
      })
      .catch(() => {});
  }

  function getCellAspect(): number {
    const res = props.ctx.renderer.resolution;
    const tw = props.ctx.renderer.terminalWidth;
    const th = props.ctx.renderer.terminalHeight;
    return res && res.width > 0 && res.height > 0 && tw > 0 && th > 0
      ? (res.height / th) / (res.width / tw)
      : 2.0;
  }

  function readActualCanvasBoxSize() {
    if (canvasBoxEl && canvasBoxEl.width > 0 && canvasBoxEl.height > 0) {
      const next = { width: canvasBoxEl.width, height: canvasBoxEl.height };
      setCanvasBoxSize((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next
      );
    }
  }

  let syntaxStyle: SyntaxStyle | undefined;
  try {
    syntaxStyle = createOfficeSyntaxStyle(
      props.ctx.theme,
      props.ctx.renderer.nativeScene.resourceContext
    );
  } catch {
    syntaxStyle = undefined;
  }

  let compositor: PngOfficeCompositor | undefined;
  try {
    compositor = new PngOfficeCompositor(
      props.ctx.renderer.nativeScene.resourceContext
    );
  } catch {
    compositor = undefined;
  }

  const onFocus = () => setWindowFocused(true);
  const onBlur = () => setWindowFocused(false);
  props.ctx.renderer.on(CliRenderEvents.FOCUS, onFocus);
  props.ctx.renderer.on(CliRenderEvents.BLUR, onBlur);

  onCleanup(() => {
    if (syncSizeTimer) clearTimeout(syncSizeTimer);
    props.ctx.renderer.off(CliRenderEvents.FOCUS, onFocus);
    props.ctx.renderer.off(CliRenderEvents.BLUR, onBlur);
    kittySession?.dispose(() => props.ctx.renderer.idle());
    releaseOwnedModalImg();
    const comp = compositor;
    const style = syntaxStyle;
    compositor = undefined;
    syntaxStyle = undefined;
    if (comp || style) {
      void props.ctx.renderer.idle().then(() => {
        try {
          comp?.dispose();
        } catch {
          // Ignore disposal errors on shutdown
        }
        try {
          style?.destroy();
        } catch {
          // Ignore disposal errors on shutdown
        }
      });
    }
  });

  triggerOfficeSync(props.ctx);

  // Clamp indices when floor/agent/invocation counts change
  createEffect(() => {
    const list = floors();
    if (list.length === 0) {
      setSelectedFloorIdx(0);
      setSelectedAgentIdx(0);
      setSelectedInvIdx(0);
      return;
    }
    if (selectedFloorIdx() >= list.length) {
      setSelectedFloorIdx(list.length - 1);
    }
    const floor = list[selectedFloorIdx()];
    if (floor) {
      if (selectedAgentIdx() >= floor.agents.length) {
        setSelectedAgentIdx(Math.max(0, floor.agents.length - 1));
      }
      const agent = floor.agents[selectedAgentIdx()];
      if (agent && selectedInvIdx() >= agent.invocations.length) {
        setSelectedInvIdx(Math.max(0, agent.invocations.length - 1));
      }
    }
  });

  const selectedFloor = createMemo(() => {
    const list = floors();
    if (list.length === 0) return undefined;
    return list[Math.min(selectedFloorIdx(), list.length - 1)];
  });

  const selectedAgent = createMemo(() => {
    const floor = selectedFloor();
    if (!floor || floor.agents.length === 0) return undefined;
    return floor.agents[Math.min(selectedAgentIdx(), floor.agents.length - 1)];
  });

  const selectedInvocation = createMemo(() => {
    const agent = selectedAgent();
    if (!agent || agent.invocations.length === 0) return undefined;
    return agent.invocations[Math.min(selectedInvIdx(), agent.invocations.length - 1)];
  });

  const inspectedSessionID = createMemo(() => {
    const inv = selectedInvocation();
    if (inv) return inv.sessionID;
    return selectedFloor()?.rootSessionID;
  });

  // Fetch conversation history when switching to a different session/invocation
  createEffect(() => {
    const sid = inspectedSessionID();
    if (!sid) return;
    void fetchSessionContext(props.ctx, sid);
    queueMicrotask(() => {
      chatScrollRef?.scrollTo(Infinity);
    });
  });

  let prevBlocksById = new Map<string, ConversationBlock>();
  const conversationBlocks = createMemo(() => {
    const sid = inspectedSessionID();
    if (!sid) {
      prevBlocksById.clear();
      return [];
    }
    const msgs = getSessionMessages(props.ctx, sid);
    const raw = extractConversationBlocks(msgs);
    const nextMap = new Map<string, ConversationBlock>();
    const stable = raw.map((block) => {
      const prev = prevBlocksById.get(block.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(block)) {
        nextMap.set(block.id, prev);
        return prev;
      }
      nextMap.set(block.id, block);
      return block;
    });
    prevBlocksById = nextMap;
    return stable;
  });

  // Re-sync canvas dimensions after Yoga finishes layout on chat toggle, resize, or floor change
  createEffect(() => {
    showChat();
    dims();
    selectedFloor()?.agents.length;
    if (syncSizeTimer) clearTimeout(syncSizeTimer);
    syncSizeTimer = setTimeout(() => {
      syncSizeTimer = undefined;
      readActualCanvasBoxSize();
    }, 40);
  });

  // Keep selected session visible in sidebar
  createEffect(() => {
    const rootID = selectedFloor()?.rootSessionID;
    if (!rootID) return;
    queueMicrotask(() => {
      sidebarScrollRef?.scrollChildIntoView(`floor-${rootID}`, {
        align: "nearest",
      });
    });
  });

  // Dynamic animation clock: ~9fps during slot-walk tweens, calm when working or sleeping
  createEffect(() => {
    if (modalActive() || !windowFocused()) return;
    const ms = tickIntervalMs();
    const id = setInterval(() => {
      setClockMs(Date.now());
    }, ms);
    onCleanup(() => clearInterval(id));
  });

  // Swap to a single native blocks <image> while any modal/palette is open
  createEffect(() => {
    if (modalActive()) {
      kittySession?.cancelPending();
      if (renderMode.kind === "kitty-tmux-placeholder") {
        if (lastRgba && compositor) {
          const snap = compositor.createNativeImage(lastRgba);
          releaseOwnedModalImg();
          ownedModalImg = snap;
          setModalImage(snap);
        }
      } else {
        setModalImage(frameImage());
      }
      return;
    }
    setModalImage(null);
    releaseOwnedModalImg();
  });

  // Data-driven animation & dirty-checked PNG composition
  createEffect(() => {
    if (modalActive()) return;
    const floor = selectedFloor();
    if (!floor || !compositor) {
      lastVisualKey = "";
      lastRgba = null;
      setFrameImage(null);
      return;
    }

    const nowMs = clockMs();
    const selIdx = selectedAgentIdx();
    const themeId = settings.themeId();
    const floorInfo = getFloorAssetById(themeId);
    const floorKey = `${floor.rootSessionID}:${floorInfo.id}`;

    const sample = animator.sample(floorKey, floorInfo, floor.agents, selIdx, nowMs);
    setTickIntervalMs(sample.recommendedIntervalMs);

    if (kittySession) {
      const box = canvasBoxSize();
      const { cols, rows } = computeFittedGrid(
        box.width,
        box.height,
        ASSET_WIDTH,
        ASSET_HEIGHT,
        getCellAspect()
      );
      const visualKey = `${sample.poseKey}:${cols}x${rows}`;
      if (visualKey === lastVisualKey) return;
      lastVisualKey = visualKey;

      const rgba = compositor.composeRgbaFromSample(floorInfo, sample, selIdx);
      if (!rgba) return;
      lastRgba = rgba;

      kittySession.uploadFrame(
        rgba.data,
        rgba.width,
        rgba.height,
        cols,
        rows,
        visualKey,
        () => props.ctx.renderer.idle(),
        (state) => setPlaceholderFrame(state)
      );
      return;
    }

    if (sample.poseKey === lastVisualKey) return;
    lastVisualKey = sample.poseKey;

    const rgba = compositor.composeRgbaFromSample(floorInfo, sample, selIdx);
    if (!rgba) return;
    lastRgba = rgba;
    setFrameImage(compositor.createNativeImage(rgba));
  });

  const totals = createMemo(() => {
    const bList = buildings();
    const fList = floors();
    let activeAgents = 0;
    let pendingPermissions = 0;
    for (const f of fList) {
      pendingPermissions += f.permissions.length;
      for (const a of f.agents) {
        if (a.activity !== "idle") activeAgents++;
      }
    }
    return {
      projects: bList.length,
      sessions: fList.length,
      activeAgents,
      pendingPermissions,
    };
  });

  const actions = createOfficeActions({
    ctx: props.ctx,
    officeName,
    selectedFloor,
    selectedAgent,
    selectedInvocation,
    showChat,
    busyAction,
    setBusyAction,
    dialogOpen,
    setDialogOpen,
    setPromptForceRoot,
    setPromptText,
    setPrompting,
  });

  function goBack() {
    const target = props.returnTo;
    if (target && target.type !== "plugin") {
      props.ctx.ui.router.navigate(target);
      return;
    }
    props.ctx.ui.router.navigate({ type: "home" });
  }

  function prevFloor() {
    const list = floors();
    if (list.length > 0) {
      setSelectedFloorIdx((i) => (i - 1 + list.length) % list.length);
      setSelectedAgentIdx(0);
      setSelectedInvIdx(0);
    }
  }

  function nextFloor() {
    const list = floors();
    if (list.length > 0) {
      setSelectedFloorIdx((i) => (i + 1) % list.length);
      setSelectedAgentIdx(0);
      setSelectedInvIdx(0);
    }
  }

  function prevAgent() {
    const floor = selectedFloor();
    if (floor && floor.agents.length > 0) {
      const len = floor.agents.length;
      setSelectedAgentIdx((i) => (i - 1 + len) % len);
      setSelectedInvIdx(0);
    }
  }

  function nextAgent() {
    const floor = selectedFloor();
    if (floor && floor.agents.length > 0) {
      const len = floor.agents.length;
      setSelectedAgentIdx((i) => (i + 1) % len);
      setSelectedInvIdx(0);
    }
  }

  function prevInvocation() {
    const agent = selectedAgent();
    if (agent && agent.invocations.length > 0) {
      const len = agent.invocations.length;
      setSelectedInvIdx((i) => (i - 1 + len) % len);
    }
  }

  function nextInvocation() {
    const agent = selectedAgent();
    if (agent && agent.invocations.length > 0) {
      const len = agent.invocations.length;
      setSelectedInvIdx((i) => (i + 1) % len);
    }
  }

  function openSelectedSession() {
    const floor = selectedFloor();
    if (floor) {
      props.ctx.ui.router.navigate({
        type: "session",
        sessionID: floor.rootSessionID,
      });
    }
  }

  // Normal / Vim navigation layer (active only in base mode when not typing or in modal)
  props.ctx.keymap.layer(() => ({
    mode: "base",
    priority: 50,
    enabled: () =>
      !prompting() &&
      !dialogOpen() &&
      props.ctx.keymap.mode.current() === "base",
    commands: [
      { id: "office.back.esc", bind: "escape", run: goBack },
      { id: "office.back.q", bind: "q", run: goBack },
      { id: "office.floor.prev.up", bind: "up", run: prevFloor },
      { id: "office.floor.prev.k", bind: "k", run: prevFloor },
      { id: "office.floor.next.down", bind: "down", run: nextFloor },
      { id: "office.floor.next.j", bind: "j", run: nextFloor },
      { id: "office.agent.prev.left", bind: "left", run: prevAgent },
      { id: "office.agent.prev.h", bind: "h", run: prevAgent },
      { id: "office.agent.next.right", bind: "right", run: nextAgent },
      { id: "office.agent.next.l", bind: "l", run: nextAgent },
      { id: "office.inv.prev", bind: "[", run: prevInvocation },
      { id: "office.inv.next", bind: "]", run: nextInvocation },
      {
        id: "office.chat.scroll.down",
        bind: "ctrl+d",
        run: () => chatScrollRef?.scrollBy(6),
      },
      {
        id: "office.chat.scroll.up",
        bind: "ctrl+u",
        run: () => chatScrollRef?.scrollBy(-6),
      },
      {
        id: "office.chat.bottom",
        bind: "shift+g",
        run: () => chatScrollRef?.scrollTo(Infinity),
      },
      { id: "office.chat.toggle", bind: "c", run: () => setShowChat((v) => !v) },
      { id: "office.prompt.i", bind: "i", run: () => { void actions.startPrompt(false); } },
      { id: "office.prompt.p", bind: "p", run: () => { void actions.startPrompt(false); } },
      { id: "office.prompt.root", bind: "shift+i", run: () => { void actions.startPrompt(true); } },
      { id: "office.session.archive", bind: "x", run: () => { void actions.archiveSelectedSession(); } },
      { id: "office.session.stop", bind: "s", run: () => { void actions.interruptSelectedSession(); } },
      { id: "office.session.delete", bind: "shift+d", run: () => { void actions.deleteSelectedSession(); } },
      { id: "office.session.open", bind: "return", run: openSelectedSession },
      { id: "office.perm.once", bind: "a", run: () => { void actions.resolvePermission("once"); } },
      { id: "office.perm.always", bind: "shift+a", run: () => { void actions.resolvePermission("always"); } },
      { id: "office.perm.reject", bind: "r", run: () => { void actions.resolvePermission("reject"); } },
    ],
  }));

  // Insert-mode Escape handler
  props.ctx.keymap.layer(() => ({
    mode: "global",
    priority: 60,
    enabled: () => prompting() && !dialogOpen(),
    commands: [
      {
        id: "office.prompt.cancel",
        bind: "escape",
        run: () => {
          setPrompting(false);
          setPromptText("");
        },
      },
    ],
  }));

  const t = props.ctx.theme;

  return (
    <ErrorBoundary
      fallback={(err) => (
        <box
          flexDirection="column"
          width="100%"
          height="100%"
          backgroundColor={t.background.base}
          padding={2}
          gap={1}
        >
          <text fg={t.text.feedback.error.base}>
            <b>Agent Office error</b>
          </text>
          <text fg={t.text.muted}>
            {err instanceof Error ? err.message : String(err)}
          </text>
          <text fg={t.text.faint}>Press Esc to go back.</text>
        </box>
      )}
    >
      <box
        flexDirection="column"
        width="100%"
        height="100%"
        backgroundColor={t.background.base}
        paddingX={1}
        paddingY={0}
      >
        {/* Top Header */}
        <box
          flexDirection="row"
          justifyContent="space-between"
          border={["bottom"]}
          borderColor={t.border.base}
          paddingY={0}
        >
          <box flexDirection="row" gap={0}>
            <text fg={t.text.base}>
              <b>{officeName}</b>
            </text>
            <text fg={t.text.muted}>
              {`  ${totals().projects} ${totals().projects === 1 ? "project" : "projects"} · ${totals().sessions} ${totals().sessions === 1 ? "session" : "sessions"} · ${totals().activeAgents} active`}
            </text>
            <Show when={totals().pendingPermissions > 0}>
              <text fg={t.text.feedback.warning.base}>
                {` · + ${totals().pendingPermissions} ${totals().pendingPermissions === 1 ? "permission" : "permissions"}`}
              </text>
            </Show>
          </box>
          <text fg={t.text.faint}>
            {"j/k sessions · h/l agents · [/] runs · i prompt · c chat · x close · s stop · D del · Esc back"}
          </text>
        </box>

        {/* Main Split: Left Projects & Sessions + Right Office & Chat */}
        <box flexDirection="row" flexGrow={1} gap={1} paddingTop={1}>
          <OfficeSidebar
            ctx={props.ctx}
            buildings={buildings()}
            selectedFloor={selectedFloor()}
            onScrollRef={(el) => {
              sidebarScrollRef = el;
            }}
          />

          <box flexDirection="column" flexGrow={1} flexShrink={1} gap={1} overflow="hidden">
            <OfficeCanvas
              ctx={props.ctx}
              title={
                selectedFloor()
                  ? `${selectedFloor()!.buildingName} · ${truncate(selectedFloor()!.title, 34)} (${
                      getFloorAssetById(settings.themeId()).label
                    })`
                  : officeName
              }
              selectedFloor={selectedFloor()}
              selectedAgentIdx={selectedAgentIdx()}
              modalActive={modalActive()}
              modalImage={modalImage()}
              renderMode={renderMode}
              placeholderFrame={placeholderFrame()}
              frameImage={frameImage()}
              canvasBoxHeight={canvasBoxSize().height}
              onCanvasBoxRef={(el) => {
                canvasBoxEl = el;
                queueMicrotask(() => readActualCanvasBoxSize());
              }}
              onCanvasSizeChange={(el) => {
                canvasBoxEl = el;
                readActualCanvasBoxSize();
              }}
            />

            <Show when={showChat() && selectedFloor()}>
              <OfficeChatPanel
                ctx={props.ctx}
                title={
                  selectedAgent()
                    ? `${selectedAgent()!.name} (${ROLE_ZONE_LABELS[resolveRoleKey(selectedAgent()!.name)]})${
                        selectedInvocation()
                          ? ` · Run ${selectedInvIdx() + 1}/${selectedAgent()!.invocations.length}: ${truncate(selectedInvocation()!.title, 28)}`
                          : " · Sleeping in lounge"
                      }`
                    : "Conversation"
                }
                blocks={conversationBlocks()}
                syntaxStyle={syntaxStyle}
                hasInvocation={Boolean(selectedInvocation())}
                prompting={prompting()}
                promptText={promptText()}
                promptTargetLabel={
                  getPromptTarget(
                    selectedFloor(),
                    selectedAgent(),
                    selectedInvocation(),
                    false
                  )?.label ?? "session"
                }
                promptPlaceholder={`Message ${
                  getPromptTarget(
                    selectedFloor(),
                    selectedAgent(),
                    selectedInvocation(),
                    promptForceRoot()
                  )?.label ?? "session"
                }... (Enter send, Esc cancel)`}
                onPromptInput={(val) => setPromptText(val)}
                onPromptSubmit={(val) => {
                  const target = getPromptTarget(
                    selectedFloor(),
                    selectedAgent(),
                    selectedInvocation(),
                    promptForceRoot()
                  );
                  if (target) {
                    void actions.submitPrompt(target.sessionID, val);
                  }
                }}
                onScrollRef={(el) => {
                  chatScrollRef = el;
                }}
              />
            </Show>
          </box>
        </box>
      </box>
    </ErrorBoundary>
  );
}
