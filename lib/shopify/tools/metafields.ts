import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatUserErrors, text, error } from "../utils";

export function registerMetafieldTools(server: McpServer) {
  // 45. get_metafields
  server.tool(
    "get_metafields",
    "Get metafields for any resource (product, variant, collection, customer, order, etc.) by its GID.",
    {
      ownerId: z.string().describe("Owner GID (e.g. \"gid://shopify/Product/123\")"),
      namespace: z.string().optional().describe("Filter by namespace"),
      first: z.number().optional().default(50).describe("Number of metafields to return (default 50)"),
    },
    async ({ ownerId, namespace, first }) => {
      try {
        const query = namespace
          ? `query GetMetafields($ownerId: ID!, $namespace: String!, $first: Int!) {
              node(id: $ownerId) {
                id
                ... on HasMetafields {
                  metafields(namespace: $namespace, first: $first) {
                    edges {
                      node {
                        id
                        namespace
                        key
                        value
                        type
                        createdAt
                        updatedAt
                      }
                    }
                  }
                }
              }
            }`
          : `query GetMetafields($ownerId: ID!, $first: Int!) {
              node(id: $ownerId) {
                id
                ... on HasMetafields {
                  metafields(first: $first) {
                    edges {
                      node {
                        id
                        namespace
                        key
                        value
                        type
                        createdAt
                        updatedAt
                      }
                    }
                  }
                }
              }
            }`;

        const variables: Record<string, any> = { ownerId, first: Math.min(first, 100) };
        if (namespace) variables.namespace = namespace;

        const data = await shopifyGraphQL(query, variables);

        const node = data.node;
        if (!node) return text("Resource not found.");

        const metafields = node.metafields?.edges || [];
        if (metafields.length === 0) {
          return text(`No metafields found for ${ownerId}${namespace ? ` in namespace "${namespace}"` : ""}.`);
        }

        const lines = [`# Metafields for ${ownerId}`, ``];
        for (const { node: m } of metafields) {
          lines.push(
            `${m.namespace}.${m.key}`,
            `  ID: ${m.id}`,
            `  Type: ${m.type}`,
            `  Value: ${m.value}`,
            ``
          );
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting metafields: ${e.message}`);
      }
    }
  );

  // 46. set_metafield
  server.tool(
    "set_metafield",
    "Set or update a metafield on any resource (product, variant, collection, customer, order, etc.). ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      ownerId: z.string().describe("Owner GID (e.g. \"gid://shopify/Product/123\")"),
      namespace: z.string().describe("Metafield namespace (e.g. \"custom\")"),
      key: z.string().describe("Metafield key (e.g. \"warranty_years\")"),
      value: z.string().describe("Metafield value"),
      type: z.string().describe("Metafield type (e.g. \"single_line_text_field\", \"number_integer\", \"json\", \"boolean\", \"url\", \"rich_text_field\")"),
    },
    async ({ ownerId, namespace, key, value, type }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation SetMetafield($metafields: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $metafields) {
              metafields {
                id
                namespace
                key
                value
                type
              }
              userErrors { field message }
            }
          }`,
          {
            metafields: [{ ownerId, namespace, key, value, type }],
          }
        );

        const { metafields, userErrors } = data.metafieldsSet;
        if (userErrors?.length > 0) {
          return error(`Metafield update failed:\n${formatUserErrors(userErrors)}`);
        }

        const mf = metafields?.[0];
        return text([
          `Metafield set successfully!`,
          `  ID: ${mf?.id}`,
          `  ${mf?.namespace}.${mf?.key} (${mf?.type}): ${mf?.value}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error setting metafield: ${e.message}`);
      }
    }
  );

  // 47. delete_metafield
  server.tool(
    "delete_metafield",
    "Delete a metafield by its ID. ⚠️ IRREVERSIBLE — this permanently removes the metafield.",
    {
      metafieldId: z.string().describe("Metafield GID (e.g. \"gid://shopify/Metafield/123\")"),
    },
    async ({ metafieldId }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteMetafield($input: MetafieldDeleteInput!) {
            metafieldDelete(input: $input) {
              deletedId
              userErrors { field message }
            }
          }`,
          { input: { id: metafieldId } }
        );

        const { deletedId, userErrors } = data.metafieldDelete;
        if (userErrors?.length > 0) {
          return error(`Metafield deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Metafield deleted successfully. Deleted ID: ${deletedId}`);
      } catch (e: any) {
        return error(`Error deleting metafield: ${e.message}`);
      }
    }
  );
}
