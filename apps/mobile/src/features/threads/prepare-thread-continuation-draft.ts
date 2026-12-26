import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  formatComposerContextReference,
  threadContextRecord,
} from "@t3tools/shared/composerContextReferences";

import {
  createNewTaskDraft,
  insertComposerDraftContext,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";

export interface ThreadContinuationDraftInput {
  readonly sourceThread: ScopedThreadRef;
  readonly sourceTitle: string;
  readonly project: ScopedProjectRef;
  readonly canContinue: () => boolean;
}

export async function prepareThreadContinuationDraft(
  input: ThreadContinuationDraftInput,
): Promise<string | null> {
  if (input.sourceThread.environmentId !== input.project.environmentId || !input.canContinue()) {
    return null;
  }
  await waitForComposerDraftsLoaded();
  if (!input.canContinue()) return null;
  const record = threadContextRecord(input.sourceThread, input.sourceTitle);
  const draftId = createNewTaskDraft(input.project);
  insertComposerDraftContext(draftId, {
    text: formatComposerContextReference(record),
    context: { version: 1, records: [record] },
  });
  return draftId;
}
