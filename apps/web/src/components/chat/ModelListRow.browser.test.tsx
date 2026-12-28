import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { Combobox, ComboboxListVirtualized } from "../ui/combobox";
import { ModelListRow } from "./ModelListRow";

function row(overrides: Partial<ComponentProps<typeof ModelListRow>> = {}) {
  return (
    <Combobox inline open virtualized>
      <ComboboxListVirtualized aria-label="Models">
        <ModelListRow
          index={0}
          slug="gpt-5"
          name="GPT-5"
          instanceId={ProviderInstanceId.make("pi_work")}
          driverKind={ProviderDriverKind.make("pi")}
          providerDisplayName="Pi"
          isFavorite={false}
          isSelected={false}
          showInstanceBadge={false}
          onToggleFavorite={() => {}}
          {...overrides}
        />
      </ComboboxListVirtualized>
    </Combobox>
  );
}

it.each([
  ["pi", "Pi", "openai", "openai"],
  ["pi", "Pi", undefined, "Pi"],
  ["opencode", "opencode", "GitHub Copilot", "GitHub Copilot"],
])(
  "shows the underlying provider for %s",
  async (driver, providerDisplayName, subProvider, label) => {
    await using screen = await render(
      row({
        driverKind: ProviderDriverKind.make(driver!),
        providerDisplayName: providerDisplayName!,
        subProvider,
      }),
    );
    const option = screen.getByRole("option");
    await expect.element(option).toBeVisible();
    const provider = subProvider ? `${providerDisplayName} ${label}` : label;
    await expect.element(option).toHaveAccessibleName(`GPT-5, ${provider} Add to favorites`);
    if (subProvider) await expect.element(option.getByText(label!, { exact: true })).toBeVisible();
  },
);

it("renders the subprovider label", async () => {
  await using screen = await render(row({ subProvider: "openai" }));
  await expect.element(screen.getByText("openai", { exact: true })).toBeVisible();
});
