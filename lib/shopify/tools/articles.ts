import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerArticleTools(server: McpServer) {
  // 62. search_articles
  server.tool(
    "search_articles",
    "Search and list blog articles.",
    {
      query: z.string().optional().describe("Search query (title, author, blog)"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
      sortKey: z.enum(["TITLE", "CREATED_AT", "UPDATED_AT", "PUBLISHED_AT"]).optional().describe("Sort field"),
      reverse: z.boolean().optional().default(true).describe("Reverse sort"),
    },
    async ({ query, first, after, sortKey, reverse }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchArticles($first: Int!, $query: String, $after: String, $sortKey: ArticleSortKeys, $reverse: Boolean) {
            articles(first: $first, query: $query, after: $after, sortKey: $sortKey, reverse: $reverse) {
              edges {
                node {
                  id
                  title
                  handle
                  tags
                  isPublished
                  publishedAt
                  author { name }
                  blog { id title }
                  image { url altText }
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          {
            first: Math.min(first, 100),
            query: query || null,
            after: after || null,
            sortKey: sortKey || null,
            reverse,
          }
        );

        const articles = data.articles.edges;
        if (articles.length === 0) return text("No articles found.");

        const lines = articles.map((edge: any) => {
          const a = edge.node;
          return [
            `${a.title}`,
            `  ID: ${a.id}`,
            `  Handle: ${a.handle}`,
            `  Blog: ${a.blog?.title || "N/A"}`,
            `  Author: ${a.author?.name || "N/A"}`,
            `  Published: ${a.isPublished ? formatDate(a.publishedAt) : "Draft"}`,
            `  Tags: ${a.tags?.length ? a.tags.join(", ") : "None"}`,
          ].join("\n");
        });

        const pageInfo = data.articles.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, articles.length, "articles"));
      } catch (e: any) {
        return error(`Error searching articles: ${e.message}`);
      }
    }
  );

  // 63. get_article
  server.tool(
    "get_article",
    "Get full details for a specific blog article by ID.",
    {
      id: z.string().describe("Article GID (e.g. \"gid://shopify/Article/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetArticle($id: ID!) {
            article(id: $id) {
              id
              title
              handle
              body
              summary
              tags
              isPublished
              publishedAt
              createdAt
              updatedAt
              author { name }
              blog { id title }
              image { url altText }
              seo { title description }
              metafields(first: 20) {
                edges { node { namespace key value type } }
              }
            }
          }`,
          { id: toGid("Article", id) }
        );

        const a = data.article;
        if (!a) return text("Article not found.");

        const lines = [
          `# ${a.title}`,
          `ID: ${a.id}`,
          `Handle: ${a.handle}`,
          `Blog: ${a.blog?.title || "N/A"} (${a.blog?.id || "N/A"})`,
          `Author: ${a.author?.name || "N/A"}`,
          `Published: ${a.isPublished ? formatDate(a.publishedAt) : "Draft"}`,
          `Created: ${formatDate(a.createdAt)} | Updated: ${formatDate(a.updatedAt)}`,
          `Tags: ${a.tags?.length ? a.tags.join(", ") : "None"}`,
          ``,
          `## SEO`,
          `  Title: ${a.seo?.title || "(uses article title)"}`,
          `  Description: ${a.seo?.description || "(none)"}`,
          ``,
          a.summary ? `## Summary\n${a.summary}\n` : null,
          `## Body`,
          a.body || "(no content)",
        ].filter(Boolean) as string[];

        if (a.image?.url) {
          lines.push(``, `## Image`, `  ${a.image.altText || "(no alt)"}: ${a.image.url}`);
        }

        const mf = a.metafields?.edges || [];
        if (mf.length > 0) {
          lines.push(``, `## Metafields`);
          for (const { node: m } of mf) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting article: ${e.message}`);
      }
    }
  );

  // 64. create_article
  server.tool(
    "create_article",
    "Create a new blog article. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      blogId: z.string().describe("Blog GID (e.g. \"gid://shopify/Blog/123\" or just \"123\")"),
      title: z.string().describe("Article title"),
      body: z.string().optional().describe("Article body (HTML)"),
      summary: z.string().optional().describe("Article summary/excerpt"),
      tags: z.array(z.string()).optional().describe("Tags"),
      isPublished: z.boolean().optional().default(true).describe("Whether to publish immediately (default true)"),
      publishedAt: z.string().optional().describe("Publish date (ISO 8601). Defaults to now if published."),
      author: z.string().optional().describe("Author name"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
      image: z.object({
        src: z.string().describe("Image URL"),
        altText: z.string().optional().describe("Alt text"),
      }).optional().describe("Featured image"),
    },
    async ({ blogId, title, body, summary, tags, isPublished, publishedAt, author, seoTitle, seoDescription, image }) => {
      try {
        const article: Record<string, any> = {
          blog: { id: toGid("Blog", blogId) },
          title,
          isPublished: isPublished ?? true,
        };
        if (body) article.body = body;
        if (summary) article.summary = summary;
        if (tags) article.tags = tags;
        if (publishedAt) article.publishedAt = publishedAt;
        if (author) article.author = { name: author };
        if (image) article.image = image;
        if (seoTitle || seoDescription) {
          article.seo = {};
          if (seoTitle) article.seo.title = seoTitle;
          if (seoDescription) article.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation CreateArticle($article: ArticleCreateInput!) {
            articleCreate(article: $article) {
              article {
                id
                title
                handle
                isPublished
                blog { title }
                createdAt
              }
              userErrors { field message }
            }
          }`,
          { article }
        );

        const { article: a, userErrors } = data.articleCreate;
        if (userErrors?.length > 0) {
          return error(`Article creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Article created successfully!`,
          `  Title: ${a.title}`,
          `  ID: ${a.id}`,
          `  Handle: ${a.handle}`,
          `  Blog: ${a.blog?.title || "N/A"}`,
          `  Published: ${a.isPublished ? "Yes" : "No"}`,
          `  Created: ${formatDate(a.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating article: ${e.message}`);
      }
    }
  );

  // 65. update_article
  server.tool(
    "update_article",
    "Update an existing blog article. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Article GID"),
      title: z.string().optional().describe("New title"),
      body: z.string().optional().describe("New body (HTML)"),
      summary: z.string().optional().describe("New summary"),
      tags: z.array(z.string()).optional().describe("Tags (replaces all)"),
      isPublished: z.boolean().optional().describe("Published status"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
      image: z.object({
        src: z.string().describe("Image URL"),
        altText: z.string().optional().describe("Alt text"),
      }).optional().describe("Featured image"),
    },
    async ({ id, title, body, summary, tags, isPublished, seoTitle, seoDescription, image }) => {
      try {
        const article: Record<string, any> = {};
        if (title !== undefined) article.title = title;
        if (body !== undefined) article.body = body;
        if (summary !== undefined) article.summary = summary;
        if (tags !== undefined) article.tags = tags;
        if (isPublished !== undefined) article.isPublished = isPublished;
        if (image) article.image = image;
        if (seoTitle !== undefined || seoDescription !== undefined) {
          article.seo = {};
          if (seoTitle !== undefined) article.seo.title = seoTitle;
          if (seoDescription !== undefined) article.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation UpdateArticle($id: ID!, $article: ArticleUpdateInput!) {
            articleUpdate(id: $id, article: $article) {
              article {
                id
                title
                handle
                isPublished
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { id: toGid("Article", id), article }
        );

        const { article: a, userErrors } = data.articleUpdate;
        if (userErrors?.length > 0) {
          return error(`Article update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Article updated successfully!`,
          `  Title: ${a.title}`,
          `  ID: ${a.id}`,
          `  Handle: ${a.handle}`,
          `  Published: ${a.isPublished ? "Yes" : "No"}`,
          `  Updated: ${formatDate(a.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating article: ${e.message}`);
      }
    }
  );
}
