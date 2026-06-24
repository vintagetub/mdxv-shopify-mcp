import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatMoney, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerDraftOrderTools(server: McpServer) {
  // 21. search_draft_orders
  server.tool(
    "search_draft_orders",
    "Search and list draft orders. Supports Shopify search syntax: status:open, status:invoice_sent, created_at:>2024-01-01",
    {
      query: z.string().optional().describe("Shopify search query"),
      first: z.number().optional().default(25).describe("Number of results (default 25, max 100)"),
      after: z.string().optional().describe("Pagination cursor"),
      sortKey: z.enum(["CREATED_AT", "UPDATED_AT", "NUMBER", "CUSTOMER_NAME", "TOTAL_PRICE"]).optional().describe("Sort field"),
      reverse: z.boolean().optional().default(true).describe("Reverse sort (default true = newest first)"),
    },
    async ({ query, first, after, sortKey, reverse }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchDraftOrders($first: Int!, $query: String, $after: String, $sortKey: DraftOrderSortKeys, $reverse: Boolean) {
            draftOrders(first: $first, query: $query, after: $after, sortKey: $sortKey, reverse: $reverse) {
              edges {
                node {
                  id
                  name
                  status
                  createdAt
                  updatedAt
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

        const draftOrders = data.draftOrders.edges;
        if (draftOrders.length === 0) {
          return text("No draft orders found.");
        }

        const lines = draftOrders.map((edge: any) => {
          const d = edge.node;
          const customer = d.customer
            ? `${d.customer.firstName || ""} ${d.customer.lastName || ""} (${d.customer.email || "no email"})`.trim()
            : "No customer";
          const items = (d.lineItems?.edges || [])
            .map((e: any) => `${e.node.title} x${e.node.quantity}`)
            .join(", ");

          return [
            `${d.name} — ${formatMoney(d.totalPriceSet?.shopMoney)}`,
            `  ID: ${d.id}`,
            `  Status: ${d.status}`,
            `  Date: ${formatDate(d.createdAt)}`,
            `  Customer: ${customer}`,
            `  Items: ${items || "N/A"}`,
          ].join("\n");
        });

        const pageInfo = data.draftOrders.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, draftOrders.length, "draft orders"));
      } catch (e: any) {
        return error(`Error searching draft orders: ${e.message}`);
      }
    }
  );

  // 22. get_draft_order
  server.tool(
    "get_draft_order",
    "Get full details for a specific draft order by ID.",
    {
      id: z.string().describe("Draft Order GID (e.g. \"gid://shopify/DraftOrder/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetDraftOrder($id: ID!) {
            draftOrder(id: $id) {
              id
              name
              status
              createdAt
              updatedAt
              note2
              tags
              totalPriceSet { shopMoney { amount currencyCode } }
              subtotalPriceSet { shopMoney { amount currencyCode } }
              totalTaxSet { shopMoney { amount currencyCode } }
              totalShippingPriceSet { shopMoney { amount currencyCode } }
              customer {
                id firstName lastName email phone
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
                    product { id }
                    variant { id }
                  }
                }
              }
              order { id name }
              metafields(first: 20) {
                edges { node { namespace key value type } }
              }
            }
          }`,
          { id: toGid("DraftOrder", id) }
        );

        const d = data.draftOrder;
        if (!d) return text("Draft order not found.");

        const lines = [
          `# Draft Order ${d.name}`,
          `ID: ${d.id}`,
          `Status: ${d.status}`,
          `Created: ${formatDate(d.createdAt)} | Updated: ${formatDate(d.updatedAt)}`,
          ``,
          `## Totals`,
          `  Subtotal: ${formatMoney(d.subtotalPriceSet?.shopMoney)}`,
          `  Shipping: ${formatMoney(d.totalShippingPriceSet?.shopMoney)}`,
          `  Tax: ${formatMoney(d.totalTaxSet?.shopMoney)}`,
          `  Total: ${formatMoney(d.totalPriceSet?.shopMoney)}`,
          ``,
        ];

        if (d.customer) {
          const c = d.customer;
          lines.push(
            `## Customer`,
            `  Name: ${c.firstName || ""} ${c.lastName || ""}`.trim(),
            `  Email: ${c.email || "N/A"} | Phone: ${c.phone || "N/A"}`,
            `  ID: ${c.id}`,
            ``
          );
        }

        if (d.shippingAddress?.formatted) {
          lines.push(`## Shipping Address`, `  ${d.shippingAddress.formatted.join(", ")}`, ``);
        }

        const items = d.lineItems?.edges || [];
        if (items.length > 0) {
          lines.push(`## Line Items (${items.length})`);
          for (const { node: li } of items) {
            lines.push(
              `  ${li.title}${li.variantTitle ? ` - ${li.variantTitle}` : ""}`,
              `    Qty: ${li.quantity} | Unit Price: ${formatMoney(li.originalUnitPriceSet?.shopMoney)}`,
              `    SKU: ${li.sku || "N/A"} | Product: ${li.product?.id || "N/A"} | Variant: ${li.variant?.id || "N/A"}`,
            );
          }
          lines.push("");
        }

        if (d.note2) lines.push(`## Notes`, `  ${d.note2}`, ``);
        if (d.tags?.length > 0) lines.push(`## Tags: ${d.tags.join(", ")}`, ``);
        if (d.order) lines.push(`## Completed Order: ${d.order.name} (${d.order.id})`, ``);

        const mf = d.metafields?.edges || [];
        if (mf.length > 0) {
          lines.push(`## Metafields`);
          for (const { node: m } of mf) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting draft order: ${e.message}`);
      }
    }
  );

  // 23. create_draft_order
  server.tool(
    "create_draft_order",
    "Create a new draft order. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      lineItems: z.array(z.object({
        variantId: z.string().optional().describe("Variant GID for an existing product"),
        title: z.string().optional().describe("Custom line item title (for non-product items)"),
        quantity: z.number().describe("Quantity"),
        originalUnitPrice: z.string().optional().describe("Price per unit (required for custom items)"),
      })).describe("Line items for the draft order"),
      customerId: z.string().optional().describe("Customer GID"),
      note: z.string().optional().describe("Order note"),
      tags: z.array(z.string()).optional().describe("Tags"),
      shippingAddress: z.object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        address1: z.string().optional(),
        address2: z.string().optional(),
        city: z.string().optional(),
        province: z.string().optional(),
        country: z.string().optional(),
        zip: z.string().optional(),
        phone: z.string().optional(),
      }).optional().describe("Shipping address"),
      email: z.string().optional().describe("Customer email (if no customerId)"),
      taxExempt: z.boolean().optional().describe("Whether the draft order is tax exempt"),
    },
    async ({ lineItems, customerId, note, tags, shippingAddress, email, taxExempt }) => {
      try {
        const input: Record<string, any> = {
          lineItems: lineItems.map((li) => {
            const item: Record<string, any> = { quantity: li.quantity };
            if (li.variantId) item.variantId = toGid("ProductVariant", li.variantId);
            if (li.title) item.title = li.title;
            if (li.originalUnitPrice) item.originalUnitPrice = li.originalUnitPrice;
            return item;
          }),
        };

        if (customerId) input.customerId = toGid("Customer", customerId);
        if (note) input.note2 = note;
        if (tags) input.tags = tags;
        if (shippingAddress) input.shippingAddress = shippingAddress;
        if (email) input.email = email;
        if (taxExempt !== undefined) input.taxExempt = taxExempt;

        const data = await shopifyGraphQL(
          `mutation CreateDraftOrder($input: DraftOrderInput!) {
            draftOrderCreate(input: $input) {
              draftOrder {
                id
                name
                status
                totalPriceSet { shopMoney { amount currencyCode } }
                createdAt
                customer { firstName lastName email }
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { draftOrder, userErrors } = data.draftOrderCreate;
        if (userErrors?.length > 0) {
          return error(`Draft order creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const customer = draftOrder.customer
          ? `${draftOrder.customer.firstName || ""} ${draftOrder.customer.lastName || ""}`.trim()
          : "No customer";

        return text([
          `Draft order created successfully!`,
          `  Name: ${draftOrder.name}`,
          `  ID: ${draftOrder.id}`,
          `  Status: ${draftOrder.status}`,
          `  Total: ${formatMoney(draftOrder.totalPriceSet?.shopMoney)}`,
          `  Customer: ${customer}`,
          `  Created: ${formatDate(draftOrder.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating draft order: ${e.message}`);
      }
    }
  );

  // 24. update_draft_order
  server.tool(
    "update_draft_order",
    "Update an existing draft order. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Draft Order GID"),
      note: z.string().optional().describe("Order note"),
      tags: z.array(z.string()).optional().describe("Tags (replaces existing)"),
      email: z.string().optional().describe("Customer email"),
      customerId: z.string().optional().describe("Customer GID"),
      shippingAddress: z.object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        address1: z.string().optional(),
        address2: z.string().optional(),
        city: z.string().optional(),
        province: z.string().optional(),
        country: z.string().optional(),
        zip: z.string().optional(),
        phone: z.string().optional(),
      }).optional().describe("New shipping address"),
      lineItems: z.array(z.object({
        variantId: z.string().optional(),
        title: z.string().optional(),
        quantity: z.number(),
        originalUnitPrice: z.string().optional(),
      })).optional().describe("Replacement line items (replaces all existing)"),
    },
    async ({ id, note, tags, email, customerId, shippingAddress, lineItems }) => {
      try {
        const input: Record<string, any> = {
          id: toGid("DraftOrder", id),
        };
        if (note !== undefined) input.note2 = note;
        if (tags) input.tags = tags;
        if (email) input.email = email;
        if (customerId) input.customerId = toGid("Customer", customerId);
        if (shippingAddress) input.shippingAddress = shippingAddress;
        if (lineItems) {
          input.lineItems = lineItems.map((li) => {
            const item: Record<string, any> = { quantity: li.quantity };
            if (li.variantId) item.variantId = toGid("ProductVariant", li.variantId);
            if (li.title) item.title = li.title;
            if (li.originalUnitPrice) item.originalUnitPrice = li.originalUnitPrice;
            return item;
          });
        }

        const data = await shopifyGraphQL(
          `mutation UpdateDraftOrder($input: DraftOrderInput!, $ownerId: ID!) {
            draftOrderUpdate(id: $ownerId, input: $input) {
              draftOrder {
                id
                name
                status
                totalPriceSet { shopMoney { amount currencyCode } }
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input, ownerId: toGid("DraftOrder", id) }
        );

        const { draftOrder, userErrors } = data.draftOrderUpdate;
        if (userErrors?.length > 0) {
          return error(`Draft order update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Draft order updated successfully!`,
          `  Name: ${draftOrder.name}`,
          `  ID: ${draftOrder.id}`,
          `  Status: ${draftOrder.status}`,
          `  Total: ${formatMoney(draftOrder.totalPriceSet?.shopMoney)}`,
          `  Updated: ${formatDate(draftOrder.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating draft order: ${e.message}`);
      }
    }
  );

  // 25. complete_draft_order
  server.tool(
    "complete_draft_order",
    "Complete a draft order, converting it into a real order. ⚠️ This tool MODIFIES data in the Shopify store. The draft order must have a customer and valid line items.",
    {
      id: z.string().describe("Draft Order GID"),
      paymentPending: z.boolean().optional().default(false).describe("If true, marks payment as pending rather than paid"),
    },
    async ({ id, paymentPending }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation CompleteDraftOrder($id: ID!, $paymentPending: Boolean) {
            draftOrderComplete(id: $id, paymentPending: $paymentPending) {
              draftOrder {
                id
                name
                status
                order { id name }
              }
              userErrors { field message }
            }
          }`,
          { id: toGid("DraftOrder", id), paymentPending: paymentPending ?? false }
        );

        const { draftOrder, userErrors } = data.draftOrderComplete;
        if (userErrors?.length > 0) {
          return error(`Draft order completion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Draft order completed!`,
          `  Draft: ${draftOrder.name} (${draftOrder.id})`,
          `  Status: ${draftOrder.status}`,
          draftOrder.order ? `  Created Order: ${draftOrder.order.name} (${draftOrder.order.id})` : null,
        ].filter(Boolean).join("\n"));
      } catch (e: any) {
        return error(`Error completing draft order: ${e.message}`);
      }
    }
  );

  // 26. delete_draft_order
  server.tool(
    "delete_draft_order",
    "Delete a draft order. ⚠️ IRREVERSIBLE — this permanently removes the draft order.",
    {
      id: z.string().describe("Draft Order GID"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteDraftOrder($input: DraftOrderDeleteInput!) {
            draftOrderDelete(input: $input) {
              deletedId
              userErrors { field message }
            }
          }`,
          { input: { id: toGid("DraftOrder", id) } }
        );

        const { deletedId, userErrors } = data.draftOrderDelete;
        if (userErrors?.length > 0) {
          return error(`Draft order deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Draft order deleted successfully. Deleted ID: ${deletedId}`);
      } catch (e: any) {
        return error(`Error deleting draft order: ${e.message}`);
      }
    }
  );
}
