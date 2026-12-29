import { useLocalizedCopy } from "~/i18n/localizedCopy";
import { DeviceHostUpdates } from "./DeviceHostUpdates";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DevicePlatform, DeviceServiceState } from "@t3tools/contracts/device";
import { Check, CircleAlert } from "lucide-react";
import { useAtomMount } from "@effect/atom-react";
import { mSource, msg, T, useMessages, Var } from "gt-react";
import { useState } from "react";

import { startPanelOpen } from "~/rightPanelStore";
import { Button } from "~/components/ui/button";
import { DialogClose } from "~/components/ui/dialog";
import { WizardHeader, WizardPanel, WizardSteps, WizardFooter } from "~/components/ui/wizard";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { deviceEnvironment, deviceHostProbeAtom, NO_DEVICE_PROBE_ATOM } from "~/state/device";
import { useAtomCommand } from "~/state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "~/i18n/messages";

const platformName = (platform: DevicePlatform) => (platform === "ios" ? "iOS" : "Android");

/** Platforms whose latest listing on a ready host may be missing devices. */
export const incompleteListings = (
  status: DeviceServiceState["hostStatuses"][string] | undefined,
) =>
  (["ios", "android"] as const).filter(
    (platform) =>
      status?.status === "ready" &&
      (status.incompletePlatforms?.includes(platform) ||
        (platform === "android" && status.androidDiscoveryIncomplete === true)),
  );

export const isAndroidDiscoveryUncertain = (state: DeviceServiceState) =>
  Object.values(state.hostStatuses).some((status) =>
    incompleteListings(status).includes("android"),
  );

/**
 * `hostStatus` only tracks this machine. A machine without simulator tooling never
 * starts its own hub, so setup and the panel must also count remote device hosts.
 */
export function deviceHubReadiness(state: DeviceServiceState) {
  const statuses = Object.values(state.hostStatuses).map((host) => host.status);
  const ready = state.hostStatus === "ready" || statuses.includes("ready");
  const busy =
    !ready &&
    [state.hostStatus, ...statuses].some(
      (status) => status === "installing" || status === "starting",
    );
  return { ready, busy };
}

/** A ready host keeps its devices usable but may still carry a discovery warning. */
function deviceHostDiagnostics(
  hosts: ReadonlyArray<Pick<DeviceServiceState["hosts"][number], "id" | "label">>,
  hostStatuses: DeviceServiceState["hostStatuses"],
) {
  return hosts.flatMap((host) => {
    const status = hostStatuses[host.id];
    return status?.status === "ready" && status.detail
      ? [{ hostId: host.id, label: host.label, detail: status.detail }]
      : [];
  });
}

function DeviceHostDiagnostics(props: {
  readonly hosts: ReadonlyArray<Pick<DeviceServiceState["hosts"][number], "id" | "label">>;
  readonly hostStatuses: DeviceServiceState["hostStatuses"];
  readonly className?: string;
}) {
  const diagnostics = deviceHostDiagnostics(props.hosts, props.hostStatuses);
  if (diagnostics.length === 0) return null;
  return (
    <div role="status" className={cn("space-y-1 text-xs text-muted-foreground", props.className)}>
      {diagnostics.map(({ hostId, label, detail }) => (
        <p key={hostId} className="whitespace-pre-line break-words">
          <T>
            <Var>{label}</Var>: <Var>{detail}</Var>
          </T>
        </p>
      ))}
    </div>
  );
}

