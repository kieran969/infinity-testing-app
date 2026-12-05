/**
 * Small markdown parser for the handbook (headings, paragraphs, nested lists, tables, quotes, code, rules,
 * bold/italic/code/links). Produces data, not HTML, so pages render it as React elements (no HTML injection)
 * and the PDF renderer can draw it.
 */

export type Inline = { t: "text" | "b" | "i" | "code" | "link"; text: string; href?: string };
export type ListItem = { text: string; children: ListItem[]; ordered: boolean; n: number };
export type Block =
  | { type: "h"; level: number; text: string; id: string }
  | { type: "p"; text: string }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "table"; head: string[]; rows: string[][] }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "hr" };

export function slugify(text: string): string {
  return plain(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

/** Inline markdown stripped to plain text. */
export function plain(text: string): string {
  return inline(text)
    .map((s) => s.text)
    .join("");
}

const LIST = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "`") {
      inCode = !inCode;
      cur += c;
    } else if (c === "|" && !inCode) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

export function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  const ids = new Map<string, number>();
  let i = 0;
  const uniq = (base: string) => {
    const n = ids.get(base) || 0;
    ids.set(base, n + 1);
    return n ? `${base}-${n}` : base || "section";
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^```/.test(line.trim())) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++;
      blocks.push({ type: "code", text: buf.join("\n") });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      blocks.push({ type: "h", level: h[1].length, text: h[2], id: uniq(slugify(h[2])) });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ type: "table", head, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", text: buf.join(" ") });
      continue;
    }
    if (LIST.test(line)) {
      const first = line.match(LIST)!;
      const ordered = !!first[3];
      const root: ListItem[] = [];
      const stack: { indent: number; items: ListItem[] }[] = [{ indent: first[1].length, items: root }];
      while (i < lines.length) {
        const m = lines[i].match(LIST);
        if (!m) {
          // Continuation line of the last item (indented text), else the list ends.
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && stack[stack.length - 1].items.length) {
            const items = stack[stack.length - 1].items;
            items[items.length - 1].text += ` ${lines[i].trim()}`;
            i++;
            continue;
          }
          break;
        }
        const indent = m[1].length;
        const item: ListItem = { text: m[4], children: [], ordered: !!m[3], n: m[3] ? Number(m[3]) : 0 };
        while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
        const top = stack[stack.length - 1];
        if (indent > top.indent && top.items.length) {
          const parent = top.items[top.items.length - 1];
          parent.children.push(item);
          stack.push({ indent, items: parent.children });
        } else top.items.push(item);
        i++;
        if (i < lines.length && !lines[i].trim() && i + 1 < lines.length && LIST.test(lines[i + 1])) i++;
      }
      blocks.push({ type: "list", ordered, start: ordered ? Number(first[3]) : 1, items: root });
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6})\s/.test(lines[i]) && !LIST.test(lines[i]) && !/^\s*>/.test(lines[i]) && !/^```/.test(lines[i].trim()) && !(lines[i].includes("|") && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]))) {
      buf.push(lines[i++].trim());
    }
    if (buf.length) blocks.push({ type: "p", text: buf.join(" ") });
    else i++;
  }
  return blocks;
}

/** **bold**, *italic* / _italic_, `code`, [text](url), <https://url>, bare https:// links. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /(\*\*|__)(.+?)\1|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s)<]+[^\s)<.,;:])|(?<![\w*])\*(?!\s)([^*]+?)\*(?!\w)|(?<![\w_])_(?!\s)([^_]+?)_(?!\w)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: "text", text: text.slice(last, m.index) });
    if (m[2] != null) out.push({ t: "b", text: m[2].replace(/[*_`]/g, "") });
    else if (m[3] != null) out.push({ t: "code", text: m[3] });
    else if (m[4] != null) out.push({ t: "link", text: m[4].replace(/[*_`]/g, ""), href: m[5] });
    else if (m[6] != null) out.push({ t: "link", text: m[6], href: m[6] });
    else if (m[7] != null) out.push({ t: "link", text: m[7], href: m[7] });
    else if (m[8] != null) out.push({ t: "i", text: m[8] });
    else if (m[9] != null) out.push({ t: "i", text: m[9] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: "text", text: text.slice(last) });
  return out;
}

/** Safe hrefs only: http(s), mailto, tel, in-app paths, and handbook file links (foo.md → /handbook/foo). */
export function safeHref(href: string): string | null {
  const h = href.trim();
  const md = h.match(/^(?:\.\/)?([a-z0-9-]+)\.md(#[\w-]+)?$/i);
  if (md) return `/handbook/${md[1].toLowerCase()}${md[2] || ""}`;
  if (/^(https?:|mailto:|tel:)/i.test(h) || /^\/(?!\/)/.test(h) || /^#[\w-]+$/.test(h)) return h;
  return null;
}
