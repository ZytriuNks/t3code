import type { ConnectionStatusCopy } from "@t3tools/client-runtime/connection";
import { GTProvider, useLocale } from "gt-react";
import { createContext, type ReactNode, useContext, useSyncExternalStore } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { resolveAppLanguage, type AppLanguage } from "./locale";
import { translate, type MessageKey, type MessageValues } from "./messages";
import { getFormattingLocale, subscribeI18n } from "./runtime";

export interface I18nContextValue {
  readonly language: AppLanguage;
  readonly preference: string;
  readonly t: (key: MessageKey, values?: MessageValues) => string;
}

const I18nContext = createContext<I18nContextValue>({
  language: "en",
  preference: "system",
  t: (key, values) => translate("en", key, values),
});

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  return (
    <GTProvider>
      <LegacyMessages>{children}</LegacyMessages>
    </GTProvider>
  );
}

function LegacyMessages({ children }: { readonly children: ReactNode }) {
  const locale = useLocale();
  // GT loads each catalog itself; the runtime has it cached before it names the locale here.
  const preference = useClientSettings((settings) => settings.language);
  const language = resolveAppLanguage(locale, null);
  const t = (key: MessageKey, values?: MessageValues) => translate(language, key, values);
  return (
    <>
      <I18nContext value={{ language, preference, t }}>{children}</I18nContext>
    </>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useConnectionStatusCopy(): ConnectionStatusCopy {
  const { t } = useI18n();
  return {
    available: t("connection.available"),
    offline: t("connection.offline"),
    connecting: t("connection.connecting"),
    reconnecting: t("connection.reconnecting"),
    reconnectingWithReason: (reason: string) => t("connection.reconnectingWithReason", { reason }),
    connected: t("connection.connected"),
    connectionFailed: t("connection.failed"),
    connectionFailedWithReason: (reason: string) => t("connection.failedWithReason", { reason }),
    reconnectingTitle: t("connection.reconnectingTitle"),
  };
}
