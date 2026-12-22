"use client";

import { type Editor as Tiptap, EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Heading2, Italic, Link2, List, ListOrdered, Quote, Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { safeUrl } from "@app/shared/format";
import type { DocNode } from "@app/shared/types";
import { Button, Dialog, Field, IconButton, Input } from "./ui";

export function Editor({ value, onChange, labelledBy }: { value: DocNode; onChange: (d: DocNode) => void; labelledBy: string }) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [StarterKit.configure({ heading: { levels: [2, 3] }, codeBlock: false, link: { openOnClick: false, protocols: ["http", "https", "mailto"] } }), Placeholder.configure({ placeholder: "Write something for your members" })],
    content: value,
    editorProps: { attributes: { class: "tiptap prose-doc", role: "textbox", "aria-multiline": "true", "aria-labelledby": labelledBy } },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as DocNode),
  });
  return editor ? <Surface editor={editor} /> : <div className="h-80 rounded-ctl border-2 border-line" />;
}

function Surface({ editor }: { editor: Tiptap }) {
  const [link, setLink] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive("bold"), italic: e.isActive("italic"), h2: e.isActive("heading", { level: 2 }), ul: e.isActive("bulletList"), ol: e.isActive("orderedList"), quote: e.isActive("blockquote"), link: e.isActive("link"), undo: e.can().undo(), redo: e.can().redo() }) });
  const chain = () => editor.chain().focus();
  const tools = [
    ["Bold", Bold, on.bold, () => chain().toggleBold().run()], ["Italic", Italic, on.italic, () => chain().toggleItalic().run()], ["Heading", Heading2, on.h2, () => chain().toggleHeading({ level: 2 }).run()],
    ["Bulleted list", List, on.ul, () => chain().toggleBulletList().run()], ["Numbered list", ListOrdered, on.ol, () => chain().toggleOrderedList().run()], ["Quote", Quote, on.quote, () => chain().toggleBlockquote().run()],
    ["Link", Link2, on.link, () => { setBad(null); setLink((editor.getAttributes("link").href as string) ?? "https://"); }],
  ] as const;
  return (
    <div className="rounded-ctl border-2 border-line focus-within:border-blue">
      <div role="toolbar" aria-label="Formatting" className="sticky top-0 z-10 flex flex-wrap rounded-t-ctl border-b-2 border-line bg-white p-1">
        {tools.map(([label, Icon, active, run]) => <IconButton key={label} label={label} aria-pressed={active} onClick={run} className="aria-pressed:bg-blue aria-pressed:text-white"><Icon size={19} /></IconButton>)}
        <span className="ml-auto" /><IconButton label="Undo" disabled={!on.undo} onClick={() => chain().undo().run()}><Undo2 size={19} /></IconButton><IconButton label="Redo" disabled={!on.redo} onClick={() => chain().redo().run()}><Redo2 size={19} /></IconButton>
      </div>
      <div className="p-5"><EditorContent editor={editor} /></div>
      <Dialog open={link !== null} onClose={() => setLink(null)} title="Add a link">
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault(); e.stopPropagation();
          const href = safeUrl(link ?? "");
          if (!href) return setBad("Enter a full web address, such as https://example.com");
          const c = chain().extendMarkRange("link");
          if (editor.state.selection.empty && !on.link) c.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run(); else c.setLink({ href }).run();
          setLink(null);
        }}>
          <Field label="Web address" error={bad}>{(p) => <Input value={link ?? ""} onChange={(e) => { setLink(e.target.value); setBad(null); }} {...p} />}</Field>
          <div className="flex gap-3"><Button type="submit">Save link</Button>{on.link && <Button look="quiet" onClick={() => { chain().extendMarkRange("link").unsetLink().run(); setLink(null); }}>Remove link</Button>}</div>
        </form>
      </Dialog>
    </div>
  );
}
