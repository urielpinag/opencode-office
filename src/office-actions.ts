import { truncate } from "./office-store.js";
import { fetchSessionContext, triggerOfficeSync } from "./office-sync.js";
import type {
  AgentInvocation,
  OfficeAgent,
  OfficeFloor,
  PluginContext,
} from "./types.js";

export interface PromptTarget {
  sessionID: string;
  label: string;
  prefill: string;
}

export function getPromptTarget(
  floor: OfficeFloor | undefined,
  agent: OfficeAgent | undefined,
  inv: AgentInvocation | undefined,
  forceRoot: boolean
): PromptTarget | undefined {
  if (!floor) return undefined;

  if (!forceRoot && inv) {
    return {
      sessionID: inv.sessionID,
      label: inv.isRoot
        ? `${agent?.name ?? "root"}`
        : `${agent?.name} (${truncate(inv.title, 20)})`,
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

export interface OfficeActionsDeps {
  ctx: PluginContext;
  officeName: string;
  selectedFloor: () => OfficeFloor | undefined;
  selectedAgent: () => OfficeAgent | undefined;
  selectedInvocation: () => AgentInvocation | undefined;
  showChat: () => boolean;
  busyAction: () => boolean;
  setBusyAction: (value: boolean) => void;
  dialogOpen: () => boolean;
  setDialogOpen: (value: boolean) => void;
  setPromptForceRoot: (value: boolean) => void;
  setPromptText: (value: string) => void;
  setPrompting: (value: boolean) => void;
}

export function createOfficeActions(deps: OfficeActionsDeps) {
  const { ctx, officeName } = deps;

  async function resolvePermission(decision: "once" | "always" | "reject") {
    const floor = deps.selectedFloor();
    const perm = floor?.permissions[0];
    if (!perm || deps.busyAction()) return;
    deps.setBusyAction(true);
    try {
      await ctx.client.permission.reply({
        sessionID: perm.sessionID,
        requestID: perm.id,
        decision,
      });
      await ctx.data.session.permission.sync(perm.sessionID);
      triggerOfficeSync(ctx);
      const label =
        decision === "once"
          ? "Allowed (once)"
          : decision === "always"
            ? "Allowed always"
            : "Rejected";
      ctx.ui.toast.show({
        title: officeName,
        message: `${label}: ${perm.action}`,
        variant: decision === "reject" ? "warning" : "success",
      });
    } catch (err) {
      ctx.ui.toast.show({
        title: "Permission error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      deps.setBusyAction(false);
    }
  }

  async function submitPrompt(targetSessionID: string, rawText: string) {
    const text = rawText.trim();
    if (!text || deps.busyAction()) return;
    deps.setBusyAction(true);
    try {
      await ctx.client.session.prompt({
        sessionID: targetSessionID,
        text,
      });
      deps.setPromptText("");
      deps.setPrompting(false);
      triggerOfficeSync(ctx);
      void fetchSessionContext(ctx, targetSessionID);
      ctx.ui.toast.show({
        title: officeName,
        message: "Prompt sent",
        variant: "success",
      });
    } catch (err) {
      ctx.ui.toast.show({
        title: "Prompt error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      deps.setBusyAction(false);
    }
  }

  async function startPrompt(forceRoot: boolean) {
    if (deps.busyAction() || deps.dialogOpen()) return;
    const target = getPromptTarget(
      deps.selectedFloor(),
      deps.selectedAgent(),
      deps.selectedInvocation(),
      forceRoot
    );
    if (!target) return;

    if (deps.showChat()) {
      deps.setPromptForceRoot(forceRoot);
      deps.setPromptText(target.prefill);
      deps.setPrompting(true);
      return;
    }

    deps.setDialogOpen(true);
    let answer: string | undefined;
    try {
      answer = await ctx.ui.dialog.prompt({
        title: `Prompt → ${target.label}`,
        placeholder: "Write instructions...",
        value: target.prefill,
      });
    } finally {
      deps.setDialogOpen(false);
    }
    if (answer && answer.trim().length > 0) {
      await submitPrompt(target.sessionID, answer);
    }
  }

  async function archiveSelectedSession() {
    const floor = deps.selectedFloor();
    if (!floor || deps.busyAction() || deps.dialogOpen()) return;
    deps.setDialogOpen(true);
    let ok: boolean | undefined;
    try {
      ok = await ctx.ui.dialog.confirm({
        title: "Archive session?",
        message: `Archive "${truncate(floor.title, 40)}" and close its tab?`,
        label: { confirm: "Archive", cancel: "Cancel" },
      });
    } finally {
      deps.setDialogOpen(false);
    }
    if (!ok) return;

    deps.setBusyAction(true);
    try {
      await ctx.client.session.update({
        sessionID: floor.rootSessionID,
        archived: true,
      });
      ctx.ui.tabs.close(floor.rootSessionID);
      triggerOfficeSync(ctx);
      ctx.ui.toast.show({
        title: officeName,
        message: `Closed: ${truncate(floor.title, 30)}`,
        variant: "info",
      });
    } catch (err) {
      ctx.ui.toast.show({
        title: "Close error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      deps.setBusyAction(false);
    }
  }

  async function interruptSelectedSession() {
    const floor = deps.selectedFloor();
    if (!floor || deps.busyAction() || deps.dialogOpen()) return;
    const inv = deps.selectedInvocation();
    const targetID =
      inv && inv.status === "running" ? inv.sessionID : floor.rootSessionID;

    deps.setDialogOpen(true);
    let ok: boolean | undefined;
    try {
      ok = await ctx.ui.dialog.confirm({
        title: "Stop running agent?",
        message: `Interrupt "${truncate(floor.title, 40)}"?`,
        label: { confirm: "Stop", cancel: "Cancel" },
      });
    } finally {
      deps.setDialogOpen(false);
    }
    if (!ok) return;

    deps.setBusyAction(true);
    try {
      await ctx.client.session.interrupt({ sessionID: targetID });
      triggerOfficeSync(ctx);
      ctx.ui.toast.show({
        title: officeName,
        message: `Interrupted: ${truncate(floor.title, 30)}`,
        variant: "warning",
      });
    } catch (err) {
      ctx.ui.toast.show({
        title: "Interrupt error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      deps.setBusyAction(false);
    }
  }

  async function deleteSelectedSession() {
    const floor = deps.selectedFloor();
    if (!floor || deps.busyAction() || deps.dialogOpen()) return;
    deps.setDialogOpen(true);
    let ok: boolean | undefined;
    try {
      ok = await ctx.ui.dialog.confirm({
        title: "Delete session?",
        message: `Permanently delete "${truncate(floor.title, 40)}" and its history?`,
        label: { confirm: "Delete", cancel: "Cancel" },
      });
    } finally {
      deps.setDialogOpen(false);
    }
    if (!ok) return;

    deps.setBusyAction(true);
    try {
      await ctx.client.session.remove({ sessionID: floor.rootSessionID });
      ctx.ui.tabs.close(floor.rootSessionID);
      triggerOfficeSync(ctx);
      ctx.ui.toast.show({
        title: officeName,
        message: `Deleted: ${truncate(floor.title, 30)}`,
        variant: "warning",
      });
    } catch (err) {
      ctx.ui.toast.show({
        title: "Delete error",
        message: err instanceof Error ? err.message : String(err),
        variant: "error",
      });
    } finally {
      deps.setBusyAction(false);
    }
  }

  return {
    resolvePermission,
    submitPrompt,
    startPrompt,
    archiveSelectedSession,
    interruptSelectedSession,
    deleteSelectedSession,
  };
}
