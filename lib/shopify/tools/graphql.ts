import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { text, error } from "../utils";

export function registerGraphQLTools(server: McpServer) {
  // 81. run_graphql
  server.tool(
    "run_graphql",
    "Run a raw Shopify Admin GraphQL QUERY (read-only). Mutations are blocked — use the specific write tools (update_product, create_product, adjust_inventory, etc.) or run_mutation instead. This is a power-user tool for custom queries not covered by other tools.",
    {
      query: z.string().describe("Full GraphQL query string (queries only, no mutations)"),
      variables: z.record(z.string(), z.any()).optional().describe("Optional variables object"),
    },
    async ({ query, variables }) => {
      try {
        // Block mutations
        const normalized = query.replace(/\s+/g, " ").trim().toLowerCase();
        if (normalized.startsWith("mutation") || /^\s*mutation\b/i.test(query)) {
          return error(
            "Mutations are not allowed via run_graphql for safety. Use the specific write tools instead, or use run_mutation for arbitrary mutations:\n" +
            "  - update_product / create_product / delete_product\n" +
            "  - update_variant / create_variant / delete_variant\n" +
            "  - adjust_inventory / set_inventory\n" +
            "  - tag_order / cancel_order / create_fulfillment / create_refund\n" +
            "  - create_customer / update_customer\n" +
            "  - set_metafield / delete_metafield\n" +
            "  - create_collection / update_collection / delete_collection\n" +
            "  - create_discount_code / create_automatic_discount\n" +
            "  - run_mutation (for arbitrary mutations)"
          );
        }

        const data = await shopifyGraphQL(query, variables);

        return text(JSON.stringify(data, null, 2));
      } catch (e: any) {
        return error(`GraphQL error: ${e.message}`);
      }
    }
  );

  // 82. run_mutation
  server.tool(
    "run_mutation",
    "⚠️ This executes an ARBITRARY mutation against the Shopify Admin API. Only use for operations not covered by other write tools. Confirm with user first. This tool MODIFIES data in the Shopify store.",
    {
      mutation: z.string().describe("Full GraphQL mutation string"),
      variables: z.record(z.string(), z.any()).optional().describe("Optional variables object"),
    },
    async ({ mutation, variables }) => {
      try {
        // Validate it's actually a mutation
        const normalized = mutation.replace(/\s+/g, " ").trim().toLowerCase();
        if (!normalized.startsWith("mutation") && !/^\s*mutation\b/i.test(mutation)) {
          return error(
            "This tool is for mutations only. For queries, use run_graphql instead."
          );
        }

        const data = await shopifyGraphQL(mutation, variables);

        return text(JSON.stringify(data, null, 2));
      } catch (e: any) {
        return error(`Mutation error: ${e.message}`);
      }
    }
  );
}
