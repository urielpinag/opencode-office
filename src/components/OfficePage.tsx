/** @jsxImportSource @opentui/solid */
import { CliRenderEvents, type BoxRenderable, type NativeImage, type ScrollBoxRenderable, type SyntaxStyle } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { ErrorBoundary, For, Index, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { extractConversationBlocks, type ConversationBlock } from "../conversation.js";
import { createOfficeSyntaxStyle } from "../markdown-style.js";
import { getOfficeSettings } from "../office-settings.js";
import {
  createOfficeBuildingsMemo,
  getOfficeName,
  getSessionMessages,
  truncate,
} from "../office-store.js";
import { fetchSessionContext, triggerOfficeSync } from "../office-sync.js";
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
import { activityLabel, statusBadge } from "../state.js";
import type { PluginContext, PluginRoute } from "../types.js";
import { OfficeChatPanel } from "./OfficeChatPanel.js";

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
  const [frame, setFrame] = createSignal(0);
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

  const hasWorkingAgent = createMemo(
    () => selectedFloor()?.agents.some((a) => a.activity !== "idle") ?? false
  );

  // Adaptive animation cadence: brisk when working, calm when all agents are sleeping
  createEffect(() => {
    if (modalActive() || !windowFocused()) return;
    const intervalMs = hasWorkingAgent() ? 650 : 1600;
    const id = setInterval(() => {
      setFrame((f) => (f + 1) % 64);
    }, intervalMs);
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

  // Compose Atelier PNG frame for the active floor (gated by visualKey before compositing)
  createEffect(() => {
    if (modalActive()) return;
    const floor = selectedFloor();
    if (!floor || !compositor) {
      lastVisualKey = "";
      lastRgba = null;
      setFrameImage(null);
      return;
    }
    const f = frame();
    const selIdx = selectedAgentIdx();
    const themeId = settings.themeId();
    const agentStateKey = floor.agents
      .map((a) => `${a.name}:${a.activity}`)
      .join(",");

    if (kittySession) {
      const box = canvasBoxSize();
      const { cols, rows } = computeFittedGrid(
        box.width,
        box.height,
        ASSET_WIDTH,
        ASSET_HEIGHT,
        getCellAspect()
      );
      const visualKey = `${floor.rootSessionID}:${themeId}:${selIdx}:${cols}x${rows}:${f % 6}:${agentStateKey}`;
      if (visualKey === lastVisualKey) return;
      lastVisualKey = visualKey;

      const rgba = compositor.composeRgba(floor, {
        frame: f,
        selectedAgentIndex: selIdx,
        themeId,
      });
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

    const visualKey = `${floor.rootSessionID}:${themeId}:${selIdx}:${f % 6}:${agentStateKey}`;
    if (visualKey === lastVisualKey) return;
    lastVisualKey = visualKey;

    const composed = compositor.composeFrame(floor, {
      frame: f,
      selectedAgentIndex: selIdx,
      themeId,
    });
    setFrameImage(composed);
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

  function goBack() {
    const target = props.returnTo;
    if (target && target.type !== "plugin") {
      props.ctx.ui.router.navigate(target);
      return;
    }
    props.ctx.ui.router.navigate({ type: "home" });
  }

  async function resolvePermission(decision: "once" | "always" | "reject") {
    const floor = selectedFloor();
    const perm = floor?.permissions[0];
    if (!perm || busyAction()) return;
    setBusyAction(true);
    try {
      await props.ctx.client.permission.reply({
        sessionID: perm.sessionID,
        requestID: perm.id,
        decision,
      });
      await props.ctx.data.session.permission.sync(perm.sessionID);
      triggerOfficeSync(props.ctx);
      const label =
        decision === "once"
          ? "Allowed (once)"
          : decision === "always"
            ? "Allowed always"
            : "Rejected";
      props.ctx.ui.toast.show({
        title: officeName,
        message: `${label}: ${perm.action}`,
        variant: decision === "reject" ? "warning" : "success",
      });
    } catch (err) {
      props.ctx.ui.toast.show({
        title: "Permission error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function submitPrompt(targetSessionID: string, rawText: string) {
    const text = rawText.trim();
    if (!text || busyAction()) return;
    setBusyAction(true);
    try {
      await props.ctx.client.session.prompt({
        sessionID: targetSessionID,
        text,
      });
      setPromptText("");
      setPrompting(false);
      triggerOfficeSync(props.ctx);
      void fetchSessionContext(props.ctx, targetSessionID);
      props.ctx.ui.toast.show({
        title: officeName,
        message: "Prompt sent",
        variant: "success",
      });
    } catch (err) {
      props.ctx.ui.toast.show({
        title: "Prompt error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyAction(false);
    }
  }

  function getPromptTarget(forceRoot: boolean): { sessionID: string; label: string; prefill: string } | undefined {
    const floor = selectedFloor();
    if (!floor) return undefined;
    const agent = selectedAgent();
    const inv = selectedInvocation();

    if (!forceRoot && inv) {
      return {
        sessionID: inv.sessionID,
        label: inv.isRoot ? `${agent?.name ?? "root"}` : `${agent?.name} (${truncate(inv.title, 20)})`,
        prefill: "",
      };
    }

    const prefill = agent && agent.role === "subagent" ? `@${agent.name} ` : "";
    return {
      sessionID: floor.rootSessionID,
      label: `root (${truncate(floor.title, 20)})`,
      prefill,
    };
  }

  async function startPrompt(forceRoot: boolean) {
    if (busyAction() || dialogOpen()) return;
    const target = getPromptTarget(forceRoot);
    if (!target) return;

    if (showChat()) {
      setPromptForceRoot(forceRoot);
      setPromptText(target.prefill);
      setPrompting(true);
      return;
    }

    setDialogOpen(true);
    let answer: string | undefined;
    try {
      answer = await props.ctx.ui.dialog.prompt({
        title: `Prompt → ${target.label}`,
        placeholder: "Write instructions...",
        value: target.prefill,
      });
    } finally {
      setDialogOpen(false);
    }
    if (answer && answer.trim().length > 0) {
      await submitPrompt(target.sessionID, answer);
    }
  }

  async function archiveSelectedSession() {
    const floor = selectedFloor();
    if (!floor || busyAction()) return;
    setBusyAction(true);
    try {
      await props.ctx.client.session.update({
        sessionID: floor.rootSessionID,
        archived: true,
      });
      props.ctx.ui.tabs.close(floor.rootSessionID);
      triggerOfficeSync(props.ctx);
      props.ctx.ui.toast.show({
        title: officeName,
        message: `Closed: ${truncate(floor.title, 30)}`,
        variant: "info",
      });
    } catch (err) {
      props.ctx.ui.toast.show({
        title: "Close error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function interruptSelectedSession() {
    const floor = selectedFloor();
    if (!floor || busyAction()) return;
    const inv = selectedInvocation();
    const targetID =
      inv && inv.status === "running" ? inv.sessionID : floor.rootSessionID;
    setBusyAction(true);
    try {
      await props.ctx.client.session.interrupt({ sessionID: targetID });
      triggerOfficeSync(props.ctx);
      props.ctx.ui.toast.show({
        title: officeName,
        message: `Interrupted: ${truncate(floor.title, 30)}`,
        variant: "warning",
      });
    } catch (err) {
      props.ctx.ui.toast.show({
        title: "Interrupt error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function deleteSelectedSession() {
    const floor = selectedFloor();
    if (!floor || busyAction() || dialogOpen()) return;
    setDialogOpen(true);
    let ok: boolean | undefined;
    try {
      ok = await props.ctx.ui.dialog.confirm({
        title: "Delete session?",
        message: `Permanently delete "${truncate(floor.title, 40)}" and its history?`,
        label: { confirm: "Delete", cancel: "Cancel" },
      });
    } finally {
      setDialogOpen(false);
    }
    if (!ok) return;
    setBusyAction(true);
    try {
      await props.ctx.client.session.remove({ sessionID: floor.rootSessionID });
      props.ctx.ui.tabs.close(floor.rootSessionID);
      triggerOfficeSync(props.ctx);
      props.ctx.ui.toast.show({
        title: officeName,
        message: `Deleted: ${truncate(floor.title, 30)}`,
        variant: "warning",
      });
    } catch (err) {
      props.ctx.ui.toast.show({
        title: "Delete error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      setBusyAction(false);
    }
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
      { id: "office.prompt.i", bind: "i", run: () => { void startPrompt(false); } },
      { id: "office.prompt.p", bind: "p", run: () => { void startPrompt(false); } },
      { id: "office.prompt.root", bind: "shift+i", run: () => { void startPrompt(true); } },
      { id: "office.session.archive", bind: "x", run: () => { void archiveSelectedSession(); } },
      { id: "office.session.stop", bind: "s", run: () => { void interruptSelectedSession(); } },
      { id: "office.session.delete", bind: "shift+d", run: () => { void deleteSelectedSession(); } },
      { id: "office.session.open", bind: "return", run: openSelectedSession },
      { id: "office.perm.once", bind: "a", run: () => { void resolvePermission("once"); } },
      { id: "office.perm.always", bind: "shift+a", run: () => { void resolvePermission("always"); } },
      { id: "office.perm.reject", bind: "r", run: () => { void resolvePermission("reject"); } },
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
          {/* Projects & Sessions Sidebar */}
          <box
            flexDirection="column"
            width={28}
            flexShrink={0}
            overflow="hidden"
            border={true}
            borderColor={t.border.base}
            backgroundColor={t.background.raised.base}
            paddingX={1}
            title="Projects & Sessions"
            titleColor={t.text.base}
          >
            <scrollbox
              ref={(el: ScrollBoxRenderable) => {
                sidebarScrollRef = el;
              }}
              flexGrow={1}
              scrollY={true}
            >
              <Show
                when={buildings().length > 0}
                fallback={<text fg={t.text.muted}>No active sessions.</text>}
              >
                <For each={buildings()}>
                  {(building) => (
                    <box flexDirection="column" gap={0} paddingBottom={1}>
                      <text fg={t.text.base}>
                        <b>{truncate(building.name, 23)}</b>
                      </text>
                      <For each={building.floors}>
                        {(floor) => {
                          const isSelected = () =>
                            selectedFloor()?.rootSessionID === floor.rootSessionID;
                          const hasPerm = () =>
                            floor.permissions.length > 0 || floor.formsCount > 0;
                          const badge = () => statusBadge(floor);
                          const rowBg = () =>
                            isSelected() ? t.background.raised.high : undefined;
                          const rowFg = () => {
                            if (hasPerm()) return t.text.feedback.warning.base;
                            if (floor.status === "running") {
                              return t.text.feedback.success.base;
                            }
                            if (isSelected()) return t.text.base;
                            return t.text.muted;
                          };
                          const workingCount = () =>
                            floor.agents.filter((a) => a.activity !== "idle").length;

                          return (
                            <box
                              id={`floor-${floor.rootSessionID}`}
                              flexDirection="column"
                              backgroundColor={rowBg()}
                              paddingX={0}
                              paddingBottom={0}
                            >
                              <text fg={rowFg()}>
                                {`${isSelected() ? ">" : " "} ${truncate(floor.title, 18)} ${badge()}`}
                              </text>
                              <text fg={t.text.faint}>
                                {`   ${workingCount()}/${floor.agents.length} active · $${floor.cost.toFixed(3)}`}
                              </text>
                            </box>
                          );
                        }}
                      </For>
                    </box>
                  )}
                </For>
              </Show>
            </scrollbox>
          </box>

          {/* Right Pane: Isometric Office + Collapsible Agent Chat Inspector */}
          <box flexDirection="column" flexGrow={1} flexShrink={1} gap={1} overflow="hidden">
            {/* Isometric Office Canvas Box */}
            <box
              flexDirection="column"
              flexGrow={1}
              flexShrink={1}
              flexBasis={0}
              minHeight={8}
              overflow="hidden"
              border={true}
              borderColor={t.border.base}
              backgroundColor={t.background.raised.base}
              paddingX={1}
              title={
                selectedFloor()
                  ? `${selectedFloor()!.buildingName} · ${truncate(selectedFloor()!.title, 34)} (${
                      getFloorAssetById(settings.themeId()).label
                    })`
                  : officeName
              }
              titleColor={t.text.base}
            >
              <Show
                when={selectedFloor()}
                fallback={
                  <box padding={2}>
                    <text fg={t.text.muted}>
                      Open or start a session in OpenCode to see your agents working here.
                    </text>
                  </box>
                }
              >
                {(floor) => {
                  const firstPerm = () => floor().permissions[0];

                  return (
                    <box flexDirection="column" flexGrow={1} gap={0} overflow="hidden">
                      <box
                        ref={(el: BoxRenderable) => {
                          canvasBoxEl = el;
                          queueMicrotask(() => readActualCanvasBoxSize());
                        }}
                        onSizeChange={function (this: BoxRenderable) {
                          canvasBoxEl = this;
                          readActualCanvasBoxSize();
                        }}
                        flexGrow={1}
                        flexShrink={1}
                        flexBasis={0}
                        overflow="hidden"
                        alignItems="center"
                        justifyContent="center"
                      >
                        <Show
                          when={modalActive()}
                          fallback={
                            <Show
                              when={
                                renderMode.kind === "kitty-tmux-placeholder"
                                  ? placeholderFrame()
                                  : undefined
                              }
                              fallback={
                                <Show
                                  when={frameImage()}
                                  fallback={
                                    <text fg={t.text.muted}>
                                      Unable to load office PNG assets.
                                    </text>
                                  }
                                >
                                  {(img) => (
                                    <image
                                      source={img()}
                                      fit="fit"
                                      protocol={
                                        renderMode.kind === "native-image"
                                          ? renderMode.protocol
                                          : "auto"
                                      }
                                      width="100%"
                                      height="100%"
                                    />
                                  )}
                                </Show>
                              }
                            >
                              {(ph) => (
                                <box
                                  flexDirection="column"
                                  width={ph().cols}
                                  height={Math.min(ph().rows, canvasBoxSize().height)}
                                  overflow="hidden"
                                >
                                  <Index each={ph().lines.slice(0, canvasBoxSize().height)}>
                                    {(line) => (
                                      <text fg={ph().fg} wrapMode="none">
                                        {line()}
                                      </text>
                                    )}
                                  </Index>
                                </box>
                              )}
                            </Show>
                          }
                        >
                          <Show when={modalImage()} fallback={<box width="100%" height="100%" />}>
                            {(img) => (
                              <image
                                source={img()}
                                fit="fit"
                                protocol="blocks"
                                width="100%"
                                height="100%"
                              />
                            )}
                          </Show>
                        </Show>
                      </box>

                      {/* Fixed Agent Roster Strip */}
                      <box
                        flexDirection="row"
                        flexWrap="wrap"
                        flexShrink={0}
                        gap={0}
                        border={["top"]}
                        borderColor={t.border.base}
                        paddingTop={0}
                      >
                        <For each={floor().agents}>
                          {(agent, aIdx) => {
                            const isSel = () => aIdx() === selectedAgentIdx();
                            const runsTag = () =>
                              agent.invocations.length > 1
                                ? ` (${agent.invocations.length})`
                                : "";
                            return (
                              <box
                                flexDirection="row"
                                gap={0}
                                paddingRight={2}
                                backgroundColor={
                                  isSel() ? t.background.raised.high : undefined
                                }
                              >
                                <text fg={agent.color}>{"● "}</text>
                                <text fg={isSel() ? t.text.base : t.text.muted}>
                                  {isSel() ? <b>{agent.name}</b> : agent.name}
                                </text>
                                <text fg={t.text.faint}>{runsTag()}</text>
                                <text
                                  fg={
                                    agent.activity === "waiting_permission"
                                      ? t.text.feedback.warning.base
                                      : agent.activity === "idle"
                                        ? t.text.faint
                                        : t.text.feedback.success.base
                                  }
                                >
                                  {`: ${activityLabel(agent.activity)}`}
                                </text>
                              </box>
                            );
                          }}
                        </For>
                      </box>

                      {/* Inline Permission Alert Box */}
                      <Show when={firstPerm()}>
                        {(perm) => (
                          <box
                            flexDirection="column"
                            flexShrink={0}
                            border={true}
                            borderColor={t.text.feedback.warning.base}
                            backgroundColor={t.background.raised.high}
                            paddingX={1}
                          >
                            <box flexDirection="row" gap={0}>
                              <text fg={t.text.feedback.warning.base}>
                                <b>{`+ PERMISSION REQUIRED (${perm().agentName})`}</b>
                              </text>
                              <Show when={floor().permissions.length > 1}>
                                <text fg={t.text.muted}>
                                  {`  (+${floor().permissions.length - 1} more)`}
                                </text>
                              </Show>
                            </box>
                            <text fg={t.text.base}>
                              {truncate(perm().summary, 90)}
                            </text>
                            <text fg={t.text.muted}>
                              {"[a] Allow once   [A] Allow always   [r] Reject   [Enter] Go to session"}
                            </text>
                          </box>
                        )}
                      </Show>
                    </box>
                  );
                }}
              </Show>
            </box>

            {/* Collapsible Conversation History & Prompt Bar */}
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
                promptTargetLabel={getPromptTarget(false)?.label ?? "session"}
                promptPlaceholder={`Message ${getPromptTarget(promptForceRoot())?.label ?? "session"}... (Enter send, Esc cancel)`}
                onPromptInput={(val) => setPromptText(val)}
                onPromptSubmit={(val) => {
                  const target = getPromptTarget(promptForceRoot());
                  if (target) {
                    void submitPrompt(target.sessionID, val);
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
