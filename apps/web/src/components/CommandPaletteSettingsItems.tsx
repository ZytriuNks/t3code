import { useLocation, useNavigate } from "@tanstack/react-router";
import { mFallback, useGT, useMessages } from "gt-react";
import { SettingsIcon } from "lucide-react";

import { useLegacySidebarEnabled } from "../hooks/useSettings";
import { useI18n } from "../i18n/I18nProvider";
import { EN_MESSAGES, type MessageKey } from "../i18n/messages";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";
import {
  settingsForThisPlatform,
  settingsSearchItemTitle,
  settingsSearchItemTargetId,
  settingsSectionLabel,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
} from "./settings/settingsSearch";
import { useAvailableSettingsSearchItems } from "./settings/useAvailableSettingsSearchItems";

const NO_SETTINGS_ITEMS: ReadonlyArray<CommandPaletteActionItem> = [];

/**
 * Every setting as a palette row, so settings get the palette's word starts and typo
 * tolerance. Its own hook so the compiler keeps the rows across keystrokes. Only a search
 * lists settings, so opening the palette does not translate them.
 */
export function useCommandPaletteSettingsItems(
  searching: boolean,
): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const messages = useMessages();
  const { language, t } = useI18n();
  const legacySidebarEnabled = useLegacySidebarEnabled();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const availableSettingsSearchItems = useAvailableSettingsSearchItems();
  if (!searching) return NO_SETTINGS_ITEMS;
  return settingsForThisPlatform(availableSettingsSearchItems).map((item) => {
    const keywordsKey = `settings.search.item.${item.id}.keywords`;
    const useForkCopy = language === "zh-CN";
    const title = useForkCopy ? settingsSearchItemTitle(item, t) : messages(item.title);
    const section = useForkCopy
      ? settingsSectionLabel(item.to, t)
      : messages(SETTINGS_SECTION_LABELS[item.to]);
    return {
      kind: "action",
      value: `setting:${item.id}`,
      // Matches the English and the displayed language, like the settings search.
      searchTerms: [
        title,
        section,
        ...(useForkCopy && Object.hasOwn(EN_MESSAGES, keywordsKey)
          ? [t(keywordsKey as MessageKey)]
          : []),
        ...[
          item.title,
          SETTINGS_SECTION_LABELS[item.to],
          SETTINGS_NAV_LABELS[item.to],
          ...(item.searchTerms ?? []),
        ].flatMap((term) => [messages(term), mFallback(term)]),
      ],
      title,
      description: gt`Settings · ${{ section }}`,
      ...(item.secondary ? { secondary: true } : {}),
      icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: item.to,
          hash: settingsSearchItemTargetId(item, legacySidebarEnabled),
          replace: pathname === item.to,
          hashScrollIntoView: false,
        });
      },
    };
  });
}
