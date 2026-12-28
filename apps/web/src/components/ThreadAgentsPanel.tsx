import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { msg, T, useGT, useMessages } from "gt-react";
import { ArrowLeft, Bot, ChevronRight } from "lucide-react";
import { useState } from "react";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { partitionProjectionSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts/orchestrationV2";
import {
  useHiddenThreadKeys,
  useSubagentChildShellsComplete,
  useVisibleThreadShells,
} from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { useRightPanelStore } from "../rightPanelStore";
import { SubagentConversationPanel } from "./SubagentConversationPanel";
import { resolveSubagentModelInfo, SubagentModelInfo } from "./SubagentModelInfo";

const STATUS_LABELS: Record<OrchestrationV2Subagent["status"], string> = {
  idle: msg("Idle"),
  pending: msg("Working"),
  running: msg("Working"),
  waiting: msg("Working"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Stopped"),
  interrupted: msg("Stopped"),
};

const STATUS_DOT_CLASSES: Record<OrchestrationV2Subagent["status"], string> = {
  idle: "bg-muted-foreground/50",
  pending: "bg-info",
  running: "bg-info",
  waiting: "bg-info",
  completed: "bg-success",
  failed: "bg-destructive",
  cancelled: "bg-muted-foreground/60",
  interrupted: "bg-muted-foreground/60",
};

export interface ThreadAgentsPanelProps {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projection: OrchestrationV2ThreadProjection | null;
  shell: EnvironmentThreadShell | null;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}

function StatusDot({ status }: { status: OrchestrationV2Subagent["status"] }) {
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT_CLASSES[status])}
    />
  );
}

function subagentTitle(
  subagent: OrchestrationV2Subagent,
  childThread: EnvironmentThreadShell | undefined,
): string {
  return formatSubagentDisplayTitle(subagent.title ?? childThread?.title ?? subagent.prompt);
}

function SubagentRow({
  environmentId,
  subagent,
  childThread,
  childShellsComplete,
  providers,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  subagent: OrchestrationV2Subagent;
  childThread: EnvironmentThreadShell | undefined;
  childShellsComplete: boolean;
  providers: ReadonlyArray<ServerProvider>;
  onOpenThread: (threadRef: ScopedThreadRef) => void;
}) {
  const messages = useMessages();
  const title = subagentTitle(subagent, childThread);
  const statusLabel = messages(STATUS_LABELS[subagent.status]);
  const hidden = useHiddenThreadKeys();
  const child =
    subagent.childThreadId !== null && subagent.remoteChild === undefined
      ? scopeThreadRef(environmentId, subagent.childThreadId)
      : null;
  // 活跃或尚未读完的子线程可能只是未列入 shell，不能据此判定已删除。
  const target =
    child &&
    !hidden.has(threadKey(child)) &&
    childThread?.deletedAt == null &&
    (childThread || !childShellsComplete || isOrchestrationV2WorkActive(subagent.status))
      ? child
      : null;
  const modelInfo = resolveSubagentModelInfo({
    modelSelection: childThread?.modelSelection,
    subagent,
    providers,
  });
  const unavailableReason =
    subagent.childThreadId === null ? "No child thread" : "Thread unavailable";
  const content = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center">
        <StatusDot status={subagent.status} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <SubagentModelInfo info={modelInfo} />
          <span className="shrink-0">· {statusLabel}</span>
        </span>
      </span>
      {target ? (
        <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      ) : null}
    </>
  );

  return target ? (
    <button
      type="button"
      className="group flex min-h-12 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-accent/50"
      onClick={() => onOpenThread(target)}
    >
      {content}
    </button>
  ) : (
    <div
      aria-disabled="true"
      className="flex min-h-12 w-full items-center gap-2 rounded-md px-1.5 opacity-65"
    >
      {content}
      <span className="sr-only">{unavailableReason}</span>
    </div>
  );
}

function BackgroundTaskRow({
  task,
  modelInfo,
  onSelect,
}: {
  task: OrchestrationV2PendingBackgroundTask;
  modelInfo: ReturnType<typeof resolveSubagentModelInfo>;
  onSelect: (task: OrchestrationV2PendingBackgroundTask) => void;
}) {
  return (
    <button
      type="button"
      className="group flex min-h-12 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-accent/50"
      onClick={() => onSelect(task)}
    >
      <span className="flex size-5 shrink-0 items-center justify-center">
        <span aria-hidden className="size-1.5 rounded-full bg-info" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {task.description?.trim() || task.taskId}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <SubagentModelInfo info={modelInfo} />
          <span className="shrink-0">
            · <T>Working</T>
          </span>
        </span>
      </span>
      <ChevronRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
    </button>
  );
}

