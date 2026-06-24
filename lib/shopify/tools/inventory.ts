import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, paginationInfo, text, error } from "../utils";

export function registerInventoryTools(server: McpServer) {
  // 34. get_inventory_levels
  server.tool(
    "get_inventory_levels",
    "Get inventory levels for a specific product's variants across locations, or all items at a specific location.",
    {
      productId: z.string().optional().describe("Product GID to get inventory for all its variants"),
      locationId: z.string().optional().describe("Location GID to get all inventory at that location"),
      first: z.number().optional().default(50).describe("Number of results (default 50)"),
    },
    async ({ productId, locationId, first }) => {
      try {
        if (!productId && !locationId) {
          return error("Provide either a productId or locationId.");
        }

        if (productId) {
          const data = await shopifyGraphQL(
            `query ProductInventory($id: ID!) {
              product(id: $id) {
                title
                variants(first: 100) {
                  edges {
                    node {
                      id
                      title
                      sku
                      inventoryQuantity
                      inventoryItem {
                        id
                        inventoryLevels(first: 10) {
                          edges {
                            node {
                              location { id name }
                              quantities(names: ["available", "committed", "on_hand"]) {
                                name
                                quantity
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }`,
            { id: toGid("Product", productId) }
          );

          const product = data.product;
          if (!product) return text("Product not found.");

          const lines = [`# Inventory: ${product.title}`, ``];
          for (const { node: v } of product.variants.edges) {
            lines.push(`## ${v.title} (SKU: ${v.sku || "N/A"})`);
            lines.push(`  Variant ID: ${v.id}`);
            lines.push(`  Inventory Item ID: ${v.inventoryItem?.id || "N/A"}`);
            lines.push(`  Total Quantity: ${v.inventoryQuantity}`);

            const levels = v.inventoryItem?.inventoryLevels?.edges || [];
            for (const { node: level } of levels) {
              const quantities = (level.quantities || [])
                .map((q: any) => `${q.name}: ${q.quantity}`)
                .join(", ");
              lines.push(`    ${level.location.name} (${level.location.id}): ${quantities}`);
            }
            lines.push("");
          }

          return text(lines.join("\n"));
        }

        const data = await shopifyGraphQL(
          `query LocationInventory($id: ID!, $first: Int!) {
            location(id: $id) {
              name
              inventoryLevels(first: $first) {
                edges {
                  node {
                    quantities(names: ["available", "committed", "on_hand"]) {
                      name
                      quantity
                    }
                    item {
                      id
                      sku
                      variant { id title product { title } }
                    }
                  }
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: toGid("Location", locationId!), first: Math.min(first, 100) }
        );

        const location = data.location;
        if (!location) return text("Location not found.");

        const lines = [`# Inventory at ${location.name}`, ``];
        const levels = location.inventoryLevels?.edges || [];
        for (const { node: level } of levels) {
          const item = level.item;
          const productTitle = item?.variant?.product?.title || "Unknown Product";
          const variant = item?.variant?.title || "";
          const quantities = (level.quantities || [])
            .map((q: any) => `${q.name}: ${q.quantity}`)
            .join(", ");
          lines.push(`${productTitle} — ${variant} (SKU: ${item?.sku || "N/A"}): ${quantities}`);
          lines.push(`  Inventory Item ID: ${item?.id || "N/A"}`);
        }

        const pageInfo = location.inventoryLevels?.pageInfo;
        if (pageInfo) {
          lines.push(paginationInfo(pageInfo, levels.length, "inventory items"));
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting inventory levels: ${e.message}`);
      }
    }
  );

  // 35. get_locations
  server.tool(
    "get_locations",
    "Get all locations (warehouses, stores, etc.) in the Shopify store.",
    {},
    async () => {
      try {
        const data = await shopifyGraphQL(
          `query GetLocations {
            locations(first: 50) {
              edges {
                node {
                  id
                  name
                  isActive
                  fulfillmentService { serviceName }
                  address {
                    address1
                    address2
                    city
                    province
                    country
                    zip
                    formatted
                  }
                }
              }
            }
          }`
        );

        const locations = data.locations.edges;
        if (locations.length === 0) return text("No locations found.");

        const lines: string[] = [`# Locations (${locations.length})`, ``];
        for (const { node: loc } of locations) {
          lines.push(
            `${loc.name} ${loc.isActive ? "(active)" : "(inactive)"}`,
            `  ID: ${loc.id}`,
            `  Address: ${loc.address?.formatted?.join(", ") || "N/A"}`,
          );
          if (loc.fulfillmentService) {
            lines.push(`  Fulfillment Service: ${loc.fulfillmentService.serviceName}`);
          }
          lines.push(``);
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting locations: ${e.message}`);
      }
    }
  );

  // 36. adjust_inventory
  server.tool(
    "adjust_inventory",
    "Adjust inventory quantity for a variant at a specific location. Use positive delta to add stock, negative to subtract. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      inventoryItemId: z.string().describe("Inventory Item GID (from get_inventory_levels or get_product)"),
      locationId: z.string().describe("Location GID"),
      delta: z.number().describe("Quantity change: positive to add, negative to subtract"),
      reason: z.string().optional().describe("Reason for adjustment (e.g. \"correction\", \"received\", \"damaged\")"),
    },
    async ({ inventoryItemId, locationId, delta, reason }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation AdjustInventory($input: InventoryAdjustQuantitiesInput!) {
            inventoryAdjustQuantities(input: $input) {
              inventoryAdjustmentGroup {
                reason
                changes {
                  name
                  delta
                  quantityAfterChange
                  location { name }
                  item { id sku variant { title product { title } } }
                }
              }
              userErrors { field message }
            }
          }`,
          {
            input: {
              reason: reason || "correction",
              name: "available",
              changes: [
                {
                  inventoryItemId: toGid("InventoryItem", inventoryItemId),
                  locationId: toGid("Location", locationId),
                  delta,
                },
              ],
            },
          }
        );

        const result = data.inventoryAdjustQuantities;
        if (result.userErrors?.length > 0) {
          return error(`Inventory adjustment failed:\n${result.userErrors.map((e: any) => `  ${e.field?.join(".")}: ${e.message}`).join("\n")}`);
        }

        const changes = result.inventoryAdjustmentGroup?.changes || [];
        if (changes.length === 0) {
          return text("Inventory adjusted but no change details returned.");
        }

        const c = changes[0];
        return text([
          `Inventory adjusted successfully!`,
          `  Product: ${c.item?.variant?.product?.title || "N/A"} — ${c.item?.variant?.title || "N/A"}`,
          `  SKU: ${c.item?.sku || "N/A"}`,
          `  Location: ${c.location?.name || "N/A"}`,
          `  Change: ${delta > 0 ? "+" : ""}${c.delta}`,
          `  New Available Quantity: ${c.quantityAfterChange}`,
          `  Reason: ${result.inventoryAdjustmentGroup?.reason || reason || "correction"}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error adjusting inventory: ${e.message}`);
      }
    }
  );

  // 37. set_inventory
  server.tool(
    "set_inventory",
    "Set the exact inventory quantity for an item at a location (absolute value, not a delta). ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      inventoryItemId: z.string().describe("Inventory Item GID"),
      locationId: z.string().describe("Location GID"),
      quantity: z.number().describe("The exact quantity to set"),
      reason: z.string().optional().describe("Reason for the change"),
    },
    async ({ inventoryItemId, locationId, quantity, reason }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation SetInventory($input: InventorySetQuantitiesInput!) {
            inventorySetQuantities(input: $input) {
              inventoryAdjustmentGroup {
                reason
                changes {
                  name
                  delta
                  quantityAfterChange
                  location { name }
                  item { id sku variant { title product { title } } }
                }
              }
              userErrors { field message }
            }
          }`,
          {
            input: {
              reason: reason || "correction",
              name: "available",
              ignoreCompareQuantity: true,
              quantities: [
                {
                  inventoryItemId: toGid("InventoryItem", inventoryItemId),
                  locationId: toGid("Location", locationId),
                  quantity,
                },
              ],
            },
          }
        );

        const result = data.inventorySetQuantities;
        if (result.userErrors?.length > 0) {
          return error(`Set inventory failed:\n${result.userErrors.map((e: any) => `  ${e.field?.join(".")}: ${e.message}`).join("\n")}`);
        }

        const changes = result.inventoryAdjustmentGroup?.changes || [];
        if (changes.length === 0) {
          return text(`Inventory set to ${quantity} (no change details returned).`);
        }

        const c = changes[0];
        return text([
          `Inventory set successfully!`,
          `  Product: ${c.item?.variant?.product?.title || "N/A"} — ${c.item?.variant?.title || "N/A"}`,
          `  SKU: ${c.item?.sku || "N/A"}`,
          `  Location: ${c.location?.name || "N/A"}`,
          `  New Available Quantity: ${c.quantityAfterChange}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error setting inventory: ${e.message}`);
      }
    }
  );
}
