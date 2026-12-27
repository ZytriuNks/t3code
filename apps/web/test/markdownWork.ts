import sanitize from "rehype-sanitize";
import { unified, type Processor } from "unified";
import { vi } from "vite-plus/test";

// 观察真实处理器在消毒前和交给 JSX 前的树，不替换消毒器或 Markdown 渲染器。
export function observeMarkdownWork() {
  const sanitizedText: string[] = [];
  const postElements: number[] = [];
  type Tree = { type: string; value?: string; children?: Tree[] };
  const inspect = (node: Tree, collect: boolean): number => {
    if (collect && node.value) sanitizedText.push(node.value);
    let elements = node.type === "element" ? 1 : 0;
    for (const child of node.children ?? []) elements += inspect(child, collect);
    return elements;
  };
  const prototype: Processor = Object.getPrototypeOf(unified());
  const freeze = prototype.freeze;
  const spy = vi.spyOn(prototype, "freeze").mockImplementation(function (this: Processor) {
    if (!this.frozen) {
      const index = this.attachers.findIndex(([plugin]) => Object.is(plugin, sanitize));
      if (index !== -1) {
        this.attachers.splice(index, 0, [
          () => (tree: Tree) => {
            inspect(tree, true);
          },
        ]);
        this.use(() => (tree: Tree) => {
          postElements.push(inspect(tree, false));
        });
      }
    }
    return freeze.call(this);
  });
  return { sanitizedText, postElements, [Symbol.dispose]: () => spy.mockRestore() };
}
