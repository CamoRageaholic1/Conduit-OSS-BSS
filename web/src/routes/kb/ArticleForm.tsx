import { useState, useEffect } from "react";

import { useKbTags } from "../../api/hooks";
import type { KbArticleCreateInput, KbArticlePatchInput, KbTag } from "../../api/types";
import { renderMarkdown } from "./markdown";

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
}

export interface ArticleFormValues {
  title: string;
  slug: string;
  summary: string;
  body: string;
  is_published: boolean;
  tag_slugs: string[];
}

interface ArticleFormProps {
  initial?: Partial<ArticleFormValues>;
  onSubmit: (values: KbArticleCreateInput | KbArticlePatchInput) => void;
  isPending: boolean;
  submitLabel: string;
  error?: Error | null;
}

export function ArticleForm({ initial, onSubmit, isPending, submitLabel, error }: ArticleFormProps) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [slugManual, setSlugManual] = useState(!!initial?.slug);
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [isPublished, setIsPublished] = useState(initial?.is_published ?? false);
  const [tagSlugs, setTagSlugs] = useState<string[]>(initial?.tag_slugs ?? []);
  const [preview, setPreview] = useState(false);

  const { data: tagsData } = useKbTags();
  const tags: KbTag[] = tagsData?.data ?? [];

  useEffect(() => {
    if (!slugManual) setSlug(slugify(title));
  }, [title, slugManual]);

  const toggleTag = (s: string) => {
    setTagSlugs((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({ title, slug: slug || undefined, summary: summary || undefined, body, is_published: isPublished, tag_slugs: tagSlugs });
  };

  return (
    <form onSubmit={handleSubmit} className="kb-article-form">
      <div className="form-field">
        <label>Title</label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          placeholder="Article title"
        />
      </div>

      <div className="form-field">
        <label>
          Slug
          {!slugManual && <span className="muted small"> (auto from title)</span>}
        </label>
        <input
          type="text"
          value={slug}
          onChange={(e) => { setSlugManual(true); setSlug(e.target.value); }}
          placeholder="url-friendly-slug"
        />
      </div>

      <div className="form-field">
        <label>Summary <span className="muted small">(optional, ~280 chars)</span></label>
        <input
          type="text"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          maxLength={400}
          placeholder="Short teaser shown in article lists"
        />
      </div>

      <div className="form-field kb-body-field">
        <div className="kb-body-header">
          <label>Body <span className="muted small">(markdown)</span></label>
          <button type="button" className="muted small" onClick={() => setPreview((p) => !p)}>
            {preview ? "Edit" : "Preview"}
          </button>
        </div>
        <div className="kb-body-panes">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={20}
            required
            placeholder="Write in markdown..."
            className={preview ? "kb-pane-hidden" : "kb-body-textarea"}
          />
          {preview ? (
            <div
              className="kb-article-body kb-preview-pane"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }}
            />
          ) : null}
        </div>
      </div>

      {tags.length > 0 ? (
        <div className="form-field">
          <label>Tags</label>
          <div className="kb-tag-row">
            {tags.map((t) => (
              <button
                key={t.slug}
                type="button"
                className={`tag-chip${tagSlugs.includes(t.slug) ? " tag-chip-active" : ""}`}
                onClick={() => toggleTag(t.slug)}
              >
                {t.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="form-field">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={isPublished}
            onChange={(e) => setIsPublished(e.target.checked)}
          />
          Publish immediately
        </label>
      </div>

      {error ? (
        <div className="error-box">
          {error instanceof Error ? error.message : "Save failed"}
        </div>
      ) : null}

      <div className="form-actions">
        <button type="submit" className="primary" disabled={isPending}>
          {isPending ? "Saving..." : submitLabel}
        </button>
      </div>
    </form>
  );
}
