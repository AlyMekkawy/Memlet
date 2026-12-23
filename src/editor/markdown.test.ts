import { foldedRanges } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import { editorState, textOf } from "./markdown";

let view: EditorView;

const rect = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  toJSON: () => ({}),
};
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

function open(text: string, onChange = () => {}) {
  view = new EditorView({
    state: editorState(text, onChange),
    parent: document.body,
  });
  return view;
}

afterEach(() => view.destroy());

const put = (from: number, to = from) => view.dispatch({ selection: { anchor: from, head: to } });

function type(text: string) {
  for (const key of text) {
    const { from, to } = view.state.selection.main;
    const insert = () =>
      view.state.update({
        changes: { from, to, insert: key },
        selection: { anchor: from + 1 },
      });
    if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, key, insert))) view.dispatch(insert());
  }
}

function press(key: string) {
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

function typed(start: string, keys: string) {
  const at = start.indexOf("|");
  open(start.replace("|", ""));
  put(at);
  type(keys);
  const { head } = view.state.selection.main;
  const text = textOf(view.state);
  view.destroy();
  return `${text.slice(0, head)}|${text.slice(head)}`;
}

const lines = () => [...view.contentDOM.querySelectorAll(".cm-line")].map((l) => l.textContent);

test("FILE-04 text comes back exactly, whatever its line endings or BOM", () => {
  for (const text of ["", "a\nb\n", "a\r\nb\r\n", "a\r\nb\nc\rd", "\uFEFF# A\r\nb", "a\n\n", "\r\n"]) {
    open(text);
    expect(textOf(view.state)).toBe(text);
    view.destroy();
  }
});

test("pasted text takes the file's own line endings", () => {
  for (const [text, want] of [
    ["a\r\nb", "a\r\nx\r\ny\r\nb"],
    ["a\nb", "a\nx\ny\nb"],
  ]) {
    open(text);
    const pasted = view.state
      .facet(EditorView.clipboardInputFilter)
      .reduce((all, filter) => filter(all, view.state), "\nx\r\ny");
    view.dispatch({ changes: { from: 1, insert: view.state.toText(pasted) } });
    expect(textOf(view.state)).toBe(want);
    view.destroy();
  }
});

test("EDIT-01 EDIT-02 formatting shows and symbols hide away from the cursor", () => {
  open("end\n# Head\n**b** *i* ~~s~~ ==h== `c` [site](https://x.y)\n> quote\n- item\n\n```\ncode\n```");
  expect(lines()).toEqual(["end", "Head", "b i s h c site", "quote", "• item", "", "", "code", ""]);
  for (const name of ["h1", "strong", "em", "strike", "mark", "code", "link", "quote", "codeblock"]) {
    expect(view.contentDOM.querySelector(`.md-${name}`), name).toBeTruthy();
  }
});

test("EDIT-02 symbols come back when the cursor touches them", () => {
  open("end\n# Head\n**b** *i*");
  view.focus();
  put(6);
  expect(lines()).toEqual(["end", "# Head", "b i"]);
  put(13);
  expect(lines()).toEqual(["end", "Head", "**b** i"]);
});

test("EDIT-01 a link title may run over two lines", () => {
  open('end\n[a](http://b "one\ntwo") c');
  expect(lines()).toEqual(["end", "a", " c"]);
});

test("SYS-01 a picture or a page from the internet in an entry loads nothing", () => {
  open('end\n![map](https://x.y/a.png)\n[site](https://x.y)\n<img src="https://x.y/b.png">');
  expect(view.dom.querySelector("[src], [href], [style*=url]")).toBeNull();
  expect(lines()[1]).toBe("![map](https://x.y/a.png)");
});

test("EDIT-02 a link definition stays as typed", () => {
  open('end\n\n[harbor]: http://x "Title"');
  expect(lines()[2]).toBe('[harbor]: http://x "Title"');
});

test("plain brackets stay as typed, and an unknown reference only loses its brackets", () => {
  open("x\n[[elara]] and [aside] and a == b");
  expect(lines()[1]).toBe("elara and [aside] and a == b");
});

test("EDIT-03 the arrow folds up to the next heading of the same level, the heading text does not", () => {
  open("# One\ntext\n## Sub\nmore\n# Two\nend");
  const arrows = view.dom.querySelectorAll<HTMLElement>(".md-fold");
  expect(arrows).toHaveLength(3);
  const folds = () => {
    const found: [number, number][] = [];
    foldedRanges(view.state).between(0, 99, (from, to) => void found.push([from, to]));
    return found;
  };
  view.contentDOM.querySelector<HTMLElement>(".md-h1")?.click();
  expect(folds()).toEqual([]);
  arrows[0].click();
  expect(folds()).toEqual([[5, 22]]);
  view.dom.querySelector<HTMLElement>(".md-fold")?.click();
  expect(folds()).toEqual([]);
});

test("EDIT-04 opening symbols get their closing one", () => {
  expect(typed("|", "(")).toBe("(|)");
  expect(typed("|", "[[")).toBe("[[|]]");
  expect(typed("say |", '"')).toBe('say "|"');
  expect(typed("a |", "*")).toBe("a *|*");
  expect(typed("a |", "**b**")).toBe("a **b**|");
  expect(typed("|", "**")).toBe("**|**");
  expect(typed("a |", "_x_")).toBe("a _x_|");
  expect(typed("a |", "~~")).toBe("a ~~|~~");
  expect(typed("a |", "==x==")).toBe("a ==x==|");
});

test("EDIT-04 ordinary punctuation is left alone", () => {
  expect(typed("|", "* item")).toBe("* item|");
  expect(typed("5 |", "* 3")).toBe("5 * 3|");
  expect(typed("|", "snake_case")).toBe("snake_case|");
  expect(typed("|", "don't")).toBe("don't|");
  expect(typed("a |", "= b")).toBe("a = b|");
  expect(typed("|", "a == b")).toBe("a == b|");
  expect(typed("|", "x ~~ y")).toBe("x ~~ y|");
  expect(typed("|", "2 ** 3")).toBe("2 ** 3|");
});

test("EDIT-04 a symbol is only typed over when it closes something", () => {
  expect(typed("if x|= y", "=")).toBe("if x=|= y");
  expect(typed("2|*3", "*")).toBe("2*|*3");
  expect(typed("a *b* c|*d", "*")).toBe("a *b* c*|*d");
  expect(typed("a = b|=", "=")).toBe("a = b=|=");
  expect(typed("**bold|**", "**")).toBe("**bold**|");
  expect(typed("**`code`|**", "**")).toBe("**`code`**|");
  expect(typed("**==hi|==**", "==**")).toBe("**==hi==**|");
});

test("EDIT-04 formatting symbols are plain characters in code", () => {
  expect(typed("```\n|\n```", "if a == b")).toBe("```\nif a == b|\n```");
  expect(typed("```\n|\n```", "int *p")).toBe("```\nint *p|\n```");
  expect(typed("```\n|", "a = *b")).toBe("```\na = *b|");
  expect(typed("x `a| b`", " *p")).toBe("x `a *p| b`");
});

test("EDIT-04 a selection is wrapped and stays selected", () => {
  for (const [key, want] of [
    ["(", "a (b) c"],
    ["*", "a *b* c"],
    ["=", "a ==b== c"],
    ["~", "a ~~b~~ c"],
  ]) {
    open("a b c");
    put(2, 3);
    type(key);
    expect(textOf(view.state)).toBe(want);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("b");
    view.destroy();
  }
});

test("EDIT-05 Enter continues a list", () => {
  open("- one");
  put(5);
  press("Enter");
  expect(textOf(view.state)).toBe("- one\n- ");
  view.destroy();
  open("1. one");
  put(6);
  press("Enter");
  expect(textOf(view.state)).toBe("1. one\n2. ");
});

function styled(start: string, key: string) {
  const [from, to] = [start.indexOf("|"), start.lastIndexOf("|")];
  open(start.split("|").join(""));
  put(from, from === to ? to : to - 1);
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }));
  const { from: a, to: b } = view.state.selection.main;
  const text = textOf(view.state);
  view.destroy();
  return a === b ? `${text.slice(0, a)}|${text.slice(a)}` : `${text.slice(0, a)}|${text.slice(a, b)}|${text.slice(b)}`;
}

