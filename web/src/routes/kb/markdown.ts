/**
 * Minimal plain-text markdown renderer.
 *
 * Supports: headings (h1-h6), bold, italic, inline code, fenced code blocks,
 * unordered lists, ordered lists, links, horizontal rules, and paragraphs.
 * HTML injection is not supported -- angle brackets are escaped before processing.
 * No external dependencies.
 */

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineToHtml(text: string): string {
  return text
    // Bold+italic
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    // Bold
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    // Italic
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    // Inline code
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) =>
      isSafeHref(href)
        ? `<a href="${href.trim()}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label,
    );
}

/**
 * A link target an article may carry: http(s), mailto, tel, or a path or
 * anchor on this site. Anything else (javascript:, data:, vbscript:, a
 * scheme hidden behind whitespace or control characters) is dropped and
 * only the label is kept, because the HTML this returns is injected as-is.
 */
export function isSafeHref(href: string): boolean {
  const h = href.replace(/[\u0000-\u0020]/g, "");
  if (/^(https?:\/\/|mailto:|tel:)/i.test(h)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return false;
  return /^[/#.?]/.test(h) || /^[\w-]/.test(h);
}

export function renderMarkdown(raw: string): string {
  const lines = esc(raw).split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceLang = "";
  let fenceLines: string[] = [];
  let inList: "ul" | "ol" | null = null;

  function flushList() {
    if (inList) {
      out.push(inList === "ul" ? "</ul>" : "</ol>");
      inList = null;
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Fenced code blocks
    if (line.startsWith("```")) {
      if (!inFence) {
        flushList();
        inFence = true;
        fenceLang = line.slice(3).trim();
        fenceLines = [];
        continue;
      } else {
        const lang = fenceLang ? ` class="language-${fenceLang}"` : "";
        out.push(`<pre><code${lang}>${fenceLines.join("\n")}</code></pre>`);
        inFence = false;
        fenceLang = "";
        continue;
      }
    }
    if (inFence) {
      fenceLines.push(line);
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      flushList();
      out.push("<hr />");
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      flushList();
      const level = heading[1].length;
      out.push(`<h${level}>${inlineToHtml(heading[2])}</h${level}>`);
      continue;
    }

    // Unordered list
    const ulMatch = line.match(/^[-*]\s+(.+)/);
    if (ulMatch) {
      if (inList !== "ul") {
        flushList();
        out.push("<ul>");
        inList = "ul";
      }
      out.push(`<li>${inlineToHtml(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list
    const olMatch = line.match(/^\d+\.\s+(.+)/);
    if (olMatch) {
      if (inList !== "ol") {
        flushList();
        out.push("<ol>");
        inList = "ol";
      }
      out.push(`<li>${inlineToHtml(olMatch[1])}</li>`);
      continue;
    }

    // Blank line
    if (line.trim() === "") {
      flushList();
      continue;
    }

    // Paragraph
    flushList();
    out.push(`<p>${inlineToHtml(line)}</p>`);
  }

  if (inFence && fenceLines.length > 0) {
    out.push(`<pre><code>${fenceLines.join("\n")}</code></pre>`);
  }
  flushList();

  return out.join("\n");
}
