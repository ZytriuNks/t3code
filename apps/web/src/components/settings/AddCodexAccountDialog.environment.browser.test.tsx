import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ServerSettingsError } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { providerSettingsFixture } from "../../../test/providerSettings";
import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { toastManager } from "../ui/toast";
import { AddCodexAccountDialog } from "./AddCodexAccountDialog";

const environmentId = EnvironmentId.make("remote-device");
const add = () => page.getByRole("button", { name: "Add provider", exact: true });
const failure = Effect.fail(
  new ServerSettingsError({
    operation: "create-provider-instance",
    settingsPath: "settings.json",
  }),
);

function setup(canManage = true) {
  const fixture = providerSettingsFixture(environmentId, canManage);
  const onClose = vi.fn();
  const onAccountCreated = vi.fn();
  return {
    ...fixture,
    onClose,
    onAccountCreated,
    view: (
      <AppAtomRegistryProvider>
        <AddCodexAccountDialog
          environmentId={environmentId}
          onClose={onClose}
          onAccountCreated={onAccountCreated}
          renderSetup={() => null}
        />
      </AppAtomRegistryProvider>
    ),
  };
}

it("keeps a failed account creation open and reports the save failure", async () => {
  using fixture = setup();
  fixture.save.mockReturnValueOnce(failure);
  await using _screen = await render(fixture.view);
  await add().click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(fixture.onClose).not.toHaveBeenCalled();
  expect(fixture.onAccountCreated).not.toHaveBeenCalled();
  await expect.element(page.getByRole("textbox", { name: "Account name" })).toBeEnabled();
});

it("reports a failed save by toast if the dialog was closed before the reply", async () => {
  using fixture = setup();
  using toast = vi.spyOn(toastManager, "add").mockReturnValue("test");
  const reply = Promise.withResolvers<void>();
  fixture.save.mockReturnValueOnce(
    Effect.promise(() => reply.promise).pipe(Effect.andThen(failure)),
  );
  await using screen = await render(fixture.view);
  await add().click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(fixture.onClose).toHaveBeenCalledOnce();
  await screen.unmount();
  reply.resolve();
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: "error" })),
  );
  expect(fixture.onAccountCreated).not.toHaveBeenCalled();
});

it("creates managed accounts atomically on the selected environment without replacing other providers", async () => {
  using fixture = setup();
  await using _screen = await render(fixture.view);
  await add().click();
  await vi.waitFor(() => expect(fixture.onAccountCreated).toHaveBeenCalledOnce());
  expect(fixture.onClose).not.toHaveBeenCalled();
  expect(fixture.save).toHaveBeenCalledExactlyOnceWith(appAtomRegistry, {
    environmentId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "create",
        instanceId: expect.stringMatching(/^codex_[\w-]+$/),
        instance: {
          driver: "codex",
          displayName: "ChatGPT - Personal",
          enabled: true,
          config: { enabled: true, setupMode: "managed" },
        },
      },
    },
  });
  const mutation = fixture.save.mock.calls[0]![1].input.providerInstanceMutation!;
  expect(fixture.onAccountCreated).toHaveBeenCalledWith(mutation.instanceId, "ChatGPT - Personal");
});

it("does not create an account after the provider management grant is revoked", async () => {
  using fixture = setup();
  await using _screen = await render(fixture.view);
  await expect.element(add()).toBeEnabled();
  const form = page.getByRole("textbox", { name: "Account name" }).element().closest("form")!;
  // Revoke between render and submit, before React can disable the button.
  await act(() => {
    fixture.revoke();
    form.requestSubmit();
  });
  await expect.element(add()).toBeDisabled();
  expect(fixture.save).not.toHaveBeenCalled();
  expect(fixture.onAccountCreated).not.toHaveBeenCalled();
  expect(fixture.onClose).not.toHaveBeenCalled();
});

it("disables creation without the provider management grant", async () => {
  using fixture = setup(false);
  await using _screen = await render(fixture.view);
  await expect.element(add()).toBeDisabled();
});