test("EDIT-01 Ctrl+B and Ctrl+I style the selection or the word, and take it off again", () => {
  expect(styled("a |red| fox", "b")).toBe("a **|red|** fox");
  expect(styled("a |red| fox", "i")).toBe("a *|red|* fox");
  expect(styled("a |red |fox", "b")).toBe("a **|red|** fox");
  expect(styled("a **|red|** fox", "b")).toBe("a |red| fox");
  expect(styled("a |**red**| fox", "b")).toBe("a |red| fox");
  expect(styled("a __r|e|d__ fox", "b")).toBe("a r|e|d fox");
  expect(styled("a r|ed fox", "i")).toBe("a *r|ed* fox");
  expect(styled("**a |red| fox**", "i")).toBe("**a *|red|* fox**");
});

test("EDIT-01 Ctrl+B starts bold text, and pressed again ends it", () => {
  expect(styled("a | fox", "b")).toBe("a **|** fox");
  expect(styled("a **|** fox", "b")).toBe("a | fox");
  expect(styled("a **red|** fox", "b")).toBe("a **red**| fox");
});

test("EDIT-01 three dashes show as a line until the cursor is on them", () => {
  open("above\n\n---\n\nbelow");
  expect(lines()[2]).toBe("");
  expect(view.contentDOM.querySelectorAll(".md-rule")).toHaveLength(1);
  view.focus();
  put(8);
  expect(lines()[2]).toBe("---");
  expect(view.contentDOM.querySelectorAll(".md-rule")).toHaveLength(0);
});
