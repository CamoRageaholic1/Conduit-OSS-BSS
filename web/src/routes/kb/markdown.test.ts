// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isSafeHref, renderMarkdown } from "./markdown";

describe("knowledge base markdown: links", () => {
  it("keeps web, mail, phone and same-site links", () => {
    for (const href of [
      "https://example.com/a?b=1",
      "http://example.com",
      "mailto:noc@example.com",
      "tel:+12075550100",
      "/kb/123",
      "#section",
      "docs/page",
    ]) {
      expect(isSafeHref(href), href).toBe(true);
      expect(renderMarkdown(`[go](${href})`)).toContain(`href="${href}"`);
    }
  });

  it("drops script and data schemes and keeps only the label", () => {
    for (const href of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
    ]) {
      expect(isSafeHref(href), href).toBe(false);
      const html = renderMarkdown(`[go](${href})`);
      expect(html, href).not.toContain("<a ");
      expect(html, href).toContain("go");
    }
  });

  it("still escapes raw HTML in the article body", () => {
    const html = renderMarkdown(`<img src=x onerror=alert(1)> [ok](https://example.com)`);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain('href="https://example.com"');
  });
});
