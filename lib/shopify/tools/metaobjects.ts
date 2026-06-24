import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerMetaobjectTools(server: McpServer) {
  // 48. search_metaobjects
  server.tool(
    "search_metaobjects",
    "Search metaobjects by type. Metaobjects are custom content entries defined by a metaobject definition.",
    {
      type: z.string().describe("Metaobject type (e.g. \"color_swatch\", \"size_guide\")"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
      sortKey: z.string().optional().describe("Sort key"),
      query: z.string().optional().describe("Search query"),
    },
    async ({ type, first, after, sortKey, query }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchMetaobjects($type: String!, $first: Int!, $after: String, $sortKey: String, $query: String) {
            metaobjects(type: $type, first: $first, after: $after, sortKey: $sortKey, query: $query) {
              edges {
                node {
                  id
                  handle
                  type
                  displayName
                  updatedAt
                  fields {
                    key
                    value
                    type
                  }
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          {
            type,
            first: Math.min(first, 100),
            after: after || null,
            sortKey: sortKey || null,
            query: query || null,
          }
        );

        const metaobjects = data.metaobjects.edges;
        if (metaobjects.length === 0) {
          return text(`No metaobjects found of type "${type}".`);
        }

        const lines = [`# Metaobjects: ${type}`, ``];
        for (const { node: mo } of metaobjects) {
          lines.push(
            `${mo.displayName || mo.handle}`,
            `  ID: ${mo.id}`,
            `  Handle: ${mo.handle}`,
            `  Updated: ${formatDate(mo.updatedAt)}`,
          );
          for (const field of mo.fields || []) {
            const val = field.value?.length > 100 ? field.value.substring(0, 100) + "..." : field.value;
            lines.push(`  ${field.key} (${field.type}): ${val || "(empty)"}`);
          }
          lines.push("");
        }

        const pageInfo = data.metaobjects.pageInfo;
        lines.push(paginationInfo(pageInfo, metaobjects.length, "metaobjects"));
        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error searching metaobjects: ${e.message}`);
      }
    }
  );

  // 49. get_metaobject
  server.tool(
    "get_metaobject",
    "Get a specific metaobject by ID, with all its fields.",
    {
      id: z.string().describe("Metaobject GID (e.g. \"gid://shopify/Metaobject/123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetMetaobject($id: ID!) {
            metaobject(id: $id) {
              id
              handle
              type
              displayName
              createdAt
              updatedAt
              fields {
                key
                value
                type
                reference {
                  ... on Node { id }
                }
              }
            }
          }`,
          { id }
        );

        const mo = data.metaobject;
        if (!mo) return text("Metaobject not found.");

        const lines = [
          `# ${mo.displayName || mo.handle}`,
          `ID: ${mo.id}`,
          `Type: ${mo.type}`,
          `Handle: ${mo.handle}`,
          `Created: ${formatDate(mo.createdAt)} | Updated: ${formatDate(mo.updatedAt)}`,
          ``,
          `## Fields`,
        ];

        for (const field of mo.fields || []) {
          lines.push(`  ${field.key} (${field.type}): ${field.value || "(empty)"}`);
          if (field.reference?.id) {
            lines.push(`    Reference: ${field.reference.id}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting metaobject: ${e.message}`);
      }
    }
  );

  // 50. create_metaobject
  server.tool(
    "create_metaobject",
    "Create a new metaobject entry. ⚠️ This tool MODIFIES data in the Shopify store. The metaobject definition must already exist.",
    {
      type: z.string().describe("Metaobject type (e.g. \"color_swatch\")"),
      handle: z.string().optional().describe("Handle (URL slug). Auto-generated if omitted."),
      fields: z.array(z.object({
        key: z.string().describe("Field key"),
        value: z.string().describe("Field value"),
      })).describe("Field values to set"),
    },
    async ({ type, handle, fields }) => {
      try {
        const metaobject: Record<string, any> = {
          type,
          fields: fields.map((f) => ({ key: f.key, value: f.value })),
        };
        if (handle) metaobject.handle = handle;

        const data = await shopifyGraphQL(
          `mutation CreateMetaobject($metaobject: MetaobjectCreateInput!) {
            metaobjectCreate(metaobject: $metaobject) {
              metaobject {
                id
                handle
                type
                displayName
                fields { key value type }
              }
              userErrors { field message }
            }
          }`,
          { metaobject }
        );

        const { metaobject: mo, userErrors } = data.metaobjectCreate;
        if (userErrors?.length > 0) {
          return error(`Metaobject creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const lines = [
          `Metaobject created successfully!`,
          `  ID: ${mo.id}`,
          `  Type: ${mo.type}`,
          `  Handle: ${mo.handle}`,
          `  Display Name: ${mo.displayName || "N/A"}`,
          ``,
          `  Fields:`,
        ];
        for (const f of mo.fields || []) {
          lines.push(`    ${f.key} (${f.type}): ${f.value || "(empty)"}`);
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error creating metaobject: ${e.message}`);
      }
    }
  );

  // 51. update_metaobject
  server.tool(
    "update_metaobject",
    "Update an existing metaobject's fields. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Metaobject GID"),
      handle: z.string().optional().describe("New handle"),
      fields: z.array(z.object({
        key: z.string().describe("Field key"),
        value: z.string().describe("New field value"),
      })).describe("Fields to update"),
    },
    async ({ id, handle, fields }) => {
      try {
        const metaobject: Record<string, any> = {
          fields: fields.map((f) => ({ key: f.key, value: f.value })),
        };
        if (handle) metaobject.handle = handle;

        const data = await shopifyGraphQL(
          `mutation UpdateMetaobject($id: ID!, $metaobject: MetaobjectUpdateInput!) {
            metaobjectUpdate(id: $id, metaobject: $metaobject) {
              metaobject {
                id
                handle
                type
                displayName
                fields { key value type }
              }
              userErrors { field message }
            }
          }`,
          { id, metaobject }
        );

        const { metaobject: mo, userErrors } = data.metaobjectUpdate;
        if (userErrors?.length > 0) {
          return error(`Metaobject update failed:\n${formatUserErrors(userErrors)}`);
        }

        const lines = [
          `Metaobject updated successfully!`,
          `  ID: ${mo.id}`,
          `  Type: ${mo.type}`,
          `  Handle: ${mo.handle}`,
          ``,
          `  Fields:`,
        ];
        for (const f of mo.fields || []) {
          lines.push(`    ${f.key} (${f.type}): ${f.value || "(empty)"}`);
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error updating metaobject: ${e.message}`);
      }
    }
  );
}
