import type {
  ConversationStructure,
  SmoothOutputMode,
  SmoothOutputLineMode,
} from "@t3tools/contracts/settings";
import type { ThreadTextPlaybackState } from "@t3tools/client-runtime/state/threads";
import type { AppLanguage } from "../../i18n/locale";
import type { ProviderMentionSkill } from "@t3tools/client-runtime/providerSkills";
import type { ToolCallDiffTarget } from "../../diffPanelStore";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";

import {
  type RuntimeRequestId,
  type EnvironmentId,
  type MessageId,
  type RunAttemptId,
  type RunId,
  type TurnItemId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { ResponseContextRecord } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import type { WorktreeSetupSnapshot } from "@t3tools/contracts/worktreeSetup";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { CommandOutputView } from "@t3tools/client-runtime/state/command-output";
import type { WorkflowOpening } from "@t3tools/client-runtime/state/subagentRuntime";
import { createContext, type MouseEvent, type ReactNode } from "react";
import { type LegendListRef } from "@legendapp/list/react";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import type { PendingApproval, TimelineEntry } from "../../session-logic";
import { type ChatFileAttachment } from "../../types";
import { type ExpandedImageItem, ExpandedImagePreview } from "./ExpandedImagePreview";
import { type AssistantCitationTarget } from "./AssistantCitationSource";
import {
  type MessagesTimelineRow,
  type TimelineLatestRun,
  type WorkGroupScrollAnchor,
} from "./MessagesTimeline.logic";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import type { TurnItemDetailSource } from "../../state/queries";
import { type HandoffTimelineRun } from "./V2LifecycleRow";

/**
 * Where an expanded row reads an item's detail and a command's output. The owner's rows read them
 * from the environment; the guest page reads them through its own routes.
 */
export interface TurnItemSource {
  readonly detail: TurnItemDetailSource;
  /** Unset where output does not stream: a command row then shows the output its detail holds. */
  readonly commandOutput?: (target: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Atom.Atom<AsyncResult.AsyncResult<CommandOutputView, unknown>>;
}

export interface TimelineRowSharedState {
  conversationStructure: ConversationStructure | undefined;
  smoothStreaming: boolean;
  smoothOutputMode: SmoothOutputMode;
  smoothOutputLineMode: SmoothOutputLineMode;
  smoothMarkdownPreload: boolean;
  smoothTextFadeDurationMs: number;
  smoothTextYieldDurationMs: number;
  /** Whether the timeline is following the live end; expanding a row keeps it there. */
  liveFollowEnabled: boolean;
  statusEntranceIdentity: string;
  statusEntranceEnabled: boolean;
  claimStatusEntrance: (identity: string) => boolean;
  tailMessageId: MessageId | null;
  registerTailAnchor: (element: HTMLElement) => () => void;
  footnotesAutoCollapse: boolean;
  textPlayback: ThreadTextPlaybackState | null;
  mountedText: ReadonlyMap<string, string>;
  mountedPlaybackSurfaces: Set<string>;
  committedPlaybackEntries: React.RefObject<{
    navigation: ReadonlyMap<string, string>;
    entries: ReadonlyArray<TimelineEntry>;
  } | null>;
  claimInitialSmoothText: (entryId: string, createdAt: string) => boolean;
  pendingApprovals: ReadonlyMap<RuntimeRequestId, PendingApproval>;
  respondingRequestIds: ReadonlyArray<RuntimeRequestId>;
  canOperateThread: boolean;
  onRespondToApproval:
    | ((requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => Promise<unknown>)
    | undefined;
  onCiteAssistantText: ((citation: AssistantCitation) => boolean) | undefined;
  onAskAssistantTextInSideChat: ((citation: AssistantCitation) => boolean) | undefined;
  citationRequest: AssistantCitationTarget | null;
  /** Absent hides "Reply", as in the guest view. */
  onReplyToResponse: ((response: ResponseContextRecord) => boolean) | undefined;
  listRef: React.RefObject<LegendListRef | null>;
  timestampFormat: TimestampFormat;
  language: AppLanguage;
  routeThreadKey: string;
  threadRef: ScopedThreadRef | null;
  readAloudEnabled: boolean;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  workspaceRoot: string | undefined;
  /** Bare commands on this host run in cmd or PowerShell. */
  windowsHost?: boolean;
  /** The host's `windowsDrivePaths` capability; on `false` a prose `C:\x` is read aloud as written. */
  windowsDrivePaths?: boolean | undefined;
  skills: ReadonlyArray<ProviderMentionSkill>;
  runs: ReadonlyArray<HandoffTimelineRun>;
  activeThreadEnvironmentId: EnvironmentId;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate: (template: CodexArtifactTemplate) => void;
  onSendAppMessage: ((text: string) => Promise<void>) | undefined;
  onAppFullscreenChange: (rowId: string, fullscreen: boolean) => void;
  onRunShellCommand: ((command: string) => void) | undefined;
  findActive: boolean;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  displayThreadKey?: string;
  onOpenTurnDiff?: ((runId: RunId, filePath?: string) => void) | undefined;
  onOpenToolDiff: ((target: ToolCallDiffTarget) => void) | undefined;
  /**
   * Draws a published HTML visual. Unset, the row loads it from the environment; the guest page
   * loads it through its own route.
   */
  renderHtmlRender: ((row: Extract<TimelineRow, { kind: "html-render" }>) => ReactNode) | undefined;
  /** Unset, expanded rows read detail and command output from the environment. */
  turnItemSource: TurnItemSource | undefined;
  subagentRequests?: ReadonlyMap<ThreadId, "approval" | "user_input"> | undefined;
  onOpenThread: (
    threadId: OrchestrationV2TurnItem["threadId"],
    environmentId?: EnvironmentId,
    /** How the click asked to open a subagent or side chat; a plain click when absent. */
    intent?: SideThreadOpenIntent,
  ) => void;
  workflowOpening: WorkflowOpening | null;
  /** Absent hides "Fork from this response", as in the guest view. */
  onForkFromRun:
    | ((input: { readonly sourceThreadId: ThreadId; readonly runId: RunId }) => Promise<void>)
    | undefined;
  onToggleTurnFold: (runId: RunId) => void;
  onToggleAttemptFold: (attemptId: RunAttemptId) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
  onFileDownload: (attachment: ChatFileAttachment) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
  onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
  onToggleWorkEntry: (anchorKey: string, collapsed: boolean, entryId?: string) => void;
  onWorkEntryContentReady?: (anchorKey: string, entryId: string) => void;
  onCancelWorktreeSetup: (() => void) | null;
  retryableWorkspacePreparationRunIds: ReadonlySet<RunId>;
  onRetryWorkspacePreparation: ((runId: RunId) => void) | null;
  onWorktreeSetupWorkLocally: (() => void) | null;
  onOpenWorktreeSetupTerminal: ((terminalId: string) => void) | null;
  workGroupViewState: WorkGroupViewState;
}

export interface TimelineRowActivityState {
  isWorking: boolean;
  isCompacting: boolean;
  isRevertingCheckpoint: boolean;
  awaitingUser: boolean;
  isPreparingWorktree: boolean;
  providerStartingLabel: string | null;
  providerStarting: NonNullable<ThreadRunSummary["providerStarting"]> | null;
  latestRunId: RunId | null;
  latestRunStatus: TimelineLatestRun["status"] | null;
  /**
   * Wording for the restructured gap between a finished tool and the response.
   * It lives here because the row renderer is deliberately closure-free, and
   * only a label change should repaint the live label, not every timeline row.
   */
  conversationStructureIdleLabel: string;
  /** Text shown while the agent is thinking before any tool runs. */
  conversationStructureThinkingLabel: string;
  /**
   * A worktree setup whose script is still running after the agent took
   * over. The working header shows it as a chip with a popover; the stage
   * list itself has already left the timeline.
   */
  backgroundWorktreeSetup: WorktreeSetupSnapshot | null;
  liveAnswerPreview: string | null;
}

export const TimelineRowCtx = createContext<TimelineRowSharedState>(null!);

export const TimelineRowActivityCtx = createContext<TimelineRowActivityState>(null!);

export interface WorkGroupViewState {
  scrollPositions: Map<string, WorkGroupScrollAnchor>;
  expandedEntries: Set<string>;
}

/** One image the group's agent viewed; `item` is null until its URL resolves. */
export interface WorkGroupViewedImage {
  readonly path: string;
  readonly item: ExpandedImageItem | null;
}

export const WorkGroupViewCtx = createContext<{
  state: WorkGroupViewState;
  viewedImages: ReadonlyArray<WorkGroupViewedImage>;
  onToggleEntry: (collapsed: boolean, entryId: string) => void;
  onContentReady?: ((entryId: string) => void) | undefined;
} | null>(null);

export type TimelineWorkEntry = Extract<
  MessagesTimelineRow,
  { kind: "work" }
>["groupedEntries"][number];

export type TimelineRow = MessagesTimelineRow;

export const TimelineRowDataCtx = createContext<ReadonlyMap<string, MessagesTimelineRow>>(null!);
