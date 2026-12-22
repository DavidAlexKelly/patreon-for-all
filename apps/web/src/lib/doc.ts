import type { DocNode } from "./types";

/** Builds a document from plain lines. A line starting "# " becomes a heading. */
export function doc(...lines: string[]): DocNode {
  return {
    type: "doc",
    content: lines.map((l) =>
      l.startsWith("# ")
        ? { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: l.slice(2) }] }
        : { type: "paragraph", content: l ? [{ type: "text", text: l }] : [] },
    ),
  };
}

export function plainText(node: DocNode): string {
  if (node.text) return node.text;
  const inner = (node.content ?? []).map(plainText).join("");
  return ["paragraph", "heading", "listItem", "blockquote"].includes(node.type) ? `${inner} ` : inner;
}

export function excerptOf(node: DocNode, max = 160) {
  const text = plainText(node).replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max).replace(/\s\S*$/, "")}…`;
}
