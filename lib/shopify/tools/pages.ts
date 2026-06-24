import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerPageTools(server: McpServer) {
  // 57. search_pages
  server.tool(
    "search_pages",
    "Search and list pages (About Us, Contact, FAQ, etc.).",
    {
      query: z.string().optional().describe("Search query (title, handle)"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchPages($first: Int!, $query: String, $after: String) {
            pages(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  title
                  handle
                  isPublished
                  createdAt
                  updatedAt
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: query || null, after: after || null }
        );

        const pages = data.pages.edges;
        if (pages.length === 0) return text("No pages found.");

        const lines = pages.map((edge: any) => {
          const p = edge.node;
          return [
            `${p.title}`,
            `  ID: ${p.id}`,
            `  Handle: ${p.handle}`,
            `  Published: ${p.isPublished ? "Yes" : "No"}`,
            `  Updated: ${formatDate(p.updatedAt)}`,
          ].join("\n");
        });

        const pageInfo = data.pages.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, pages.length, "pages"));
      } catch (e: any) {
        return error(`Error searching pages: ${e.message}`);
      }
    }
  );

  // 58. get_page
  server.tool(
    "get_page",
    "Get full details for a specific page by ID, including body HTML, SEO, and metafields.",
    {
      id: z.string().describe("Page GID (e.g. \"gid://shopify/Page/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetPage($id: ID!) {
            page(id: $id) {
              id
              title
              handle
              body
              bodySummary
              isPublished
              publishedAt
              createdAt
              updatedAt
              seo { title description }
              metafields(first: 20) {
                edges { node { namespace key value type } }
              }
            }
          }`,
          { id: toGid("Page", id) }
        );

        const p = data.page;
        if (!p) return text("Page not found.");

        const lines = [
          `# ${p.title}`,
          `ID: ${p.id}`,
          `Handle: ${p.handle}`,
          `Published: ${p.isPublished ? "Yes" : "No"}${p.publishedAt ? ` (${formatDate(p.publishedAt)})` : ""}`,
          `Created: ${formatDate(p.createdAt)} | Updated: ${formatDate(p.updatedAt)}`,
          ``,
          `## SEO`,
          `  Title: ${p.seo?.title || "(uses page title)"}`,
          `  Description: ${p.seo?.description || "(none)"}`,
          ``,
          `## Body`,
          p.body || "(no content)",
        ];

        const mf = p.metafields?.edges || [];
        if (mf.length > 0) {
          lines.push(``, `## Metafields`);
          for (const { node: m } of mf) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting page: ${e.message}`);
      }
    }
  );

  // 59. create_page
  server.tool(
    "create_page",
    "Create a new page. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      title: z.string().describe("Page title"),
      body: z.string().optional().describe("Page body (HTML)"),
      isPublished: z.boolean().optional().default(true).describe("Whether the page is published (default true)"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
    },
    async ({ title, body, isPublished, seoTitle, seoDescription }) => {
      try {
        const page: Record<string, any> = {
          title,
          isPublished: isPublished ?? true,
        };
        if (body) page.body = body;
        if (seoTitle || seoDescription) {
          page.seo = {};
          if (seoTitle) page.seo.title = seoTitle;
          if (seoDescription) page.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation CreatePage($page: PageCreateInput!) {
            pageCreate(page: $page) {
              page {
                id
                title
                handle
                isPublished
                createdAt
              }
              userErrors { field message }
            }
          }`,
          { page }
        );

        const { page: p, userErrors } = data.pageCreate;
        if (userErrors?.length > 0) {
          return error(`Page creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Page created successfully!`,
          `  Title: ${p.title}`,
          `  ID: ${p.id}`,
          `  Handle: ${p.handle}`,
          `  Published: ${p.isPublished ? "Yes" : "No"}`,
          `  Created: ${formatDate(p.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating page: ${e.message}`);
      }
    }
  );

  // 60. update_page
  server.tool(
    "update_page",
    "Update an existing page. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Page GID"),
      title: z.string().optional().describe("New title"),
      body: z.string().optional().describe("New body (HTML)"),
      isPublished: z.boolean().optional().describe("Published status"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
    },
    async ({ id, title, body, isPublished, seoTitle, seoDescription }) => {
      try {
        const page: Record<string, any> = {};
        if (title !== undefined) page.title = title;
        if (body !== undefined) page.body = body;
        if (isPublished !== undefined) page.isPublished = isPublished;
        if (seoTitle !== undefined || seoDescription !== undefined) {
          page.seo = {};
          if (seoTitle !== undefined) page.seo.title = seoTitle;
          if (seoDescription !== undefined) page.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation UpdatePage($id: ID!, $page: PageUpdateInput!) {
            pageUpdate(id: $id, page: $page) {
              page {
                id
                title
                handle
                isPublished
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { id: toGid("Page", id), page }
        );

        const { page: p, userErrors } = data.pageUpdate;
        if (userErrors?.length > 0) {
          return error(`Page update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Page updated successfully!`,
          `  Title: ${p.title}`,
          `  ID: ${p.id}`,
          `  Handle: ${p.handle}`,
          `  Published: ${p.isPublished ? "Yes" : "No"}`,
          `  Updated: ${formatDate(p.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating page: ${e.message}`);
      }
    }
  );

  // 61. delete_page
  server.tool(
    "delete_page",
    "Delete a page. ⚠️ IRREVERSIBLE — this permanently removes the page.",
    {
      id: z.string().describe("Page GID"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeletePage($id: ID!) {
            pageDelete(id: $id) {
              deletedPageId
              userErrors { field message }
            }
          }`,
          { id: toGid("Page", id) }
        );

        const { deletedPageId, userErrors } = data.pageDelete;
        if (userErrors?.length > 0) {
          return error(`Page deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Page deleted successfully. Deleted ID: ${deletedPageId}`);
      } catch (e: any) {
        return error(`Error deleting page: ${e.message}`);
      }
    }
  );
}
