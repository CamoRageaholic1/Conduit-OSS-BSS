import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useKbArticles, useKbTags } from "../../api/hooks";
import type { KbArticle, KbTag } from "../../api/types";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function TagChip({ tag, active, onClick }: { tag: KbTag; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`tag-chip${active ? " tag-chip-active" : ""}`}
      onClick={onClick}
    >
      {tag.name}
      {tag.article_count !== undefined ? <span className="tag-count">{tag.article_count}</span> : null}
    </button>
  );
}

function ArticleRow({ article }: { article: KbArticle }) {
  return (
    <div className="kb-article-row">
      <div className="kb-article-meta">
        {article.tags.map((t) => (
          <span key={t.slug} className="tag-chip tag-chip-sm">{t.name}</span>
        ))}
        {!article.is_published ? <span className="badge badge-draft">draft</span> : null}
      </div>
      <Link to={`/kb/${article.slug}`} className="kb-article-title">
        {article.title}
      </Link>
      {article.summary ? <p className="kb-article-summary muted">{article.summary}</p> : null}
      <div className="kb-article-footer muted small">
        Updated {formatDate(article.updated_at)}
        {article.author ? ` by ${article.author}` : ""}
        {article.view_count > 0 ? ` · ${article.view_count} views` : ""}
      </div>
    </div>
  );
}

export function KnowledgeBase() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(searchParams.get("q") ?? "");
  const activeTag = searchParams.get("tag") ?? undefined;
  const activeQ = searchParams.get("q") ?? undefined;

  const { data: tagsData } = useKbTags();
  const { data, isLoading, error } = useKbArticles({
    tag: activeTag,
    q: activeQ,
    published: "all",
  });

  const tags = tagsData?.data ?? [];
  const articles = data?.data ?? [];

  function onTagClick(slug: string) {
    const next = new URLSearchParams(searchParams);
    if (next.get("tag") === slug) {
      next.delete("tag");
    } else {
      next.set("tag", slug);
    }
    setSearchParams(next);
  }

  function onSearch(e: React.FormEvent) {
    e.preventDefault();
    const next = new URLSearchParams(searchParams);
    if (searchInput.trim()) {
      next.set("q", searchInput.trim());
    } else {
      next.delete("q");
    }
    setSearchParams(next);
  }

  return (
    <div>
      <div className="page-header">
        <h1>Knowledge Base</h1>
        <Link to="/kb/new" className="primary">New article</Link>
      </div>

      <form onSubmit={onSearch} className="kb-search-row">
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search articles..."
          className="kb-search-input"
        />
        <button type="submit" className="secondary">Search</button>
        {activeQ ? (
          <button
            type="button"
            className="muted small"
            onClick={() => {
              setSearchInput("");
              const next = new URLSearchParams(searchParams);
              next.delete("q");
              setSearchParams(next);
            }}
          >
            Clear
          </button>
        ) : null}
      </form>

      {tags.length > 0 ? (
        <div className="kb-tag-row">
          {tags.map((t) => (
            <TagChip
              key={t.slug}
              tag={t}
              active={activeTag === t.slug}
              onClick={() => onTagClick(t.slug)}
            />
          ))}
        </div>
      ) : null}

      {isLoading ? <div className="muted">Loading...</div> : null}
      {error ? <div className="error-box">Failed to load articles</div> : null}

      {!isLoading && articles.length === 0 ? (
        <div className="empty-state">
          <p>No articles yet.</p>
          <Link to="/kb/new">Write the first one</Link>
        </div>
      ) : null}

      <div className="kb-article-list">
        {articles.map((a) => (
          <ArticleRow key={a.id} article={a} />
        ))}
      </div>
    </div>
  );
}
