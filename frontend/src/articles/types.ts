import type { components } from "../api/schema";

export type ArticleGroup = components["schemas"]["ArticleGroupResponse"];
export type ArticleSection = components["schemas"]["ArticleSectionResponse"];

/** Reading shape shared by species articles (About) and taxon articles (#/taxonomy/<wfo-id>). */
export interface ReadableArticle {
  title: string;
  language: string;
  introduction: string;
  groups: ArticleGroup[];
  source_url: string;
  revision_at: string;
  retrieved_at: string;
  licence_label: string;
  licence_url: string;
}

export interface ContentsEntry {
  id: string;
  label: string;
}
