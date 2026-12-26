import type { OrchestrationV2AppThreadLineage } from "@t3tools/contracts/orchestrationV2";

export function isIndependentThread(thread: {
  readonly lineage: OrchestrationV2AppThreadLineage;
}): boolean {
  return thread.lineage.relationshipToParent !== "subagent";
}
