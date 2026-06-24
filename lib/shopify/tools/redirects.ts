import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerRedirectTools(server: McpServer) {
  // 66. search_redirects
  server.tool(
    "search_redirects",
    "Search and list URL redirects in the store.",
    {
      query: z.string().optional().describe("Search query (path or target)"),
      first: z.number().optional().default(50).describe("Number of results (default 50)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchRedirects($first: Int!, $query: String, $after: String) {
            urlRedirects(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  path
                  target
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: query || null, after: after || null }
        );

        const redirects = data.urlRedirects.edges;
        if (redirects.length === 0) return text("No redirects found.");

        const lines = redirects.map((edge: any) => {
          const r = edge.node;
          return [
            `${r.path} -> ${r.target}`,
            `  ID: ${r.id}`,
          ].join("\n");
        });

        const pageInfo = data.urlRedirects.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, redirects.length, "redirects"));
      } catch (e: any) {
        return error(`Error searching redirects: ${e.message}`);
      }
    }
  );

  // 67. create_redirect
  server.tool(
    "create_redirect",
    "Create a URL redirect. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      path: z.string().describe("Source path (e.g. \"/old-page\")"),
      target: z.string().describe("Target URL or path (e.g. \"/new-page\" or \"https://example.com\")"),
    },
    async ({ path, target }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation CreateRedirect($urlRedirect: UrlRedirectInput!) {
            urlRedirectCreate(urlRedirect: $urlRedirect) {
              urlRedirect {
                id
                path
                target
              }
              userErrors { field message }
            }
          }`,
          { urlRedirect: { path, target } }
        );

        const { urlRedirect, userErrors } = data.urlRedirectCreate;
        if (userErrors?.length > 0) {
          return error(`Redirect creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Redirect created successfully!`,
          `  ID: ${urlRedirect.id}`,
          `  ${urlRedirect.path} -> ${urlRedirect.target}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating redirect: ${e.message}`);
      }
    }
  );

  // 68. update_redirect
  server.tool(
    "update_redirect",
    "Update an existing URL redirect. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Redirect GID (e.g. \"gid://shopify/UrlRedirect/123\")"),
      target: z.string().describe("New target URL or path"),
    },
    async ({ id, target }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation UpdateRedirect($id: ID!, $urlRedirect: UrlRedirectInput!) {
            urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) {
              urlRedirect {
                id
                path
                target
              }
              userErrors { field message }
            }
          }`,
          { id, urlRedirect: { target } }
        );

        const { urlRedirect, userErrors } = data.urlRedirectUpdate;
        if (userErrors?.length > 0) {
          return error(`Redirect update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Redirect updated successfully!`,
          `  ID: ${urlRedirect.id}`,
          `  ${urlRedirect.path} -> ${urlRedirect.target}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating redirect: ${e.message}`);
      }
    }
  );

  // 69. delete_redirect
  server.tool(
    "delete_redirect",
    "Delete a URL redirect. ⚠️ IRREVERSIBLE — this permanently removes the redirect.",
    {
      id: z.string().describe("Redirect GID"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteRedirect($id: ID!) {
            urlRedirectDelete(id: $id) {
              deletedUrlRedirectId
              userErrors { field message }
            }
          }`,
          { id }
        );

        const { deletedUrlRedirectId, userErrors } = data.urlRedirectDelete;
        if (userErrors?.length > 0) {
          return error(`Redirect deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Redirect deleted successfully. Deleted ID: ${deletedUrlRedirectId}`);
      } catch (e: any) {
        return error(`Error deleting redirect: ${e.message}`);
      }
    }
  );

  // 70. bulk_create_redirects
  server.tool(
    "bulk_create_redirects",
    "Create multiple URL redirects at once. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      redirects: z.array(z.object({
        path: z.string().describe("Source path"),
        target: z.string().describe("Target URL or path"),
      })).describe("Array of redirects to create"),
    },
    async ({ redirects }) => {
      try {
        let successCount = 0;
        let errorCount = 0;
        const results: string[] = [];

        for (const redirect of redirects) {
          try {
            const data = await shopifyGraphQL(
              `mutation CreateRedirect($urlRedirect: UrlRedirectInput!) {
                urlRedirectCreate(urlRedirect: $urlRedirect) {
                  urlRedirect { id path target }
                  userErrors { field message }
                }
              }`,
              { urlRedirect: { path: redirect.path, target: redirect.target } }
            );

            const { urlRedirect, userErrors } = data.urlRedirectCreate;
            if (userErrors?.length > 0) {
              errorCount++;
              results.push(`  FAIL: ${redirect.path} -> ${redirect.target}: ${userErrors.map((e: any) => e.message).join(", ")}`);
            } else {
              successCount++;
              results.push(`  OK: ${urlRedirect.path} -> ${urlRedirect.target} (${urlRedirect.id})`);
            }
          } catch (err: any) {
            errorCount++;
            results.push(`  ERROR: ${redirect.path} -> ${redirect.target}: ${err.message}`);
          }
        }

        return text([
          `Bulk redirect creation complete: ${successCount} succeeded, ${errorCount} failed.`,
          ...results,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error in bulk redirect creation: ${e.message}`);
      }
    }
  );
}
