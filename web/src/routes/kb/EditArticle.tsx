import { Link, useNavigate, useParams } from "react-router-dom";

import { useKbArticle, usePatchKbArticle } from "../../api/hooks";
import type { KbArticlePatchInput } from "../../api/types";
import { ArticleForm } from "./ArticleForm";

export function EditArticle() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useKbArticle(slug);
  const patch = usePatchKbArticle();

  if (isLoading) return <div className="muted">Loading...</div>;
  if (error) return <div className="error-box">Failed to load article</div>;
  if (!data) return <div>Not found</div>;

  const a = data.data;

  const onSubmit = (values: KbArticlePatchInput) => {
    if (!slug) return;
    patch.mutate(
      { slug, patch: values },
      { onSuccess: () => navigate(`/kb/${slug}`) },
    );
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to={`/kb/${slug}`} className="muted small">Back to article</Link>
          <h1>Edit: {a.title}</h1>
        </div>
      </div>
      <ArticleForm
        initial={{
          title: a.title,
          slug: a.slug,
          summary: a.summary ?? "",
          body: a.body,
          is_published: a.is_published,
          tag_slugs: a.tags.map((t) => t.slug),
        }}
        onSubmit={onSubmit as (v: import("../../api/types").KbArticleCreateInput | KbArticlePatchInput) => void}
        isPending={patch.isPending}
        submitLabel="Save changes"
        error={patch.error}
      />
    </div>
  );
}
