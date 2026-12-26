import type { M, Msg } from "gt-react";
import { THREAD_LIFECYCLE_MESSAGES } from "@t3tools/client-runtime/state/thread-lifecycle-result";
import type { AppLanguage } from "./locale";
import legacyEnglish from "./legacyCopy.en.json";
import legacyChinese from "./legacyCopy.zh-CN.json";

export const EN_MESSAGES = {
  ...THREAD_LIFECYCLE_MESSAGES.en,
  ...legacyEnglish,
};

export type MessageKey = keyof typeof EN_MESSAGES;
export type MessageValues = Readonly<Record<string, string | number>>;

export const ZH_CN_MESSAGES = {
  ...THREAD_LIFECYCLE_MESSAGES["zh-CN"],
  ...legacyChinese,
} satisfies Record<MessageKey, string>;

const MESSAGES: Record<AppLanguage, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  "zh-CN": ZH_CN_MESSAGES,
};

export function translate(
  language: AppLanguage,
  key: MessageKey,
  values: MessageValues = {},
): string {
  return MESSAGES[language][key].replaceAll(/\{([^}]+)\}/g, (placeholder, name: string) => {
    const value = values[name];
    return value === undefined ? placeholder : String(value);
  });
}

export type MessageResolver = M;

/** `T` as a constant table holds it: its `label` is still a `msg()` message for `m()` to resolve. */
export type Unresolved<T> = T extends unknown
  ? Omit<T, "label"> & { readonly label: string | Msg }
  : never;

export { mSource as m } from "gt-react";
