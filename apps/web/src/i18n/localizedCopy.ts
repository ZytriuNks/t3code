import { useLocale, useMessages, type Msg } from "gt-react";

import { isLegacyCopyLocale, resolveAppLanguage } from "./locale";
import { translate, type MessageKey, type MessageValues } from "./messages";

type LocalizedMessage = string | Msg;

/**
 * English and Simplified Chinese keep the fork's legacy copy; every other locale resolves the
 * upstream GT message, so those translations stay in the GT catalogs instead of legacyCopy.
 */
export function useLocalizedCopy(): (
  key: MessageKey,
  message: LocalizedMessage,
  values?: MessageValues,
) => string {
  const locale = useLocale();
  const m = useMessages();
  return (key, message, values) =>
    isLegacyCopyLocale(locale)
      ? translate(resolveAppLanguage(locale, null), key, values)
      : m(message, values);
}