/** Components pass `useMessages()` so the message follows a language switch. */
export function platformSetupStatus(
  state: DeviceServiceState,
  platform: DevicePlatform,
  resolve: MessageResolver = mSource,
) {
  const hasDevices = state.devices.some((device) => device.platform === platform);
  if (platform === "android" && !hasDevices && isAndroidDiscoveryUncertain(state)) {
    return {
      ready: false,
      message: resolve(
        msg("The Android device list may be incomplete. Check the device host and try again."),
      ),
    };
  }
  const availabilities = state.hosts.flatMap((host) =>
    host.platforms
      .filter((candidate) => candidate.platform === platform)
      .map((candidate) => ({ ...candidate, host })),
  );
  const supportingHosts = availabilities
    .filter((candidate) => candidate.available)
    .map((candidate) => candidate.host);
  if (supportingHosts.length === 0) {
    return {
      ready: false,
      message:
        availabilities[0]?.reason ??
        resolve(msg`${{ platform: platformName(platform) }} support was not detected.`),
    };
  }
  const readyHosts = supportingHosts.filter(
    (host) =>
      state.hostStatuses[host.id]?.status === "ready" ||
      (host.kind === "local" && state.hostStatus === "ready"),
  );
  if (readyHosts.length > 0 && !hasDevices) {
    if (
      readyHosts.some((host) =>
        state.hostStatuses[host.id]?.incompletePlatforms?.includes(platform),
      )
    ) {
      return {
        ready: false,
        message: resolve(
          msg`No ${{ platform: platformName(platform) }} devices were listed because device discovery reported a problem.`,
        ),
      };
    }
    return {
      ready: false,
      message:
        platform === "ios"
          ? resolve(
              msg(
                "Xcode is installed, but no iOS Simulator is available. Install a runtime in Xcode Settings → Components.",
              ),
            )
          : resolve(
              msg(
                "The Android SDK is installed, but no Android device was found. Connect a phone with USB debugging on, or create a virtual device in Android Studio → Device Manager.",
              ),
            ),
    };
  }
  const remoteHost = supportingHosts.every((host) => host.kind !== "local")
    ? supportingHosts[0]
    : undefined;
  const host = remoteHost?.label;
  return {
    ready: true,
    message:
      remoteHost?.kind === "eas"
        ? platform === "ios"
          ? resolve(msg`${{ host }} starts iOS Simulators in the cloud with Expo Simulators.`)
          : resolve(msg`${{ host }} starts Android emulators in the cloud with Expo Simulators.`)
        : platform === "ios"
          ? host
            ? resolve(msg`Xcode and iOS Simulator are available on ${{ host }}.`)
            : resolve(msg("Xcode and iOS Simulator are available."))
          : host
            ? resolve(msg`The Android SDK and Emulator are available on ${{ host }}.`)
            : resolve(msg("The Android SDK is available.")),
  };
}

