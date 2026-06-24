import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatMoney, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerOrderTools(server: McpServer) {
  // 12. search_orders
  server.tool(
    "search_orders",
    "Search and list orders. Supports Shopify search syntax: financial_status:paid, fulfillment_status:unfulfilled, name:#1234, created_at:>2024-01-01",
    {
      query: z.string().optional().describe("Shopify search query"),
      first: z.number().optional().default(25).describe("Number of results (default 25, max 100)"),
      after: z.string().optional().describe("Pagination cursor"),
      sortKey: z.enum(["CREATED_AT", "TOTAL_PRICE", "ORDER_NUMBER", "UPDATED_AT", "PROCESSED_AT"]).optional().describe("Sort field"),
      reverse: z.boolean().optional().default(true).describe("Reverse sort order (default true = newest first)"),
    },
    async ({ query, first, after, sortKey, reverse }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchOrders($first: Int!, $query: String, $after: String, $sortKey: OrderSortKeys, $reverse: Boolean) {
            orders(first: $first, query: $query, after: $after, sortKey: $sortKey, reverse: $reverse) {
              edges {
                node {
                  id
                  name
                  createdAt
                  displayFinancialStatus
                  displayFulfillmentStatus
                  totalPriceSet { shopMoney { amount currencyCode } }
                  customer { firstName lastName email }
                  lineItems(first: 5) {
                    edges { node { title quantity } }
                  }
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

        const orders = data.orders.edges;
        if (orders.length === 0) {
          return text("No orders found matching your query.");
        }

        const lines = orders.map((edge: any) => {
          const o = edge.node;
          const customer = o.customer
            ? `${o.customer.firstName || ""} ${o.customer.lastName || ""} (${o.customer.email || "no email"})`.trim()
            : "No customer";
          const items = (o.lineItems?.edges || [])
            .map((e: any) => `${e.node.title} x${e.node.quantity}`)
            .join(", ");

          return [
            `${o.name} — ${formatMoney(o.totalPriceSet?.shopMoney)}`,
            `  ID: ${o.id}`,
            `  Date: ${formatDate(o.createdAt)}`,
            `  Financial: ${o.displayFinancialStatus} | Fulfillment: ${o.displayFulfillmentStatus}`,
            `  Customer: ${customer}`,
            `  Items: ${items || "N/A"}`,
          ].join("\n");
        });

        const pageInfo = data.orders.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, orders.length, "orders"));
      } catch (e: any) {
        return error(`Error searching orders: ${e.message}`);
      }
    }
  );

  // 13. get_order
  server.tool(
    "get_order",
    "Get full details for a specific order by ID, including line items, addresses, customer info, fulfillments, transactions, discounts, notes, and tags.",
    {
      id: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetOrder($id: ID!) {
            order(id: $id) {
              id
              name
              createdAt
              processedAt
              closedAt
              cancelledAt
              displayFinancialStatus
              displayFulfillmentStatus
              totalPriceSet { shopMoney { amount currencyCode } }
              subtotalPriceSet { shopMoney { amount currencyCode } }
              totalShippingPriceSet { shopMoney { amount currencyCode } }
              totalTaxSet { shopMoney { amount currencyCode } }
              totalDiscountsSet { shopMoney { amount currencyCode } }
              totalRefundedSet { shopMoney { amount currencyCode } }
              note
              tags
              discountCodes
              customer {
                id firstName lastName email phone
                ordersCount
                totalSpentV2 { amount currencyCode }
              }
              shippingAddress { formatted }
              billingAddress { formatted }
              lineItems(first: 100) {
                edges {
                  node {
                    title
                    variantTitle
                    quantity
                    sku
                    originalUnitPriceSet { shopMoney { amount currencyCode } }
                    discountedTotalSet { shopMoney { amount currencyCode } }
                    product { id }
                    variant { id }
                  }
                }
              }
              fulfillments {
                status
                createdAt
                trackingInfo { number url company }
              }
              transactions(first: 20) {
                gateway
                kind
                status
                amountSet { shopMoney { amount currencyCode } }
                createdAt
              }
              metafields(first: 20) {
                edges { node { namespace key value type } }
              }
            }
          }`,
          { id: toGid("Order", id) }
        );

        const o = data.order;
        if (!o) return text("Order not found.");

        const lines = [
          `# Order ${o.name}`,
          `ID: ${o.id}`,
          `Created: ${formatDate(o.createdAt)}`,
          `Financial: ${o.displayFinancialStatus} | Fulfillment: ${o.displayFulfillmentStatus}`,
          o.cancelledAt ? `CANCELLED: ${formatDate(o.cancelledAt)}` : null,
          o.closedAt ? `Closed: ${formatDate(o.closedAt)}` : null,
          ``,
          `## Totals`,
          `  Subtotal: ${formatMoney(o.subtotalPriceSet?.shopMoney)}`,
          `  Shipping: ${formatMoney(o.totalShippingPriceSet?.shopMoney)}`,
          `  Tax: ${formatMoney(o.totalTaxSet?.shopMoney)}`,
          `  Discounts: ${formatMoney(o.totalDiscountsSet?.shopMoney)}`,
          `  Total: ${formatMoney(o.totalPriceSet?.shopMoney)}`,
          `  Refunded: ${formatMoney(o.totalRefundedSet?.shopMoney)}`,
          ``,
        ].filter(Boolean) as string[];

        if (o.customer) {
          const c = o.customer;
          lines.push(
            `## Customer`,
            `  Name: ${c.firstName || ""} ${c.lastName || ""}`.trim(),
            `  Email: ${c.email || "N/A"} | Phone: ${c.phone || "N/A"}`,
            `  ID: ${c.id}`,
            `  Orders: ${c.ordersCount} | Total Spent: ${formatMoney(c.totalSpentV2)}`,
            ``
          );
        }

        if (o.shippingAddress?.formatted) {
          lines.push(`## Shipping Address`, `  ${o.shippingAddress.formatted.join(", ")}`, ``);
        }
        if (o.billingAddress?.formatted) {
          lines.push(`## Billing Address`, `  ${o.billingAddress.formatted.join(", ")}`, ``);
        }

        const items = o.lineItems?.edges || [];
        if (items.length > 0) {
          lines.push(`## Line Items (${items.length})`);
          for (const { node: li } of items) {
            lines.push(
              `  ${li.title}${li.variantTitle ? ` - ${li.variantTitle}` : ""}`,
              `    Qty: ${li.quantity} | Unit Price: ${formatMoney(li.originalUnitPriceSet?.shopMoney)} | Total: ${formatMoney(li.discountedTotalSet?.shopMoney)}`,
              `    SKU: ${li.sku || "N/A"} | Product: ${li.product?.id || "N/A"} | Variant: ${li.variant?.id || "N/A"}`,
            );
          }
          lines.push("");
        }

        if (o.fulfillments?.length > 0) {
          lines.push(`## Fulfillments`);
          for (const f of o.fulfillments) {
            const tracking = f.trackingInfo?.map((t: any) => `${t.company || ""} ${t.number || ""} ${t.url || ""}`.trim()).join(", ") || "No tracking";
            lines.push(`  ${f.status} — ${formatDate(f.createdAt)} — ${tracking}`);
          }
          lines.push("");
        }

        if (o.discountCodes?.length > 0) {
          lines.push(`## Discount Codes: ${o.discountCodes.join(", ")}`, ``);
        }
        if (o.note) lines.push(`## Notes`, `  ${o.note}`, ``);
        if (o.tags?.length > 0) lines.push(`## Tags: ${o.tags.join(", ")}`, ``);

        if (o.transactions?.length > 0) {
          lines.push(`## Transactions`);
          for (const t of o.transactions) {
            lines.push(`  ${t.kind} (${t.status}) — ${formatMoney(t.amountSet?.shopMoney)} via ${t.gateway} — ${formatDate(t.createdAt)}`);
          }
          lines.push("");
        }

        const mf = o.metafields?.edges || [];
        if (mf.length > 0) {
          lines.push(`## Metafields`);
          for (const { node: m } of mf) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting order: ${e.message}`);
      }
    }
  );

  // 14. get_order_fulfillments
  server.tool(
    "get_order_fulfillments",
    "Get fulfillment details for a specific order, including tracking numbers, status, and line items.",
    {
      orderId: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
    },
    async ({ orderId }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetOrderFulfillments($id: ID!) {
            order(id: $id) {
              id
              name
              fulfillments {
                id
                status
                createdAt
                updatedAt
                trackingInfo { number url company }
                fulfillmentLineItems(first: 50) {
                  edges {
                    node {
                      lineItem { title variantTitle quantity sku }
                      quantity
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

        const fulfillments = order.fulfillments || [];
        if (fulfillments.length === 0) {
          return text(`Order ${order.name} has no fulfillments.`);
        }

        const lines = [`# Fulfillments for ${order.name} (${order.id})`, ``];
        for (const f of fulfillments) {
          const tracking = f.trackingInfo?.map((t: any) =>
            `${t.company || "Unknown"}: ${t.number || "N/A"} ${t.url ? `(${t.url})` : ""}`
          ).join(", ") || "No tracking";

          lines.push(
            `## Fulfillment ${f.id}`,
            `  Status: ${f.status}`,
            `  Created: ${formatDate(f.createdAt)}`,
            `  Tracking: ${tracking}`,
          );

          const fliEdges = f.fulfillmentLineItems?.edges || [];
          if (fliEdges.length > 0) {
            lines.push(`  Items:`);
            for (const { node: fli } of fliEdges) {
              const li = fli.lineItem;
              lines.push(`    ${li.title}${li.variantTitle ? ` - ${li.variantTitle}` : ""} x${fli.quantity} (SKU: ${li.sku || "N/A"})`);
            }
          }
          lines.push("");
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting fulfillments: ${e.message}`);
      }
    }
  );

  // 15. tag_order
  server.tool(
    "tag_order",
    "Add tags to an order. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
      tags: z.array(z.string()).describe("Tags to add"),
    },
    async ({ id, tags }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation TagOrder($id: ID!, $tags: [String!]!) {
            tagsAdd(id: $id, tags: $tags) {
              node { ... on Order { id name tags } }
              userErrors { field message }
            }
          }`,
          { id: toGid("Order", id), tags }
        );

        const { node, userErrors } = data.tagsAdd;
        if (userErrors?.length > 0) {
          return error(`Tag order failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Tags added to ${node.name}. Current tags: ${node.tags?.join(", ") || "None"}`);
      } catch (e: any) {
        return error(`Error tagging order: ${e.message}`);
      }
    }
  );

  // 16. remove_order_tags
  server.tool(
    "remove_order_tags",
    "Remove tags from an order. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
      tags: z.array(z.string()).describe("Tags to remove"),
    },
    async ({ id, tags }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation RemoveOrderTags($id: ID!, $tags: [String!]!) {
            tagsRemove(id: $id, tags: $tags) {
              node { ... on Order { id name tags } }
              userErrors { field message }
            }
          }`,
          { id: toGid("Order", id), tags }
        );

        const { node, userErrors } = data.tagsRemove;
        if (userErrors?.length > 0) {
          return error(`Remove order tags failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Tags removed from ${node.name}. Current tags: ${node.tags?.join(", ") || "None"}`);
      } catch (e: any) {
        return error(`Error removing order tags: ${e.message}`);
      }
    }
  );

  // 17. update_order_note
  server.tool(
    "update_order_note",
    "Update the note/internal comments on an order. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
      note: z.string().describe("New order note (replaces existing note)"),
    },
    async ({ id, note }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation UpdateOrderNote($input: OrderInput!) {
            orderUpdate(input: $input) {
              order { id name note }
              userErrors { field message }
            }
          }`,
          { input: { id: toGid("Order", id), note } }
        );

        const { order, userErrors } = data.orderUpdate;
        if (userErrors?.length > 0) {
          return error(`Order note update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Note updated on ${order.name}.\n  Note: ${order.note || "(empty)"}`);
      } catch (e: any) {
        return error(`Error updating order note: ${e.message}`);
      }
    }
  );

  // 18. cancel_order
  server.tool(
    "cancel_order",
    "Cancel an order. ⚠️ IRREVERSIBLE — this cancels the order. Only unfulfilled orders can be cancelled. Optionally restock items, send notification email, and set a reason.",
    {
      id: z.string().describe("Order GID (e.g. \"gid://shopify/Order/123\" or just \"123\")"),
      reason: z.enum(["CUSTOMER", "DECLINED", "FRAUD", "INVENTORY", "OTHER", "STAFF"]).optional().describe("Cancellation reason"),
      notifyCustomer: z.boolean().optional().default(false).describe("Send cancellation email to customer"),
      restock: z.boolean().optional().default(true).describe("Restock items (default true)"),
      staffNote: z.string().optional().describe("Internal staff note for the cancellation"),
    },
    async ({ id, reason, notifyCustomer, restock, staffNote }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation CancelOrder($orderId: ID!, $reason: OrderCancelReason!, $notifyCustomer: Boolean, $restock: Boolean, $staffNote: String) {
            orderCancel(orderId: $orderId, reason: $reason, notifyCustomer: $notifyCustomer, restock: $restock, staffNote: $staffNote) {
              order { id name cancelledAt displayFinancialStatus }
              userErrors { field message }
            }
          }`,
          {
            orderId: toGid("Order", id),
            reason: reason || "OTHER",
            notifyCustomer: notifyCustomer ?? false,
            restock: restock ?? true,
            staffNote: staffNote || null,
          }
        );

        const { order, userErrors } = data.orderCancel;
        if (userErrors?.length > 0) {
          return error(`Order cancellation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Order cancelled successfully!`,
          `  Order: ${order.name} (${order.id})`,
          `  Cancelled At: ${formatDate(order.cancelledAt)}`,
          `  Financial Status: ${order.displayFinancialStatus}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error cancelling order: ${e.message}`);
      }
    }
  );

  // 19. create_fulfillment
  server.tool(
    "create_fulfillment",
    "Create a fulfillment for an order's fulfillment order. ⚠️ This tool MODIFIES data in the Shopify store. Use get_fulfillment_orders to find the fulfillment order ID first.",
    {
      fulfillmentOrderId: z.string().describe("Fulfillment Order GID (use get_fulfillment_orders to find this)"),
      trackingNumber: z.string().optional().describe("Tracking number"),
      trackingUrl: z.string().optional().describe("Tracking URL"),
      trackingCompany: z.string().optional().describe("Shipping carrier name"),
      notifyCustomer: z.boolean().optional().default(true).describe("Send shipping notification email (default true)"),
    },
    async ({ fulfillmentOrderId, trackingNumber, trackingUrl, trackingCompany, notifyCustomer }) => {
      try {
        const trackingInfo: Record<string, any> = {};
        if (trackingNumber) trackingInfo.number = trackingNumber;
        if (trackingUrl) trackingInfo.url = trackingUrl;
        if (trackingCompany) trackingInfo.company = trackingCompany;

        const fulfillment: Record<string, any> = {
          lineItemsByFulfillmentOrder: [
            { fulfillmentOrderId: toGid("FulfillmentOrder", fulfillmentOrderId) },
          ],
          notifyCustomer: notifyCustomer ?? true,
        };

        if (Object.keys(trackingInfo).length > 0) {
          fulfillment.trackingInfo = trackingInfo;
        }

        const data = await shopifyGraphQL(
          `mutation CreateFulfillment($fulfillment: FulfillmentV2Input!) {
            fulfillmentCreateV2(fulfillment: $fulfillment) {
              fulfillment {
                id
                status
                trackingInfo { number url company }
                createdAt
              }
              userErrors { field message }
            }
          }`,
          { fulfillment }
        );

        const { fulfillment: f, userErrors } = data.fulfillmentCreateV2;
        if (userErrors?.length > 0) {
          return error(`Fulfillment creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const tracking = f.trackingInfo?.map((t: any) => `${t.company || ""} ${t.number || ""} ${t.url || ""}`.trim()).join(", ") || "No tracking";
        return text([
          `Fulfillment created successfully!`,
          `  ID: ${f.id}`,
          `  Status: ${f.status}`,
          `  Tracking: ${tracking}`,
          `  Created: ${formatDate(f.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating fulfillment: ${e.message}`);
      }
    }
  );

  // 20. create_refund
  server.tool(
    "create_refund",
    "Create a refund for an order. ⚠️ IRREVERSIBLE — this refunds money to the customer. Use get_order first to find line item details.",
    {
      orderId: z.string().describe("Order GID"),
      note: z.string().optional().describe("Refund note"),
      notify: z.boolean().optional().default(true).describe("Send refund notification email"),
      shipping: z.object({
        fullRefund: z.boolean().optional().describe("Refund all shipping"),
        amount: z.string().optional().describe("Specific shipping refund amount"),
      }).optional().describe("Shipping refund options"),
      refundLineItems: z.array(z.object({
        lineItemId: z.string().describe("Line item GID"),
        quantity: z.number().describe("Quantity to refund"),
        restockType: z.enum(["CANCEL", "NO_RESTOCK", "RETURN"]).optional().default("RETURN").describe("Restock type"),
      })).optional().describe("Line items to refund"),
    },
    async ({ orderId, note, notify, shipping, refundLineItems }) => {
      try {
        // First calculate the suggested refund
        const calcInput: Record<string, any> = {
          orderId: toGid("Order", orderId),
        };

        if (refundLineItems) {
          calcInput.refundLineItems = refundLineItems.map((li) => ({
            lineItemId: li.lineItemId,
            quantity: li.quantity,
            restockType: li.restockType || "RETURN",
          }));
        }

        if (shipping) {
          calcInput.shipping = {};
          if (shipping.fullRefund) calcInput.shipping.fullRefund = true;
          else if (shipping.amount) calcInput.shipping.amount = shipping.amount;
        }

        const calcData = await shopifyGraphQL(
          `mutation CalculateRefund($input: RefundInput!) {
            refundCreate(input: $input) {
              refund {
                id
                totalRefundedSet { shopMoney { amount currencyCode } }
              }
              userErrors { field message }
            }
          }`,
          {
            input: {
              ...calcInput,
              note: note || "",
              notify: notify ?? true,
            },
          }
        );

        const { refund, userErrors } = calcData.refundCreate;
        if (userErrors?.length > 0) {
          return error(`Refund creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Refund created successfully!`,
          `  Refund ID: ${refund.id}`,
          `  Total Refunded: ${formatMoney(refund.totalRefundedSet?.shopMoney)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating refund: ${e.message}`);
      }
    }
  );
}
