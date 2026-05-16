import { Link, useNavigate, useParams } from "react-router-dom";

import { useKbArticle, useDeleteKbArticle, useKbPublish, useKbUnpublish } from "../../api/hooks";
import { renderMarkdown } from "./markdown";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short", day: "numeric", year: "numeric",
  });
}

export function ArticleDetail() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useKbArticle(slug);
  const publish = useKbPublish();
  const unpublish = useKbUnpublish();
  const del = useDeleteKbArticle();

  if (isLoading) return <div className="muted">Loading...</div>;
  if (error) return <div className="error-box">Failed to load article</div>;
  if (!data) return <div>Not found</div>;

  const a = data.data;
  const html = renderMarkdown(a.body);

  const onTogglePublish = () => {
    if (!slug) return;
    if (a.is_published) {
      unpublish.mutate(slug);
    } else {
      publish.mutate(slug);
    }
  };

  const onDelete = () => {
    if (!slug) return;
    if (!window.confirm("Delete this article? This cannot be undone.")) return;
    del.mutate(slug, { onSuccess: () => navigate("/kb") });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/kb" className="muted small">Knowledge Base</Link>
          <h1>{a.title}</h1>
        </div>
        <div className="kb-article-actions">
          <Link to={`/kb/${slug}/edit`} className="secondary">Edit</Link>
          <button
            type="button"
            className="secondary"
            onClick={onTogglePublish}
            disabled={publish.isPending || unpublish.isPending}
          >
            {a.is_published ? "Unpublish" : "Publish"}
          </button>
          <button
            type="button"
            className="danger"
            onClick={onDelete}
            disabled={del.isPending}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="kb-article-meta">
        {!a.is_published ? <span className="badge badge-draft">draft</span> : null}
        {a.tags.map((t) => (
          <Link key={t.slug} to={`/kb?tag=${t.slug}`} className="tag-chip tag-chip-sm">{t.name}</Link>
        ))}
        <span className="muted small">
          Updated {formatDate(a.updated_at)}
          {a.author ? ` by ${a.author}` : ""}
          {a.view_count > 0 ? ` · ${a.view_count} views` : ""}
        </span>
      </div>

      {a.summary ? <p className="kb-article-summary">{a.summary}</p> : null}

      <div
        className="kb-article-body"
        // dangerouslySetInnerHTML is safe here: markdown renderer escapes all
        // HTML before processing, so no raw user HTML ever reaches the DOM.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