export function DeviceSetup(props: {
  readonly environmentId: EnvironmentId;
  readonly state: DeviceServiceState;
  readonly onComplete?: () => void;
}) {
  const canConfigure = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const copy = useLocalizedCopy();
  const configure = useAtomCommand(deviceEnvironment.configure);
  const list = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const [pending, setPending] = useState<"hub" | "check" | "agent" | "complete" | null>(null);
  const [step, setStep] = useState(0);
  const enabled = props.state.hostStatus !== "disabled";
  const { ready, busy } = deviceHubReadiness(props.state);
  const localPlatformsUnavailable = props.state.hosts.some(
    (host) => host.kind === "local" && !host.platforms.some((platform) => platform.available),
  );

  useAtomMount(enabled ? deviceHostProbeAtom(props.environmentId) : NO_DEVICE_PROBE_ATOM);

  const update = async (
    kind: NonNullable<typeof pending>,
    input: { enabled?: boolean; agentAccessEnabled?: boolean; onboardingCompleted?: boolean },
  ) => {
    if (!readEnvironmentScope(props.environmentId, AuthSettingsWriteScope)) return;
    setPending(kind);
    const openPanel = startPanelOpen();
    const result = await configure({ environmentId: props.environmentId, input });
    setPending(null);
    if (kind === "complete" && result._tag === "Success") openPanel(() => props.onComplete?.());
  };

  return (
    <>
      <WizardHeader
        title={copy("settings.devices.setup.title", msg("Set up devices"))}
        description={copy(
          "settings.devices.setup.description",
          msg("Review what runs on this environment before using simulators and emulators."),
        )}
      >
        <WizardSteps
          steps={[
            copy("settings.devices.setup.step.deviceHub", msg("Device hub")),
            copy("settings.devices.setup.step.simulators", msg("Simulators")),
            copy("settings.devices.setup.step.agentAccess", msg("Agent access")),
          ]}
          currentStep={step}
          onStepChange={setStep}
          isStepDisabled={(requested) => busy || pending !== null || requested > step}
        />
      </WizardHeader>

      <WizardPanel>
        <DeviceHostUpdates state={props.state} environmentId={props.environmentId} />
        {step === 0 ? (
          <section className="space-y-3 text-sm">
            <h3 className="font-medium">
              {copy("settings.devices.setup.enableHub", msg("Enable device hub"))}
            </h3>
            <div className="flex items-start justify-between gap-4">
              <p className="text-muted-foreground">
                {copy(
                  "settings.devices.hub.description",
                  msg(
                    "Enable this environment to open simulators and emulators, whether they run here or on a remote device host.",
                  ),
                )}
              </p>
              <Switch
                checked={enabled}
                disabled={!canConfigure || busy || pending !== null}
                aria-label={copy("settings.devices.setup.enableHub", msg("Enable device hub"))}
                onCheckedChange={(checked) =>
                  void update("hub", {
                    enabled: Boolean(checked),
                    ...(checked ? {} : { agentAccessEnabled: false }),
                  })
                }
              />
            </div>
            <DeviceHubSetupStatus
              state={props.state}
              pending={pending === "hub" || (busy && pending !== "agent")}
            />
          </section>
        ) : null}

        {step === 1 || (step === 0 && enabled && localPlatformsUnavailable) ? (
          <section className={cn("space-y-3 text-sm", step === 0 && "mt-4")}>
            <h3 className="font-medium">
              {copy("settings.devices.setup.checkSupport", msg("Check simulator support"))}
            </h3>
            <DevicePlatformSetup
              state={props.state}
              checking={pending === "check"}
              disabled={!enabled || busy || pending !== null}
              onCheck={() => {
                setPending("check");
                void list({ environmentId: props.environmentId, input: {} }).finally(() =>
                  setPending(null),
                );
              }}
            />
          </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-3 text-sm">
            <h3 className="font-medium">
              {copy(
                "settings.devices.setup.allowAgentControl",
                msg("Allow agents to control devices"),
              )}
            </h3>
            <div className="flex items-start justify-between gap-4">
              <p className="text-muted-foreground">
                {copy(
                  "settings.devices.agent.description",
                  msg(
                    "Allow new agent sessions in this environment to start and control local and remote devices, with required tools set up automatically.",
                  ),
                )}
              </p>
              <Switch
                checked={props.state.agentAccessEnabled}
                disabled={!canConfigure || !enabled || busy || pending !== null}
                aria-label={copy(
                  "settings.devices.setup.allowAgentControl",
                  msg("Allow agents to control devices"),
                )}
                onCheckedChange={(checked) =>
                  void update("agent", { agentAccessEnabled: Boolean(checked) })
                }
              />
            </div>
            <AgentDeviceSetupStatus state={props.state} pending={pending === "agent"} />
            <p className="text-xs text-muted-foreground">
              {copy(
                "settings.devices.setup.manualControls",
                msg("Leave this off to keep manual device controls without giving agents access."),
              )}
            </p>
          </section>
        ) : null}
        {props.state.hostStatus === "failed" && props.state.hostStatusDetail ? (
          <p role="alert" className="mt-3 text-xs text-destructive">
            {props.state.hostStatusDetail}
          </p>
        ) : null}
      </WizardPanel>

      <WizardFooter>
        {step === 0 ? (
          <DialogClose render={<Button variant="outline" />}>
            {copy("settings.general.cancel", msg("Cancel"))}
          </DialogClose>
        ) : (
          <Button
            variant="outline"
            disabled={busy || pending !== null}
            onClick={() => setStep(step - 1)}
          >
            {copy("settings.devices.setup.back", msg("Back"))}
          </Button>
        )}
        {step < 2 ? (
          <Button disabled={!ready || pending !== null} onClick={() => setStep(step + 1)}>
            {copy("settings.devices.setup.continue", msg("Continue"))}
          </Button>
        ) : (
          <Button
            disabled={!canConfigure || !ready || pending !== null}
            onClick={() => void update("complete", { onboardingCompleted: true })}
          >
            {pending === "complete"
              ? copy("settings.devices.setup.saving", msg("Saving…"))
              : copy("settings.devices.setup.done", msg("Done"))}
          </Button>
        )}
      </WizardFooter>
    </>
  );
}

