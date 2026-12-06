import { msg } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { useLocalizedCopy } from "../../i18n/localizedCopy";
import { useLocalizedSearchableSetting } from "./settingsSearch";

function ResponseStreamingProbe() {
  const setting = useLocalizedSearchableSetting();
  const copy = useLocalizedCopy();
  return (
    <>
      <h3>{setting("response-streaming").title}</h3>
      <button
        type="button"
        aria-label={copy("settings.general.streaming.ariaLabel", msg("Response streaming"))}
      >
        response streaming
      </button>
    </>
  );
}

describe("response streaming setting localization", () => {
  it("keeps the fork English title and aria-label", async () => {
    await using screen = await render(<ResponseStreamingProbe />, { locale: "en" });
    await expect.element(screen.getByRole("heading", { name: "Response streaming" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Response streaming" })).toBeVisible();
  });

  it("keeps the fork Chinese title and aria-label", async () => {
    await using screen = await render(<ResponseStreamingProbe />, { locale: "zh" });
    await expect.element(screen.getByRole("heading", { name: "响应流式传输" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "响应流式传输" })).toBeVisible();
  });

  it("uses the GT catalog for the German title and aria-label", async () => {
    await using screen = await render(<ResponseStreamingProbe />, { locale: "de" });
    await expect.element(screen.getByRole("heading", { name: "Antwort-Streaming" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Antwort-Streaming" })).toBeVisible();
  });
});
