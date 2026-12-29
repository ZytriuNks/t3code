import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import * as gt from "gt-react-native";
import { act, type Context, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { resolveAppearance, resolveAppearancePreferences } from "../../lib/appearancePreferences";
import { DEFAULT_MOBILE_THEME_ID } from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";

const require = NodeModule.createRequire(import.meta.url);
const navigation = NodeModule.createRequire(
  require.resolve("@react-navigation/native/package.json"),
)("@react-navigation/core") as typeof import("@react-navigation/native");
const { BaseNavigationContainer } = navigation;
const platform = process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios";

// Only the native host is translated to DOM. Button, AppText and the visibility clock run as shipped.
const native = {
  Platform: { OS: platform },
  AppState: {
    get currentState() {
      return document.hidden ? "background" : "active";
    },
    addEventListener: (_name: string, notify: () => void) => {
      document.addEventListener("visibilitychange", notify);
      return { remove: () => document.removeEventListener("visibilitychange", notify) };
    },
  },
  View: (props: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { disabled?: boolean };
  }) => (
    <div aria-label={props.accessibilityLabel} aria-disabled={props.accessibilityState?.disabled}>
      {props.children}
    </div>
  ),
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: "input",
  Pressable: (props: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityState?: { disabled?: boolean };
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      aria-disabled={props.accessibilityState?.disabled}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
};

const compose = {
  Host: native.View,
  Text: native.Text,
  Row: native.View,
  FilledTonalButton: (props: { enabled: boolean; onClick: () => void; children: ReactNode }) => (
    <button type="button" disabled={!props.enabled} onClick={props.onClick}>
      {props.children}
    </button>
  ),
};
const appearance = {
  themeId: DEFAULT_MOBILE_THEME_ID,
  themeAppearance: "light",
  appearance: resolveAppearance(resolveAppearancePreferences(null)),
  themeVariables: getMobileThemeRuntimeVariables(DEFAULT_MOBILE_THEME_ID, "light", platform),
  systemColorsActive: false,
};
const themeSource = NodePath.resolve(
  import.meta.dirname,
  "../settings/appearance/AppearancePreferencesProvider.tsx",
);

// Expo lazy imports keep unmounted native surfaces (the work sheet and icons) out of jsdom.
// Resolve local imports to their actual sources; a new, unsupported native dependency must fail.
const babel: {
  transformFileSync(file: string, options: object): { code: string };
} = require("@babel/core");
const config = require("../../../babel.config.js")({ cache: () => {} });
const modules = new Map<string, object>();
function load(file: string): object {
  const cached = modules.get(file);
  if (cached) return cached;
  const { code } = babel.transformFileSync(file, {
    babelrc: false,
    configFile: false,
    plugins: config.plugins,
    presets: config.presets.map(([name, options]: [string, object]) => [
      require.resolve(name),
      {
        ...options,
        enableBabelRuntime: false,
        lazyImports: () => true,
      },
    ]),
    caller: {
      name: "metro",
      bundler: "metro",
      platform,
      isDev: false,
      isServer: false,
      isNodeModule: false,
      supportsStaticESM: false,
      supportsReactCompiler: true,
    },
  });
  const exports = {};
  modules.set(file, exports);
  // Mount the real theme context without opening mobile storage or the device keychain.
  const source =
    file === themeSource ? `${code}\nexports.theme = AppearancePreferencesContext;` : code;
  NodeVM.compileFunction(source, ["exports", "require"], { filename: file })(
    exports,
    (id: string) => {
      if (id === "react-native") return native;
      if (id === "gt-react-native") return gt;
      if (id === "@react-navigation/native") return navigation;
      if (id === "@expo/ui/jetpack-compose") return compose;
      if (id === "@expo/ui/jetpack-compose/modifiers")
        return { defaultMinSize: (size: object) => size };
      if (!id.startsWith(".")) return require(id);
      const base = NodePath.resolve(NodePath.dirname(file), id);
      const modulePath = [
        `${base}.${platform}.ts`,
        `${base}.${platform}.tsx`,
        `${base}.native.ts`,
        `${base}.native.tsx`,
        `${base}.ts`,
        `${base}.tsx`,
      ].find((candidate) => NodeFS.existsSync(candidate));
      if (!modulePath) throw new Error(`Cannot resolve ${id} from ${file}`);
      return load(modulePath);
    },
  );
  return exports;
}
const { theme: Theme } = load(themeSource) as { theme: Context<typeof appearance> };
const { ProviderSubagentBar } = load(
  NodePath.join(import.meta.dirname, "ProviderSubagentBar.tsx"),
) as typeof import("./ProviderSubagentBar");

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  return {
    render(onContinue: (() => void) | null, preparing = false) {
      act(() =>
        root.render(
          <BaseNavigationContainer>
            <Theme value={appearance}>
              <ProviderSubagentBar
                provider={null}
                modelLabel="Codex model"
                effortLabel={null}
                status={null}
                onOpenParent={null}
                inspect={null}
                onContinueInNewThread={onContinue}
                isContinuingInNewThread={preparing}
              />
            </Theme>
          </BaseNavigationContainer>,
        ),
      );
      expect(container.textContent).toContain("Codex model");
      expect(container.textContent).toContain("Starting");
      expect(container.querySelector('[aria-label*="cannot take messages"]')).not.toBeNull();
      expect(container.querySelector("input, textarea, [contenteditable=true]")).toBeNull();
      const action = container.querySelector<HTMLButtonElement>("button");
      if (onContinue === null) expect(action).toBeNull();
      else {
        expect(action?.textContent).toBe("Continue in new thread");
        const accessible = action?.closest('[aria-label="Continue in new thread"]');
        expect(accessible?.getAttribute("aria-disabled")).toBe(String(preparing));
      }
      return action;
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

describe("mobile provider subagent independent continuation", () => {
  it("offers an independent draft action without adding a composer to the native child", () => {
    using screen = setup();
    const onContinue = vi.fn();
    const button = screen.render(onContinue);
    expect(button?.disabled).toBe(false);
    act(() => button!.click());
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("disables continuation while the draft is being prepared", () => {
    using screen = setup();
    const onContinue = vi.fn();
    const button = screen.render(onContinue, true);
    expect(button?.disabled).toBe(true);
    act(() => button!.click());
    expect(onContinue).not.toHaveBeenCalled();
    const ready = screen.render(onContinue);
    expect(ready?.disabled).toBe(false);
    act(() => ready!.click());
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("keeps only the read-only status when continuation is unavailable", () => {
    using screen = setup();
    const onContinue = vi.fn();
    expect(screen.render(null)).toBeNull();
    const before = screen.render(onContinue);
    expect(before?.disabled).toBe(false);
    expect(screen.render(null)).toBeNull();
    act(() => before!.click());
    expect(onContinue).not.toHaveBeenCalled();
  });
});