export function DeviceHubSetupStatus({
  state,
  pending,
  compact = false,
}: {
  readonly state: DeviceServiceState;
  readonly pending: boolean;
  readonly compact?: boolean;
}) {
  const copy = useLocalizedCopy();
  if (!pending && !deviceHubReadiness(state).ready) return null;
  return (
    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      {pending ? <Spinner size="xs" /> : <Check className="size-3 text-success" />}
      {pending
        ? state.hostStatus === "installing"
          ? compact
            ? copy("settings.devices.setup.installing", msg("Installing…"))
            : copy("settings.devices.setup.installingHub", msg("Installing device hub…"))
          : state.hostStatus === "starting"
            ? compact
              ? copy("settings.devices.setup.starting", msg("Starting…"))
              : copy("settings.devices.setup.startingHub", msg("Starting device hub…"))
            : compact
              ? copy("settings.devices.setup.updating", msg("Updating…"))
              : copy("settings.devices.setup.updatingHub", msg("Updating device hub…"))
        : copy("settings.devices.setup.hubReady", msg("Device hub is ready."))}
    </p>
  );
}

function DevicePlatformSetup(props: {
  readonly state: DeviceServiceState;
  readonly checking: boolean;
  readonly disabled: boolean;
  readonly onCheck: () => void;
}) {
  const copy = useLocalizedCopy();
  const m = useMessages();
  return (
    <div className="space-y-3">
      <PlatformStatus platform="iOS" status={platformSetupStatus(props.state, "ios", m)} />
      <PlatformStatus platform="Android" status={platformSetupStatus(props.state, "android", m)} />
      <DeviceHostDiagnostics hosts={props.state.hosts} hostStatuses={props.state.hostStatuses} />
      <p className="text-xs text-muted-foreground">
        {copy(
          "settings.devices.setup.platformHint",
          msg(
            "You can use either platform. Fixing a missing platform does not block the other one.",
          ),
        )}
      </p>
      <Button size="compact" variant="outline" disabled={props.disabled} onClick={props.onCheck}>
        {props.checking ? <Spinner size="xs" /> : null}
        {props.checking
          ? copy("settings.devices.setup.checking", msg("Checking…"))
          : copy("settings.devices.setup.checkAgain", msg("Check again"))}
      </Button>
    </div>
  );
}

export function AgentDeviceSetupStatus(props: {
  readonly state: DeviceServiceState;
  readonly pending: boolean;
  readonly compact?: boolean;
}) {
  const copy = useLocalizedCopy();
  if (props.pending) {
    const label =
      props.state.hostStatus === "installing"
        ? props.compact
          ? copy("settings.devices.setup.installing", msg("Installing…"))
          : copy("settings.devices.setup.installingAgentTools", msg("Installing agent tools…"))
        : props.state.hostStatus === "starting"
          ? props.compact
            ? copy("settings.devices.setup.starting", msg("Starting…"))
            : copy("settings.devices.setup.startingAgentTools", msg("Starting agent tools…"))
          : props.compact
            ? copy("settings.devices.setup.updating", msg("Updating…"))
            : copy("settings.devices.setup.updatingAgentAccess", msg("Updating agent access…"));
    return (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner size="xs" />
        {label}
      </p>
    );
  }
  if (
    props.state.agentAccessEnabled &&
    deviceHubReadiness(props.state).ready &&
    props.state.hosts.some((host) => host.agentDeviceInstalled)
  ) {
    return (
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Check className="size-3 text-success" />
        {copy("settings.devices.setup.agentReady", msg("Agent tools are ready."))}
      </p>
    );
  }
  return null;
}

function PlatformStatus(props: {
  readonly platform: string;
  readonly status: { readonly ready: boolean; readonly message: string };
  readonly compact?: boolean;
}) {
  const copy = useLocalizedCopy();
  return (
    <div
      className={cn("flex gap-2", !props.compact && "rounded-md border border-border/60 px-3 py-2")}
    >
      {props.status.ready ? (
        <Check className="mt-0.5 size-4 shrink-0 text-success" />
      ) : (
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <div className={cn(props.compact && props.status.ready && "flex items-center gap-2")}>
        <p className="font-medium">{props.platform}</p>
        <p className="text-xs text-muted-foreground">
          {props.compact && props.status.ready
            ? copy("settings.devices.setup.ready", msg({ context: "platform status" })`Ready`)
            : props.status.message}
        </p>
      </div>
    </div>
  );
}
