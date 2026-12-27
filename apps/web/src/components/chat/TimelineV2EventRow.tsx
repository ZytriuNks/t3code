import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  subagentGroupSummary,
  summarizeSubagentStatuses,
} from "@t3tools/client-runtime/state/subagent-display";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { use, useState } from "react";
import { environmentThreadDetails } from "../../state/threads";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { AgentElapsed } from "./AgentElapsed";
import { WorkLogBlock } from "./WorkLog";
import { EnvironmentSubagentAvatar, V2LifecycleRow } from "./V2LifecycleRow";
import { FeedbackRequestCard } from "./FeedbackRequestCard";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

function SubagentGroup({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const groupId = `subagent-group:${row.id}`;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(groupId),
  );
  const live = useAtomValue(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const agents = row.subagents!.flatMap(({ item }) => {
    if (item.type !== "subagent") return [];
    const agent = live?.find((a) => a.id === item.subagentId);
    return [
      {
        item,
        status: agent?.status ?? item.status,
        startedAt: agent?.startedAt ?? item.startedAt,
        completedAt: agent?.completedAt ?? item.completedAt,
      },
    ];
  });
  const count = agents.length;
  const label = gt`${plural({ count }, { one: part`${{ count }} subagent`, other: part`${{ count }} subagents` })}`;
  const summary = subagentGroupSummary(agents, m);
  const status = summarizeSubagentStatuses(
    agents.map((agent) => agent.status),
    m,
  );
  const starts = agents
    .flatMap(({ startedAt }) => (startedAt ? [DateTime.formatIso(startedAt)] : []))
    .sort();
  const ends = agents
    .flatMap(({ completedAt }) => (completedAt ? [DateTime.formatIso(completedAt)] : []))
    .sort();
  const toggle = (open: boolean) => {
    ctx.onToggleWorkEntry(row.id, true);
    if (open) ctx.workGroupViewState.expandedEntries.add(groupId);
    else ctx.workGroupViewState.expandedEntries.delete(groupId);
    setExpanded(open);
  };
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <Collapsible open={expanded} onOpenChange={toggle} data-subagent-group>
        <CollapsibleTrigger
          aria-label={label}
          aria-description={status}
          className="flex w-full min-w-0 items-center gap-2.5 py-2 pr-3.25 text-left text-xs"
        >
          <span className="flex shrink-0 items-center -space-x-1.5" aria-hidden>
            {agents.slice(0, 3).map(({ item }) => (
              <EnvironmentSubagentAvatar
                key={item.id}
                environmentId={ctx.activeThreadEnvironmentId}
                providerInstanceId={item.providerInstanceId}
                driver={item.driver}
                remote={item.remoteChild}
              />
            ))}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{label}</span>
            <span className="block truncate text-3xs text-muted-foreground">{status}</span>
          </span>
          <AgentElapsed
            agent={{
              status: summary.active ? "running" : "completed",
              startedAt: starts[0] ?? null,
              completedAt: !summary.active && ends.length === count ? ends.at(-1)! : null,
            }}
          />
          {expanded ? (
            <ChevronUpIcon className="size-3.5" />
          ) : (
            <ChevronDownIcon className="size-3.5" />
          )}
        </CollapsibleTrigger>
        <CollapsiblePanel animate={false}>
          {expanded
            ? agents.map(({ item }) => (
                <V2LifecycleRow
                  key={item.id}
                  environmentId={ctx.activeThreadEnvironmentId}
                  item={item}
                  runs={ctx.runs}
                  onOpenThread={ctx.onOpenThread}
                />
              ))
            : null}
        </CollapsiblePanel>
      </Collapsible>
    </WorkLogBlock>
  );
}

export function V2EventTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "event" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { item, visibility } = row.projectedItem;
  const retryRunId =
    visibility === "local" &&
    item.type === "run_interrupt_result" &&
    item.runId !== null &&
    ctx.retryableWorkspacePreparationRunIds.has(item.runId)
      ? item.runId
      : null;
  if (item.type === "subagent") {
    const disclosure = row.agentDisclosure;
    // The live list owns its overflow button. Never hide a failure or request behind a second toggle.
    if (
      !disclosure &&
      row.subagents &&
      row.subagents.length > 1 &&
      row.subagents.every(
        ({ item: child }) =>
          child.type === "subagent" &&
          child.status !== "failed" &&
          child.status !== "waiting" &&
          !(child.childThreadId && ctx.subagentRequests?.has(child.childThreadId)),
      )
    ) {
      return <SubagentGroup key={`${ctx.routeThreadKey}:${row.id}`} row={row} />;
    }
    const Chevron = disclosure?.expanded ? ChevronUpIcon : ChevronDownIcon;
    return (
      <WorkLogBlock continues={row.continuesWorkLog}>
        {(row.subagents ?? [row.projectedItem]).map(({ item: child }) => (
          <V2LifecycleRow
            key={child.id}
            environmentId={ctx.activeThreadEnvironmentId}
            item={child}
            runs={ctx.runs}
            onOpenThread={ctx.onOpenThread}
          />
        ))}
        {disclosure ? (
          <button
            type="button"
            aria-expanded={disclosure.expanded}
            data-scroll-anchor-ignore
            onClick={() => ctx.onToggleWorkGroup(disclosure.groupId, row.id)}
            className="ms-7 flex min-h-6 cursor-pointer select-none items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {disclosure.expanded ? gt`Show less` : gt`Show ${{ count: disclosure.count }} more`}
            <Chevron aria-hidden className="size-3.5 shrink-0" />
          </button>
        ) : null}
      </WorkLogBlock>
    );
  }
  if (item.type === "secret_request") {
    return (
      <SecretRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "feedback_request") {
    return (
      <FeedbackRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "handoff_request") {
    return (
      <HandoffRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  if (item.type === "link_request") {
    return (
      <LinkRequestCard
        environmentId={ctx.activeThreadEnvironmentId}
        item={item}
        visibility={visibility}
      />
    );
  }
  const lifecycleRow = (
    <V2LifecycleRow
      environmentId={ctx.activeThreadEnvironmentId}
      item={item}
      resourceSummary={row.resourceSummary}
      stoppedBy={row.stoppedBy}
      runs={ctx.runs}
      onOpenThread={ctx.onOpenThread}
      onRetryWorkspacePreparation={
        retryRunId === null ? undefined : () => ctx.onRetryWorkspacePreparation?.(retryRunId)
      }
    />
  );
  return item.type === "run_interrupt_result" ? (
    <WorkLogBlock continues={row.continuesWorkLog}>{lifecycleRow}</WorkLogBlock>
  ) : (
    lifecycleRow
  );
}
