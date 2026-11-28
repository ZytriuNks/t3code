import type { ConnectionStatusCopy } from "@t3tools/client-runtime/connection";
import { GTProvider } from "gt-react";
import { createContext, type ReactNode, useContext, useSyncExternalStore } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { resolveAppLanguage, type AppLanguage } from "./locale";
import { translate, type MessageKey, type MessageValues } from "./messages";
import { getFormattingLocale, getI18nSnapshot, persistGTLocale, subscribeI18n } from "./runtime";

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

const reloadToSetting = (state: { readonly locale: string }) => persistGTLocale(state.locale);

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const { locale, translations } = useSyncExternalStore(
    subscribeI18n,
    getI18nSnapshot,
    getI18nSnapshot,
  );
  const preference = useClientSettings((settings) => settings.language);
  const language = resolveAppLanguage(locale, null);
  const t = (key: MessageKey, values?: MessageValues) => translate(language, key, values);
  return (
    <GTProvider locale={locale} translations={translations} _reload={reloadToSetting}>
      <I18nContext value={{ language, preference, t }}>{children}</I18nContext>
    </GTProvider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useConnectionStatusCopy(): ConnectionStatusCopy {
  const { t } = useI18n();
  return (() => ({
    available: t("connection.available"),
    offline: t("connection.offline"),
    connecting: t("connection.connecting"),
    reconnecting: t("connection.reconnecting"),
    reconnectingWithReason: (reason) => t("connection.reconnectingWithReason", { reason }),
    connected: t("connection.connected"),
    connectionFailed: t("connection.failed"),
    connectionFailedWithReason: (reason) => t("connection.failedWithReason", { reason }),
    reconnectingTitle: t("connection.reconnectingTitle"),
  }))();
}
