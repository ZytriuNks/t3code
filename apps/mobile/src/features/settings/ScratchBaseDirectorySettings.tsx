import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

export function ScratchBaseDirectorySettings() {
  const gt = useGT();
  const { selectedTargets, selectedProjectKey } = useSettingsEnvironmentFilter();
  const targets = selectedTargets.filter(
    (target) => target.serverConfig.scratchWorkspaceRoot !== undefined,
  );
  if (selectedProjectKey !== null || targets.length === 0) return null;

  return (
    <SettingsSection title={gt`No-project chats`}>
      <View className="gap-4 p-4">
        <Text className="text-sm text-foreground-muted">
          <T>
            Each new chat gets its own folder under this directory on the selected environment. Use
            an absolute path or ~/ outside a Git repository. Leave blank for the default scratch
            directory. Existing chats keep their folders.
          </T>
        </Text>
        {targets.map((target) => (
          <ScratchBaseDirectoryField key={target.environmentId} target={target} />
        ))}
      </View>
    </SettingsSection>
  );
}

function ScratchBaseDirectoryField({ target }: { readonly target: SettingsTarget }) {
  const gt = useGT();
  const value = target.serverConfig.settings.scratchBaseDirectory;
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "no-project chats base directory update",
    reportFailure: true,
  });
  const canWrite = useEnvironmentScope(target.environmentId, AuthSettingsWriteScope);
  const disabled =
    saving ||
    !canWrite ||
    isManagedSettingPath(target.serverConfig.managedPolicy, "scratchBaseDirectory");
  const nextValue = (draft ?? value).trim();

  async function save(directory: string) {
    if (
      disabled ||
      pending.current ||
      !readEnvironmentScope(target.environmentId, AuthSettingsWriteScope)
    )
      return;
    pending.current = true;
    setSaving(true);
    const result = await updateSettings({
      environmentId: target.environmentId,
      input: { patch: { scratchBaseDirectory: directory } },
    }).finally(() => {
      pending.current = false;
      setSaving(false);
    });
    if (result._tag !== "Failure") setDraft(null);
  }

  return (
    <View className="gap-3">
      <Text className="text-sm font-t3-medium text-foreground-muted">{target.label}</Text>
      <AppTextInput
        accessibilityLabel={gt`No-project chats base directory on ${{ environment: target.label }}`}
        className="min-h-11 rounded-xl border-continuous bg-card px-3 text-base text-foreground"
        value={draft ?? value}
        onChangeText={setDraft}
        onSubmitEditing={() => {
          if (nextValue !== value) void save(nextValue);
        }}
        placeholder={gt`Default scratch directory`}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        editable={!disabled}
      />
      <View className="flex-row gap-3">
        {nextValue !== value ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Save no-project chats base directory on ${{ environment: target.label }}`}
            disabled={disabled}
            onPress={() => void save(nextValue)}
            className="min-h-11 justify-center rounded-full bg-subtle-strong px-4 py-2 active:opacity-70"
          >
            <Text className="text-sm font-t3-medium text-foreground">{gt`Save`}</Text>
          </Pressable>
        ) : null}
        {value !== "" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Use default no-project chats directory on ${{ environment: target.label }}`}
            disabled={disabled}
            onPress={() => void save("")}
            className="min-h-11 justify-center rounded-full bg-subtle px-4 py-2 active:opacity-70"
          >
            <Text className="text-sm font-t3-medium text-foreground">{gt`Use default`}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
