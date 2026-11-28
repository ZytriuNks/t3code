import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { CHAT_TIMELINE_ANCHOR_OFFSET } from "./timelineScrollAnchoring";
import { createTimelineSendMotion } from "./timelineSendMotion";

interface SendMotionList {
  getScrollableNode(): HTMLElement | null;
  getState(): {
    indexByKey(key: string): number | undefined;
    elementAtIndex(index: number): HTMLElement | null | undefined;
  };
  scrollToIndex(options: {
    index: number;
    animated: boolean;
    viewPosition: number;
    viewOffset: number;
  }): unknown;
}

/** ChatView owns positioning; the content ref only identifies the live sent row. */
export function useChatTimelineSendMotion({
  listRef,
  onPosition,
}: {
  listRef: RefObject<SendMotionList | null>;
  onPosition(messageId: string, anchorIndex: number): () => void;
}) {
  const onPositionRef = useRef(onPosition);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the ref read by the layout observer at the latest onPosition callback
  useLayoutEffect(() => {
    onPositionRef.current = onPosition;
  });
  const [motion] = useState(createTimelineSendMotion);
  const positionAtIndex = (messageId: string, anchorIndex: number) => {
    if (!motion.isPending(messageId))
      return motion.position(
        messageId,
        () => {},
        () => {},
      );
    const list = listRef.current;
    if (!list) return false;
    const onSettled = onPositionRef.current(messageId, anchorIndex);
    return motion.position(
      messageId,
      () => {
        const viewport = list.getScrollableNode();
        const row = list.getState().elementAtIndex(anchorIndex);
        if (viewport && row) {
          const offset = Math.max(
            0,
            Math.min(
              viewport.scrollTop +
                row.getBoundingClientRect().top -
                viewport.getBoundingClientRect().top -
                CHAT_TIMELINE_ANCHOR_OFFSET,
              viewport.scrollHeight - viewport.clientHeight,
            ),
          );
          if (Math.abs(offset - viewport.scrollTop) <= 1) return;
        }
        return list.scrollToIndex({
          index: anchorIndex,
          animated: false,
          viewPosition: 0,
          viewOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
        });
      },
      onSettled,
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the send-motion target layout observer and unsubscribes on cleanup
  useLayoutEffect(
    () =>
      motion.observeTargetLayout((messageId, element) => {
        const rowId = element.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
        const anchorIndex =
          rowId === undefined ? undefined : listRef.current?.getState().indexByKey(rowId);
        if (anchorIndex === undefined || anchorIndex < 0) {
          motion.cancel();
          return;
        }
        positionAtIndex(messageId, anchorIndex);
      }),
    [listRef, motion, positionAtIndex],
  );
  return { motion, positionAtIndex };
}
