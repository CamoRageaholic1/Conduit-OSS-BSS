import { useNavigate, useSearchParams, Link } from "react-router-dom";

import { useCreateKbArticle } from "../../api/hooks";
import { ArticleForm } from "./ArticleForm";
import type { KbArticleCreateInput } from "../../api/types";

export function NewArticle() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const create = useCreateKbArticle();
  const prefillTitle = searchParams.get("title") ?? undefined;

  const onSubmit = (values: KbArticleCreateInput) => {
    create.mutate(values, {
      onSuccess: (res) => navigate(`/kb/${res.data.slug}`),
    });
  };

  return (
    <div>
      <div className="page-header">
        <Link to="/kb" className="muted small">Knowledge Base</Link>
        <h1>New Article</h1>
      </div>
      <ArticleForm
        initial={prefillTitle ? { title: prefillTitle } : undefined}
        onSubmit={onSubmit as (v: KbArticleCreateInput | import("../../api/types").KbArticlePatchInput) => void}
        isPending={create.isPending}
        submitLabel="Create article"
        error={create.error}
      />
    </div>
  );
}