export function ThreadAgentsPanel({
  environmentId,
  threadId,
  projection,
  shell,
  onOpenThread,
}: ThreadAgentsPanelProps) {
  const gt = useGT();
  const [selection, setSelection] = useState<{
    task: OrchestrationV2PendingBackgroundTask;
    ready: boolean;
  } | null>(null);
  const shells = useVisibleThreadShells();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(environmentId) ?? [];
  const backgroundModelInfo = resolveSubagentModelInfo({
    modelSelection: shell?.modelSelection,
    providers,
  });
  const environmentShells = shells.filter((candidate) => candidate.environmentId === environmentId);
  const childThreads = new Map(environmentShells.map((candidate) => [candidate.id, candidate]));
  const currentThreadRef = scopeThreadRef(environmentId, threadId);
  const childShellsComplete = useSubagentChildShellsComplete(currentThreadRef);
  const subagents = partitionProjectionSubagents(projection).eligible.filter(
    (agent) => agent.threadId === threadId,
  );
  const subagentTaskIds = (() => {
    const ids = new Set<string>();
    for (const subagent of subagents) {
      ids.add(subagent.id);
      const nativeId = subagent.nativeTaskRef?.nativeId;
      if (nativeId) ids.add(nativeId);
    }
    for (const item of projection?.turnItems ?? []) {
      if (item.type !== "subagent") continue;
      ids.add(String(item.id));
      const nativeId = item.nativeItemRef?.nativeId;
      if (nativeId) ids.add(nativeId);
    }
    return ids;
  })();
  const backgroundTasks = (() =>
    (shell?.pendingBackgroundTasks ?? []).filter((task) => !subagentTaskIds.has(task.taskId)))();
  const [owner, setOwner] = useState({ environmentId, threadId });
  if (owner.environmentId !== environmentId || owner.threadId !== threadId) {
    setOwner({ environmentId, threadId });
    setSelection(null);
  }

  const selectedTask = selection?.task;
  const onConversationReadyChange = (ready: boolean) => {
    setSelection((current) =>
      current === null || current.task !== selectedTask || current.ready === ready
        ? current
        : { ...current, ready },
    );
  };
  const conversation =
    selectedTask === undefined ? null : (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-2 py-2">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Back to agents`}
            onClick={() => setSelection(null)}
          >
            <ArrowLeft className="size-3.5" aria-hidden />
          </Button>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold">
              {selectedTask.description ?? selectedTask.taskId}
            </p>
            <p className="text-3xs text-muted-foreground">
              <T>Background task · Working</T>
            </p>
          </div>
        </div>
        <SubagentConversationPanel
          threadRef={currentThreadRef}
          mode="sidebar"
          title={gt`Parent conversation`}
          onMaximize={() => onOpenThread(currentThreadRef)}
          onOpenThread={onOpenThread}
          onReadyChange={onConversationReadyChange}
        />
      </div>
    );

  const conversationReady = conversation !== null && selection?.ready === true;
  return (
    <div
      className="relative flex h-full min-h-0 flex-1 flex-col"
      aria-busy={conversation !== null && !conversationReady}
    >
      {conversation !== null ? (
        <div
          key={selectedTask?.taskId}
          className={cn(
            "absolute inset-0 flex min-h-0 flex-col",
            !conversationReady && "invisible",
          )}
          aria-hidden={!conversationReady}
          inert={!conversationReady}
        >
          {conversation}
        </div>
      ) : null}
      <div className="h-full min-h-0" hidden={conversationReady}>
        {subagents.length === 0 && backgroundTasks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Bot aria-hidden className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">
              <T>No agents or background tasks</T>
            </p>
            <p className="max-w-56 text-xs text-muted-foreground">
              <T>Subagents and provider background work for this conversation appear here.</T>
            </p>
          </div>
        ) : (
          <ScrollArea className="h-full min-h-0">
            <div className="flex flex-col gap-4 p-2">
              {subagents.length > 0 ? (
                <section>
                  <h2 className="px-1.5 pb-1 text-3xs font-medium uppercase tracking-wider text-muted-foreground">
                    <T>Subagents</T>
                  </h2>
                  <div className="flex flex-col">
                    {subagents.map((subagent) => (
                      <SubagentRow
                        key={subagent.id}
                        environmentId={environmentId}
                        subagent={subagent}
                        childShellsComplete={childShellsComplete}
                        providers={providers}
                        childThread={
                          subagent.childThreadId === null
                            ? undefined
                            : childThreads.get(subagent.childThreadId)
                        }
                        onOpenThread={(target) =>
                          useRightPanelStore
                            .getState()
                            .openThread(currentThreadRef, target.threadId)
                        }
                      />
                    ))}
                  </div>
                </section>
              ) : null}
              {backgroundTasks.length > 0 ? (
                <section>
                  <h2 className="px-1.5 pb-1 text-3xs font-medium uppercase tracking-wider text-muted-foreground">
                    <T>Background tasks</T>
                  </h2>
                  <div className="flex flex-col">
                    {backgroundTasks.map((task) => (
                      <BackgroundTaskRow
                        key={task.taskId}
                        task={task}
                        modelInfo={backgroundModelInfo}
                        onSelect={(task) => setSelection({ task, ready: false })}
                      />
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}
