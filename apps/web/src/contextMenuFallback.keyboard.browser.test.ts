import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { stubGlobal } from "../test/render";
import { createLocalApi } from "./localApi";
import {
  dismissContextMenu,
  isContextMenuOpen,
  showContextMenuFallback,
} from "./contextMenuFallback";

const items = [
  { id: "heading", label: "Thread actions", header: true },
  { id: "disabled", label: "Unavailable", disabled: true },
  { id: "rename", label: "Rename" },
  { id: "pin", label: "Pinned", checked: true, separatorBefore: true },
  {
    id: "copy",
    label: "Copy",
    children: [
      { id: "copy-unavailable", label: "Unavailable copy", disabled: true },
      { id: "path", label: "Path" },
      { id: "branch", label: "Branch" },
    ],
  },
];

function setup() {
  const origin = document.createElement("button");
  origin.textContent = "Selected thread";
  document.body.append(origin);
  origin.focus();
  return {
    origin,
    [Symbol.dispose]() {
      dismissContextMenu();
      origin.remove();
    },
  };
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(event);
  return event;
}

const label = () => document.activeElement?.textContent;

it("keeps themed context menus in the renderer while delegating host capabilities", async () => {
  using _fixture = setup();
  const showContextMenu = vi.fn().mockResolvedValue("delete");
  const pickFolder = vi.fn().mockResolvedValue("/tmp/project");
  const getClientSettings = vi.fn().mockResolvedValue(DEFAULT_CLIENT_SETTINGS);
  const setClientSettings = vi.fn().mockResolvedValue(undefined);
  using _bridge = stubGlobal("desktopBridge", {
    showContextMenu,
    pickFolder,
    getClientSettings,
    setClientSettings,
  });
  const api = createLocalApi();
  const selection = api.contextMenu.show([{ id: "delete", label: "Delete" }]);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(selection).resolves.toBe("delete");
  expect(isContextMenuOpen()).toBe(false);
  await expect(api.dialogs.confirm("Install update?")).resolves.toBe(false);
  await expect(api.dialogs.pickFolder({ initialPath: "/tmp" })).resolves.toBe("/tmp/project");
  await expect(api.persistence.getClientSettings()).resolves.toEqual(DEFAULT_CLIENT_SETTINGS);
  await api.persistence.setClientSettings(DEFAULT_CLIENT_SETTINGS);
  expect(showContextMenu).not.toHaveBeenCalled();
  expect(pickFolder).toHaveBeenCalledWith({ initialPath: "/tmp" });
  expect(getClientSettings).toHaveBeenCalledTimes(1);
  expect(setClientSettings).toHaveBeenCalledWith(DEFAULT_CLIENT_SETTINGS);
});

it("opens and cancels one submenu level at a time, then returns to the thread", async () => {
  using fixture = setup();
  const result = showContextMenuFallback(items);
  press("End");
  const parent = document.activeElement;
  press("ArrowRight");
  expect(label()).toBe("Path");
  press("ArrowLeft");
  expect(document.activeElement).toBe(parent);
  press("Enter");
  expect(label()).toBe("Path");
  press("Escape");
  expect(document.activeElement).toBe(parent);
  expect(isContextMenuOpen()).toBe(true);
  press("Escape");
  expect(document.activeElement).toBe(fixture.origin);
  await expect(result).resolves.toBeNull();
});

it("activates the focused action with Space or Enter", async () => {
  using _fixture = setup();
  const first = showContextMenuFallback(items);
  press(" ");
  await expect(first).resolves.toBe("rename");
  const second = showContextMenuFallback(items);
  press("Enter");
  await expect(second).resolves.toBe("rename");
});
