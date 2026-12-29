import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  deriveProviderSubagentStatus,
  deriveThreadActivityRun,
} from "@t3tools/client-runtime/state/thread-execution";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { type MessageId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { ArrowLeft, Maximize2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import * as Option from "effect/Option";
import { useTheme } from "~/hooks/useTheme";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentThread } from "~/state/threads";
import {
  useProject,
  useThreadProjection,
  useThreadShell,
  useThreadVisibleTurnItems,
  useThreadTextPlayback,
} from "~/state/entities";
import { cn } from "~/lib/utils";
import { deriveTimelineEntriesFromVisibleTurnItemsWithState } from "~/session-logic";
import type { TimelineEntriesProjection } from "~/session-logic";
import { Button } from "~/components/ui/button";
import { MessagesTimeline } from "~/components/chat/MessagesTimeline";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import type { ExpandedImagePreview as TimelineImagePreview } from "~/components/chat/ExpandedImagePreview";
import type { LegendListRef } from "@legendapp/list/react";
import { resolveSubagentModelInfo, SubagentModelInfo } from "./SubagentModelInfo";

type PanelMode = "sidebar" | "overlay";

export interface SubagentConversationPanelProps {
  threadRef: ScopedThreadRef;
  mode: PanelMode;
  title?: string;
  onBack?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  closing?: boolean | undefined;
  onClosed?: (() => void) | undefined;
  onMaximize?: (() => void) | undefined;
  onOpenThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
  onReadyChange?: ((ready: boolean) => void) | undefined;
}

const EMPTY_ATTACHMENT_URLS = new Map<string, string>();
const EMPTY_TURN_DIFF_SUMMARIES: readonly never[] = [];
const EMPTY_PROVIDER_STATUSES = [] as const;
const EMPTY_SKILLS = [] as const;
const NOOP = () => {};
const NOOP_RUN = (_runId: RunId, _filePath?: string) => {};
const NOOP_REVERT = (_turnCount: number, _messageId: MessageId) => {};
const NOOP_IMAGE = (_preview: TimelineImagePreview) => {};

function isActiveRun(status: string | undefined): boolean {
  return status === "preparing" || status === "starting" || status === "running";
}

// 原生子代理没有应用回合。即使恢复了历史记录，也不能借用已完成回合的身份和时间。
export function subagentTimelineActivity(projection: OrchestrationV2ThreadProjection | null) {
  const activityRun = projection === null ? null : deriveThreadActivityRun(projection);
  const native = projection === null ? null : deriveProviderSubagentStatus(projection);
  const runlessWorkActive = native !== null && isOrchestrationV2WorkActive(native.status);
  const running = isActiveRun(activityRun?.status);
  return {
    isWorking: running || runlessWorkActive,
    activeTurnStartedAt: runlessWorkActive ? native.startedAt : (activityRun?.startedAt ?? null),
    latestRun: runlessWorkActive ? null : activityRun,
    runningRunId: running ? (activityRun?.runId ?? null) : null,
    runlessWorkActive,
  };
}

function ThreadPanelHeader({
  title,
  onBack,
  onClose,
  onMaximize,
  modelInfo,
}: Pick<SubagentConversationPanelProps, "title" | "onBack" | "onClose" | "onMaximize"> & {
  modelInfo: ReturnType<typeof resolveSubagentModelInfo>;
}) {
  const gt = useGT();
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/70 px-2">
      {onBack ? (
        <Button variant="ghost" size="icon-xs" aria-label={gt`Back to agents`} onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden />
        </Button>
      ) : null}
      <h2 className="min-w-0 flex-1 truncate px-1 text-xs font-semibold text-foreground">
        {title ?? gt`Subagent`}
      </h2>
      <SubagentModelInfo
        info={modelInfo}
        className="max-w-2/3 text-right text-3xs text-muted-foreground"
      />
      {onMaximize ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Open subagent conversation`}
          onClick={onMaximize}
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </Button>
      ) : null}
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Close subagent conversation`}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

export function SubagentConversationPanel({
  threadRef,
  mode,
  title,
  onBack,
  onClose,
  closing = false,
  onClosed,
  onMaximize,
  onOpenThread,
  onReadyChange,
}: SubagentConversationPanelProps) {
  const gt = useGT();
  const messages = useMessages();
  const shell = useThreadShell(threadRef);
  const detail = useThreadProjection(threadRef);
  const projection = detail?.projection ?? null;
  const threadState = useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const visibleTurnItems = useThreadVisibleTurnItems(threadRef);
  const textPlayback = useThreadTextPlayback(threadRef);
  const parentThreadRef = (() => {
    const parentThreadId =
      shell?.lineage.relationshipToParent === "subagent" ? shell.lineage.parentThreadId : null;
    return parentThreadId === null ? null : scopeThreadRef(threadRef.environmentId, parentThreadId);
  })();
  const parentShell = useThreadShell(parentThreadRef);
  const parentProjection = useThreadProjection(parentThreadRef)?.projection ?? null;
  const project = useProject(
    shell === null ? null : scopeProjectRef(threadRef.environmentId, shell.projectId),
  );
  const providersByEnvironment = useEnvironmentProviders();
  const { resolvedTheme } = useTheme();
  const environmentSettings = useEnvironmentSettings(threadRef.environmentId);
  // The conversation structure is a project-scoped key, so the environment
  // values alone would leave a project that opted in showing the default
  // layout inside the very same session as its parent thread.
  const projectSettings = (() =>
    resolveProjectSettings(environmentSettings, project?.id ?? null, project).settings)();
  const settings = (() => ({ ...environmentSettings, ...projectSettings }))();
  const listRef = useRef<LegendListRef | null>(null);
  const timelineViewportRef = useRef<HTMLDivElement | null>(null);
  const timelineProjection = ((): TimelineEntriesProjection =>
    deriveTimelineEntriesFromVisibleTurnItemsWithState({
      visibleTurnItems,
      optimisticMessages: [],
      anchoredMessages: [],
      attachmentUrlById: EMPTY_ATTACHMENT_URLS,
      ...(projection === null
        ? {}
        : {
            attempts: projection.attempts,
            nodes: projection.nodes,
            plans: projection.plans,
          }),
    }))();
  const activity = subagentTimelineActivity(projection);
  const providerStatuses =
    providersByEnvironment.get(threadRef.environmentId) ?? EMPTY_PROVIDER_STATUSES;
  const subagent = parentProjection?.subagents.find(
    (candidate) => candidate.childThreadId === threadRef.threadId,
  );
  const modelInfo = resolveSubagentModelInfo({
    modelSelection: shell?.modelSelection,
    subagent,
    providers: providerStatuses,
  });
  const workspaceRoot = shell?.worktreePath ?? project?.workspaceRoot ?? undefined;
  const threadTitle = title ?? shell?.title ?? "Subagent";
  const routeKey = scopedThreadKey(threadRef);
  const [readyThreadKey, setReadyThreadKey] = useState<string | null>(null);
  const [layoutThreadKey, setLayoutThreadKey] = useState<string | null>(null);
  const onTimelineInitialLayout = () => setLayoutThreadKey(routeKey);
  // Reader navigation leaves live follow; reaching the end again after a
  // downward move re-arms it, like the main chat (keyed so a new thread follows).
  const [detachedFollowKey, setDetachedFollowKey] = useState<string | null>(null);
  const movedTowardEndRef = useRef(false);
  const onTimelineManualNavigation = () => {
    movedTowardEndRef.current = false;
    setDetachedFollowKey(routeKey);
  };
  const onTimelineIsAtEndChange = useStableCallback((isAtEnd: boolean) => {
    // The virtualizer can report an estimated end while the reader is above
    // it; only a real downward move to the edge re-arms follow.
    if (!isAtEnd || !movedTowardEndRef.current) return;
    movedTowardEndRef.current = false;
    setDetachedFollowKey(null);
  });
  const detached = detachedFollowKey === routeKey;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks scroll direction on the timeline scroller while follow is detached
  useLayoutEffect(() => {
    const scroller = listRef.current?.getScrollableNode();
    if (!detached || !scroller) return;
    let lastTop = scroller.scrollTop;
    const onScroll = (event: Event) => {
      if (event.target !== scroller) return;
      if (scroller.scrollTop > lastTop) movedTowardEndRef.current = true;
      else if (scroller.scrollTop < lastTop) movedTowardEndRef.current = false;
      lastTop = scroller.scrollTop;
    };
    // Capture before the list publishes its end state, excluding nested scrollers.
    scroller.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => scroller.removeEventListener("scroll", onScroll, true);
  }, [detached]);
  const loadError = Option.getOrNull(threadState.error);
  const unavailableMessage =
    loadError !== null
      ? threadErrorText(loadError, messages)
      : threadState.status === "deleted"
        ? "This conversation is no longer available."
        : null;
  const ready = readyThreadKey === routeKey || unavailableMessage !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the pane hidden until the timeline viewport has painted its rows, observing DOM mutations and size
  useLayoutEffect(() => {
    if (ready || layoutThreadKey !== routeKey) return;
    const viewport = timelineViewportRef.current;
    if (viewport === null) return;

    // Legend's onLoad precedes the React commit that removes its opacity gate.
    // Keep the pane hidden until the visible rows and their code have committed.
    let frame: number | null = null;
    let previousGeometry: string | null = null;
    let disposed = false;
    const contentIsVisible = () => {
      const bounds = viewport.getBoundingClientRect();
      if (bounds.height <= 0 || bounds.width <= 0) return false;
      const intersectsViewport = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom;
      };
      if (viewport.querySelector('[data-timeline-empty="true"]') !== null) {
        if (threadState.status !== "live") return false;
      } else {
        const rows = [...viewport.querySelectorAll<HTMLElement>("[data-timeline-root]")].filter(
          intersectsViewport,
        );
        if (rows.length === 0) return false;
        for (const row of rows) {
          for (
            let element: HTMLElement | null = row;
            element !== null && element !== viewport;
            element = element.parentElement
          ) {
            if (element.style.opacity === "0" || element.hidden) return false;
          }
          if (
            [...row.querySelectorAll<HTMLElement>("[data-markdown-code-pending]")].some(
              intersectsViewport,
            )
          )
            return false;
        }
      }
      return true;
    };
    const settleContent = () => {
      frame = null;
      if (disposed) return;
      if (!contentIsVisible()) {
        previousGeometry = null;
        return;
      }
      const scroller = listRef.current?.getScrollableNode() ?? viewport;
      const bounds = viewport.getBoundingClientRect();
      // A newly highlighted block can resize the list and move its end pin.
      const geometry = `${scroller.scrollTop}:${scroller.scrollHeight}:${bounds.width}:${bounds.height}`;
      if (geometry === previousGeometry) {
        disposed = true;
        observer.disconnect();
        stopObservingResize();
        setReadyThreadKey(routeKey);
      } else {
        previousGeometry = geometry;
        frame = requestAnimationFrame(settleContent);
      }
    };
    const scheduleContentCheck = () => {
      if (!disposed && frame === null) frame = requestAnimationFrame(settleContent);
    };
    const observer = new MutationObserver(scheduleContentCheck);
    observer.observe(viewport, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "hidden", "data-markdown-code-pending", "data-timeline-empty"],
    });
    const stopObservingResize = observeResize(viewport, scheduleContentCheck);
    scheduleContentCheck();
    return () => {
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      stopObservingResize();
    };
  }, [layoutThreadKey, ready, routeKey, threadState.status]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports pane readiness to the parent shell after layout
  useLayoutEffect(() => {
    onReadyChange?.(ready);
  }, [onReadyChange, ready]);
  const PanelSurface = mode === "overlay" ? ComposerSurface.Shell : "div";
  const parentThreadLink =
    parentThreadRef === null
      ? null
      : {
          threadId: parentThreadRef.threadId,
          title: parentShell?.title ?? gt`Parent conversation`,
          ...(onOpenThread ? { open: () => onOpenThread(parentThreadRef) } : {}),
        };
  const onOpenNestedThread = (childThreadId: ThreadId) => {
    onOpenThread?.(scopeThreadRef(threadRef.environmentId, childThreadId));
  };

  return (
    <PanelSurface
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
        mode === "overlay"
          ? "rounded-xl shadow-composer dark:shadow-none before:rounded-xl"
          : "bg-background",
      )}
      data-subagent-conversation-panel={mode}
      data-subagent-panel-ready={ready ? "true" : "false"}
      data-subagent-panel-closing={closing ? "true" : "false"}
      aria-hidden={!ready || closing}
      inert={!ready || closing}
    >
      <div
        data-subagent-overlay-content={mode === "overlay" ? "" : undefined}
        className="relative z-10 flex min-h-0 flex-1 flex-col"
        onAnimationEnd={(event) => {
          if (closing && event.animationName === "subagent-conversation-exit") {
            onClosed?.();
          }
        }}
      >
        <ThreadPanelHeader
          title={threadTitle}
          onBack={onBack}
          onClose={onClose}
          onMaximize={onMaximize}
          modelInfo={modelInfo}
        />
        <div ref={timelineViewportRef} className="min-h-0 flex-1">
          {unavailableMessage !== null && projection === null ? (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              {unavailableMessage}
            </p>
          ) : projection !== null ? (
            <MessagesTimeline
              key={routeKey}
              textPlayback={textPlayback}
              onInitialLayout={onTimelineInitialLayout}
              {...activity}
              conversationStructure={settings.conversationStructure}
              smoothStreaming={
                settings.responseStreamingMode === "smooth" &&
                settings.conversationStructure === "restructured"
              }
              smoothOutputMode={settings.smoothOutputMode}
              smoothOutputLineMode={settings.smoothOutputLineMode}
              smoothMarkdownPreload={settings.smoothMarkdownPreload}
              smoothTextFadeDurationMs={settings.smoothTextFadeDurationMs}
              smoothTextYieldDurationMs={settings.smoothTextYieldDurationMs}
              footnotesAutoCollapse={settings.footnotesAutoCollapse}
              conversationStructureIdleLabel={settings.conversationStructureIdleLabel}
              conversationStructureThinkingLabel={settings.conversationStructureThinkingLabel}
              listRef={listRef}
              timelineEntries={timelineProjection.entries}
              turnDiffSummaries={EMPTY_TURN_DIFF_SUMMARIES}
              routeThreadKey={routeKey}
              displayThreadKey={routeKey}
              onOpenTurnDiff={NOOP_RUN}
              onOpenThread={onOpenNestedThread}
              parentThreadLink={parentThreadLink}
              onForkFromRun={async () => {}}
              supportsConversationRollback={false}
              onRevertToTurnCount={NOOP_REVERT}
              isRevertingCheckpoint={false}
              onImageExpand={NOOP_IMAGE}
              activeThreadEnvironmentId={threadRef.environmentId}
              markdownCwd={workspaceRoot}
              resolvedTheme={resolvedTheme}
              timestampFormat={settings.timestampFormat}
              workspaceRoot={workspaceRoot}
              skills={EMPTY_SKILLS}
              runs={projection?.runs ?? []}
              anchorMessageId={null}
              onAnchorReady={NOOP}
              onAnchorSizeChanged={NOOP}
              contentInsetEndAdjustment={0}
              onIsAtEndChange={onTimelineIsAtEndChange}
              liveFollowEnabled={!detached}
              onManualNavigation={onTimelineManualNavigation}
              hideEmptyPlaceholder={false}
              emptyPlaceholderInset={0}
              topFadeEnabled={false}
            />
          ) : null}
        </div>
      </div>
    </PanelSurface>
  );
}
