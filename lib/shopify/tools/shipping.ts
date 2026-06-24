import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatMoney, formatDate, text, error } from "../utils";

export function registerShippingTools(server: McpServer) {
  // 74. get_shipping_zones
  server.tool(
    "get_shipping_zones",
    "Get all shipping zones and their rates configured in the store.",
    {},
    async () => {
      try {
        const data = await shopifyGraphQL(
          `query GetShippingZones {
            deliveryProfiles(first: 10) {
              edges {
                node {
                  id
                  name
                  profileLocationGroups {
                    locationGroup {
                      id
                      locations(first: 10) {
                        edges { node { name } }
                      }
                    }
                    locationGroupZones(first: 20) {
                      edges {
                        node {
                          zone {
                            id
                            name
                            countries { code name provinces { code name } }
                          }
                          methodDefinitions(first: 20) {
                            edges {
                              node {
                                id
                                name
                                active
                                rateProvider {
                                  ... on DeliveryRateDefinition {
                                    price { amount currencyCode }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }`
        );

        const profiles = data.deliveryProfiles?.edges || [];
        if (profiles.length === 0) return text("No delivery profiles found.");

        const lines: string[] = [`# Shipping Zones & Rates`, ``];

        for (const { node: profile } of profiles) {
          lines.push(`## Profile: ${profile.name} (${profile.id})`);

          for (const plg of profile.profileLocationGroups || []) {
            const locations = plg.locationGroup?.locations?.edges?.map((e: any) => e.node.name).join(", ") || "N/A";
            lines.push(`  Shipping from: ${locations}`);

            for (const { node: zoneGroup } of plg.locationGroupZones?.edges || []) {
              const zone = zoneGroup.zone;
              const countries = (zone.countries || []).map((c: any) => c.name).join(", ");
              lines.push(``, `  ### ${zone.name}`, `    Countries: ${countries || "N/A"}`);

              const methods = zoneGroup.methodDefinitions?.edges || [];
              if (methods.length > 0) {
                lines.push(`    Rates:`);
                for (const { node: method } of methods) {
                  const price = method.rateProvider?.price;
                  const priceStr = price ? formatMoney(price) : "Carrier-calculated";
                  lines.push(`      ${method.name} — ${priceStr} ${method.active ? "" : "(inactive)"}`);
                }
              }
            }
          }
          lines.push("");
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting shipping zones: ${e.message}`);
      }
    }
  );

  // 75. get_fulfillment_orders
  server.tool(
    "get_fulfillment_orders",
    "Get fulfillment orders for a specific order. These are needed to create fulfillments.",
    {
      orderId: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
    },
    async ({ orderId }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetFulfillmentOrders($id: ID!) {
            order(id: $id) {
              id
              name
              fulfillmentOrders(first: 25) {
                edges {
                  node {
                    id
                    status
                    requestStatus
                    assignedLocation { name }
                    createdAt
                    lineItems(first: 50) {
                      edges {
                        node {
                          id
                          remainingQuantity
                          totalQuantity
                          lineItem {
                            title
                            variantTitle
                            sku
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }`,
          { id: toGid("Order", orderId) }
        );

        const order = data.order;
        if (!order) return text("Order not found.");

        const fulfillmentOrders = order.fulfillmentOrders?.edges || [];
        if (fulfillmentOrders.length === 0) {
          return text(`Order ${order.name} has no fulfillment orders.`);
        }

        const lines = [`# Fulfillment Orders for ${order.name} (${order.id})`, ``];
        for (const { node: fo } of fulfillmentOrders) {
          lines.push(
            `## Fulfillment Order ${fo.id}`,
            `  Status: ${fo.status}`,
            `  Request Status: ${fo.requestStatus}`,
            `  Location: ${fo.assignedLocation?.name || "N/A"}`,
            `  Created: ${formatDate(fo.createdAt)}`,
            `  Items:`,
          );

          for (const { node: fli } of fo.lineItems?.edges || []) {
            const li = fli.lineItem;
            lines.push(
              `    ${li.title}${li.variantTitle ? ` - ${li.variantTitle}` : ""} (SKU: ${li.sku || "N/A"})`,
              `      Remaining: ${fli.remainingQuantity} / ${fli.totalQuantity}`,
            );
          }
          lines.push("");
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting fulfillment orders: ${e.message}`);
      }
    }
  );
}
