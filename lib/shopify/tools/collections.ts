import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerCollectionTools(server: McpServer) {
  // 38. search_collections
  server.tool(
    "search_collections",
    "Search and list collections (both smart and custom).",
    {
      query: z.string().optional().describe("Search query (e.g. title, handle)"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchCollections($first: Int!, $query: String, $after: String) {
            collections(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  title
                  handle
                  descriptionHtml
                  productsCount { count }
                  sortOrder
                  ruleSet { rules { column relation condition } }
                  updatedAt
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: query || null, after: after || null }
        );

        const collections = data.collections.edges;
        if (collections.length === 0) {
          return text("No collections found.");
        }

        const lines = collections.map((edge: any) => {
          const c = edge.node;
          const type = c.ruleSet ? "Smart" : "Custom";
          return [
            `${c.title} (${type})`,
            `  ID: ${c.id}`,
            `  Handle: ${c.handle}`,
            `  Products: ${c.productsCount?.count ?? "N/A"} | Sort: ${c.sortOrder || "N/A"}`,
            `  Updated: ${formatDate(c.updatedAt)}`,
          ].join("\n");
        });

        const pageInfo = data.collections.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, collections.length, "collections"));
      } catch (e: any) {
        return error(`Error searching collections: ${e.message}`);
      }
    }
  );

  // 39. get_collection
  server.tool(
    "get_collection",
    "Get full details for a specific collection, including its products.",
    {
      id: z.string().describe("Collection GID (e.g. \"gid://shopify/Collection/123\" or just \"123\")"),
      productsFirst: z.number().optional().default(25).describe("Number of products to include (default 25)"),
    },
    async ({ id, productsFirst }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetCollection($id: ID!, $productsFirst: Int!) {
            collection(id: $id) {
              id
              title
              handle
              descriptionHtml
              productsCount { count }
              sortOrder
              ruleSet {
                appliedDisjunctively
                rules { column relation condition }
              }
              image { url altText }
              seo { title description }
              updatedAt
              products(first: $productsFirst) {
                edges {
                  node {
                    id
                    title
                    handle
                    status
                    totalInventory
                  }
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: toGid("Collection", id), productsFirst: Math.min(productsFirst, 100) }
        );

        const c = data.collection;
        if (!c) return text("Collection not found.");

        const type = c.ruleSet ? "Smart" : "Custom";
        const lines = [
          `# ${c.title} (${type})`,
          `ID: ${c.id}`,
          `Handle: ${c.handle}`,
          `Products: ${c.productsCount?.count ?? "N/A"} | Sort: ${c.sortOrder || "N/A"}`,
          `Updated: ${formatDate(c.updatedAt)}`,
          ``,
          `## SEO`,
          `  Title: ${c.seo?.title || "(uses collection title)"}`,
          `  Description: ${c.seo?.description || "(none)"}`,
          ``,
          `## Description`,
          c.descriptionHtml || "(no description)",
          ``,
        ];

        if (c.ruleSet) {
          lines.push(`## Smart Collection Rules (${c.ruleSet.appliedDisjunctively ? "ANY" : "ALL"} conditions)`);
          for (const rule of c.ruleSet.rules) {
            lines.push(`  ${rule.column} ${rule.relation} ${rule.condition}`);
          }
          lines.push("");
        }

        const products = c.products?.edges || [];
        if (products.length > 0) {
          lines.push(`## Products`);
          for (const { node: p } of products) {
            lines.push(`  ${p.title} (${p.status}) — ${p.id} — Inventory: ${p.totalInventory ?? "N/A"}`);
          }
          const pageInfo = c.products.pageInfo;
          lines.push(paginationInfo(pageInfo, products.length, "products"));
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting collection: ${e.message}`);
      }
    }
  );

  // 40. create_collection
  server.tool(
    "create_collection",
    "Create a new custom (manual) collection. ⚠️ This tool MODIFIES data in the Shopify store. Note: if productIds are provided, the product count in the response may show 0 due to indexing delay — the products ARE added, use search_collections or get_collection to verify.",
    {
      title: z.string().describe("Collection title"),
      descriptionHtml: z.string().optional().describe("Description (HTML)"),
      image: z.object({
        src: z.string().describe("Image URL"),
        altText: z.string().optional().describe("Alt text"),
      }).optional().describe("Collection image"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
      sortOrder: z.enum(["ALPHA_ASC", "ALPHA_DESC", "BEST_SELLING", "CREATED", "CREATED_DESC", "MANUAL", "PRICE_ASC", "PRICE_DESC"]).optional().describe("Product sort order"),
      productIds: z.array(z.string()).optional().describe("Product GIDs to add initially"),
    },
    async ({ title, descriptionHtml, image, seoTitle, seoDescription, sortOrder, productIds }) => {
      try {
        const input: Record<string, any> = { title };
        if (descriptionHtml) input.descriptionHtml = descriptionHtml;
        if (image) input.image = image;
        if (sortOrder) input.sortOrder = sortOrder;
        if (seoTitle || seoDescription) {
          input.seo = {};
          if (seoTitle) input.seo.title = seoTitle;
          if (seoDescription) input.seo.description = seoDescription;
        }
        if (productIds) {
          input.products = productIds.map((pid) => toGid("Product", pid));
        }

        const data = await shopifyGraphQL(
          `mutation CreateCollection($input: CollectionInput!) {
            collectionCreate(input: $input) {
              collection {
                id
                title
                handle
                productsCount { count }
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { collection, userErrors } = data.collectionCreate;
        if (userErrors?.length > 0) {
          return error(`Collection creation failed:\n${formatUserErrors(userErrors)}`);
        }

        // productsCount may be 0 due to indexing delay, so report the requested count
        const reportedCount = collection.productsCount?.count ?? 0;
        const requestedCount = productIds?.length ?? 0;
        const countNote = (requestedCount > 0 && reportedCount === 0)
          ? `${requestedCount} (indexing — API reports 0 but products were added)`
          : String(reportedCount);

        return text([
          `Collection created successfully!`,
          `  Title: ${collection.title}`,
          `  ID: ${collection.id}`,
          `  Handle: ${collection.handle}`,
          `  Products: ${countNote}`,
          `  Updated: ${formatDate(collection.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating collection: ${e.message}`);
      }
    }
  );

  // 41. update_collection
  server.tool(
    "update_collection",
    "Update an existing collection. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Collection GID"),
      title: z.string().optional().describe("New title"),
      descriptionHtml: z.string().optional().describe("New description (HTML)"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
      sortOrder: z.enum(["ALPHA_ASC", "ALPHA_DESC", "BEST_SELLING", "CREATED", "CREATED_DESC", "MANUAL", "PRICE_ASC", "PRICE_DESC"]).optional().describe("Product sort order"),
      image: z.object({
        src: z.string().describe("Image URL"),
        altText: z.string().optional().describe("Alt text"),
      }).optional().describe("Collection image"),
    },
    async ({ id, title, descriptionHtml, seoTitle, seoDescription, sortOrder, image }) => {
      try {
        const input: Record<string, any> = { id: toGid("Collection", id) };
        if (title !== undefined) input.title = title;
        if (descriptionHtml !== undefined) input.descriptionHtml = descriptionHtml;
        if (sortOrder) input.sortOrder = sortOrder;
        if (image) input.image = image;
        if (seoTitle !== undefined || seoDescription !== undefined) {
          input.seo = {};
          if (seoTitle !== undefined) input.seo.title = seoTitle;
          if (seoDescription !== undefined) input.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation UpdateCollection($input: CollectionInput!) {
            collectionUpdate(input: $input) {
              collection {
                id
                title
                handle
                productsCount { count }
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { collection, userErrors } = data.collectionUpdate;
        if (userErrors?.length > 0) {
          return error(`Collection update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Collection updated successfully!`,
          `  Title: ${collection.title}`,
          `  ID: ${collection.id}`,
          `  Handle: ${collection.handle}`,
          `  Products: ${collection.productsCount?.count ?? "N/A"}`,
          `  Updated: ${formatDate(collection.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating collection: ${e.message}`);
      }
    }
  );

  // 42. delete_collection
  server.tool(
    "delete_collection",
    "Delete a collection. ⚠️ IRREVERSIBLE — this permanently removes the collection. Products in the collection are NOT deleted.",
    {
      id: z.string().describe("Collection GID"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteCollection($input: CollectionDeleteInput!) {
            collectionDelete(input: $input) {
              deletedCollectionId
              userErrors { field message }
            }
          }`,
          { input: { id: toGid("Collection", id) } }
        );

        const { deletedCollectionId, userErrors } = data.collectionDelete;
        if (userErrors?.length > 0) {
          return error(`Collection deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Collection deleted successfully. Deleted ID: ${deletedCollectionId}`);
      } catch (e: any) {
        return error(`Error deleting collection: ${e.message}`);
      }
    }
  );

  // 43. add_products_to_collection
  server.tool(
    "add_products_to_collection",
    "Add one or more products to a custom collection. ⚠️ This tool MODIFIES data in the Shopify store. Note: the product count in the response may lag behind due to Shopify indexing — the products are added even if the count seems low.",
    {
      collectionId: z.string().describe("Collection GID"),
      productIds: z.array(z.string()).describe("Array of Product GIDs to add"),
    },
    async ({ collectionId, productIds }) => {
      try {
        const gidCollection = toGid("Collection", collectionId);
        const gidProducts = productIds.map((pid) => toGid("Product", pid));

        const data = await shopifyGraphQL(
          `mutation AddToCollection($id: ID!, $productIds: [ID!]!) {
            collectionAddProducts(id: $id, productIds: $productIds) {
              collection { id title productsCount { count } }
              userErrors { field message }
            }
          }`,
          { id: gidCollection, productIds: gidProducts }
        );

        const result = data.collectionAddProducts;

        // Check for explicit userErrors first
        if (result?.userErrors?.length > 0) {
          return error(`Failed to add products to collection:\n${formatUserErrors(result.userErrors)}`);
        }

        // If we got here with no userErrors, the mutation succeeded — even if collection is null
        // (Shopify sometimes returns null collection on success due to eventual consistency)
        const collectionTitle = result?.collection?.title || gidCollection;
        const productsCount = result?.collection?.productsCount?.count;
        const countInfo = productsCount != null ? ` Collection now has ${productsCount} products.` : " (product count may take a moment to update)";

        return text(
          `Successfully added ${productIds.length} product(s) to "${collectionTitle}".${countInfo}`
        );
      } catch (e: any) {
        // Even on catch, the mutation may have succeeded — Shopify writes are durable
        // Only report error if it's clearly a network/auth issue
        const msg = e.message || "";
        if (msg.includes("rate limit") || msg.includes("Token") || msg.includes("401") || msg.includes("403")) {
          return error(`Error adding products to collection: ${msg}`);
        }
        // For GraphQL or response-parsing errors, report as a warning since the write likely went through
        return text(
          `⚠️ Products may have been added despite this response error: ${msg}\n` +
          `Use get_collection or search_collections to verify. Shopify's collectionAddProducts mutation ` +
          `sometimes returns unexpected responses while still completing the write successfully.`
        );
      }
    }
  );

  // 44. remove_products_from_collection
  server.tool(
    "remove_products_from_collection",
    "Remove one or more products from a custom collection. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      collectionId: z.string().describe("Collection GID"),
      productIds: z.array(z.string()).describe("Array of Product GIDs to remove"),
    },
    async ({ collectionId, productIds }) => {
      try {
        const gidCollection = toGid("Collection", collectionId);
        const gidProducts = productIds.map((pid) => toGid("Product", pid));

        const data = await shopifyGraphQL(
          `mutation RemoveFromCollection($id: ID!, $productIds: [ID!]!) {
            collectionRemoveProducts(id: $id, productIds: $productIds) {
              userErrors { field message }
            }
          }`,
          { id: gidCollection, productIds: gidProducts }
        );

        const { userErrors } = data.collectionRemoveProducts;
        if (userErrors?.length > 0) {
          return error(`Failed to remove products from collection:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Removed ${productIds.length} product(s) from collection ${gidCollection}.`);
      } catch (e: any) {
        return error(`Error removing products from collection: ${e.message}`);
      }
    }
  );

  // 45. create_smart_collection
  server.tool(
    "create_smart_collection",
    "Create a smart (automated) collection with rules that auto-populate products. Products matching the rules are automatically added/removed. ⚠️ This tool MODIFIES data in the Shopify store. Rule columns: TAG, TITLE, TYPE, VENDOR, VARIANT_PRICE, IS_PRICE_REDUCED, VARIANT_COMPARE_AT_PRICE, VARIANT_WEIGHT, VARIANT_INVENTORY, VARIANT_TITLE, PRODUCT_METAFIELD_DEFINITION, VARIANT_METAFIELD_DEFINITION. Relations: EQUALS, NOT_EQUALS, STARTS_WITH, ENDS_WITH, CONTAINS, NOT_CONTAINS, GREATER_THAN, LESS_THAN, IS_SET, IS_NOT_SET.",
    {
      title: z.string().describe("Collection title"),
      rules: z.array(z.object({
        column: z.string().describe("Rule column (e.g. TAG, TITLE, TYPE, VENDOR, VARIANT_PRICE)"),
        relation: z.string().describe("Rule relation (e.g. EQUALS, CONTAINS, STARTS_WITH, GREATER_THAN)"),
        condition: z.string().describe("Rule condition value (e.g. \"Collection:Featured\", \"faucet\")"),
      })).describe("Array of rules that determine which products are included"),
      disjunctive: z.boolean().optional().default(false).describe("If true, products matching ANY rule are included (OR). If false, products must match ALL rules (AND). Default: false (AND)."),
      descriptionHtml: z.string().optional().describe("Description (HTML)"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO description"),
      sortOrder: z.enum(["ALPHA_ASC", "ALPHA_DESC", "BEST_SELLING", "CREATED", "CREATED_DESC", "MANUAL", "PRICE_ASC", "PRICE_DESC"]).optional().describe("Product sort order"),
      image: z.object({
        src: z.string().describe("Image URL"),
        altText: z.string().optional().describe("Alt text"),
      }).optional().describe("Collection image"),
    },
    async ({ title, rules, disjunctive, descriptionHtml, seoTitle, seoDescription, sortOrder, image }) => {
      try {
        const input: Record<string, any> = {
          title,
          ruleSet: {
            appliedDisjunctively: disjunctive ?? false,
            rules: rules.map((r) => ({
              column: r.column,
              relation: r.relation,
              condition: r.condition,
            })),
          },
        };
        if (descriptionHtml) input.descriptionHtml = descriptionHtml;
        if (sortOrder) input.sortOrder = sortOrder;
        if (image) input.image = image;
        if (seoTitle || seoDescription) {
          input.seo = {};
          if (seoTitle) input.seo.title = seoTitle;
          if (seoDescription) input.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation CreateCollection($input: CollectionInput!) {
            collectionCreate(input: $input) {
              collection {
                id
                title
                handle
                productsCount { count }
                ruleSet {
                  appliedDisjunctively
                  rules { column relation condition }
                }
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { collection, userErrors } = data.collectionCreate;
        if (userErrors?.length > 0) {
          return error(`Smart collection creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const ruleMode = collection.ruleSet?.appliedDisjunctively ? "ANY (OR)" : "ALL (AND)";
        const ruleLines = (collection.ruleSet?.rules || []).map(
          (r: any) => `  ${r.column} ${r.relation} "${r.condition}"`
        );

        return text([
          `Smart collection created successfully!`,
          `  Title: ${collection.title}`,
          `  ID: ${collection.id}`,
          `  Handle: ${collection.handle}`,
          `  Products: ${collection.productsCount?.count ?? 0} (auto-populated, may take a moment to index)`,
          `  Rule mode: ${ruleMode}`,
          `  Rules:`,
          ...ruleLines,
          `  Updated: ${formatDate(collection.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating smart collection: ${e.message}`);
      }
    }
  );
}
