import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatMoney, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerCustomerTools(server: McpServer) {
  // 27. search_customers
  server.tool(
    "search_customers",
    "Search and list customers. Supports Shopify search syntax: email:john@example.com, orders_count:>5, total_spent:>100, tag:wholesale",
    {
      query: z.string().optional().describe("Shopify search query"),
      first: z.number().optional().default(25).describe("Number of results (default 25, max 100)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchCustomers($first: Int!, $query: String, $after: String) {
            customers(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  firstName
                  lastName
                  email
                  phone
                  ordersCount
                  totalSpentV2 { amount currencyCode }
                  createdAt
                  tags
                  state
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: query || null, after: after || null }
        );

        const customers = data.customers.edges;
        if (customers.length === 0) {
          return text("No customers found matching your query.");
        }

        const lines = customers.map((edge: any) => {
          const c = edge.node;
          return [
            `${c.firstName || ""} ${c.lastName || ""}`.trim() || "(no name)",
            `  ID: ${c.id}`,
            `  Email: ${c.email || "N/A"} | Phone: ${c.phone || "N/A"}`,
            `  Orders: ${c.ordersCount} | Total Spent: ${formatMoney(c.totalSpentV2)}`,
            `  State: ${c.state} | Tags: ${c.tags?.length ? c.tags.join(", ") : "None"}`,
            `  Created: ${formatDate(c.createdAt)}`,
          ].join("\n");
        });

        const pageInfo = data.customers.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, customers.length, "customers"));
      } catch (e: any) {
        return error(`Error searching customers: ${e.message}`);
      }
    }
  );

  // 28. get_customer
  server.tool(
    "get_customer",
    "Get full details for a specific customer by ID, including addresses, order history, tags, metafields, and marketing consent.",
    {
      id: z.string().describe("Customer GID (e.g. \"gid://shopify/Customer/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetCustomer($id: ID!) {
            customer(id: $id) {
              id
              firstName
              lastName
              email
              phone
              state
              createdAt
              updatedAt
              ordersCount
              totalSpentV2 { amount currencyCode }
              tags
              note
              taxExempt
              emailMarketingConsent { marketingState consentUpdatedAt }
              smsMarketingConsent { marketingState consentUpdatedAt }
              defaultAddress { formatted }
              addresses { formatted }
              orders(first: 10, sortKey: CREATED_AT, reverse: true) {
                edges {
                  node {
                    id name createdAt
                    totalPriceSet { shopMoney { amount currencyCode } }
                    displayFinancialStatus
                    displayFulfillmentStatus
                  }
                }
              }
              metafields(first: 20) {
                edges { node { namespace key value type } }
              }
            }
          }`,
          { id: toGid("Customer", id) }
        );

        const c = data.customer;
        if (!c) return text("Customer not found.");

        const lines = [
          `# ${c.firstName || ""} ${c.lastName || ""}`.trim(),
          `ID: ${c.id}`,
          `Email: ${c.email || "N/A"} | Phone: ${c.phone || "N/A"}`,
          `State: ${c.state}`,
          `Orders: ${c.ordersCount} | Total Spent: ${formatMoney(c.totalSpentV2)}`,
          `Tax Exempt: ${c.taxExempt ? "Yes" : "No"}`,
          `Created: ${formatDate(c.createdAt)} | Updated: ${formatDate(c.updatedAt)}`,
          `Tags: ${c.tags?.length ? c.tags.join(", ") : "None"}`,
          c.note ? `Note: ${c.note}` : null,
          ``,
          `## Marketing Consent`,
          `  Email: ${c.emailMarketingConsent?.marketingState || "N/A"}`,
          `  SMS: ${c.smsMarketingConsent?.marketingState || "N/A"}`,
          ``,
        ].filter((l) => l !== null) as string[];

        if (c.defaultAddress?.formatted) {
          lines.push(`## Default Address`, `  ${c.defaultAddress.formatted.join(", ")}`, ``);
        }
        if (c.addresses?.length > 0) {
          lines.push(`## All Addresses (${c.addresses.length})`);
          for (const addr of c.addresses) {
            lines.push(`  ${addr.formatted.join(", ")}`);
          }
          lines.push("");
        }

        const orders = c.orders?.edges || [];
        if (orders.length > 0) {
          lines.push(`## Recent Orders`);
          for (const { node: o } of orders) {
            lines.push(
              `  ${o.name} — ${formatMoney(o.totalPriceSet?.shopMoney)} — ${o.displayFinancialStatus} / ${o.displayFulfillmentStatus} — ${formatDate(o.createdAt)}`
            );
          }
          lines.push("");
        }

        const mf = c.metafields?.edges || [];
        if (mf.length > 0) {
          lines.push(`## Metafields`);
          for (const { node: m } of mf) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting customer: ${e.message}`);
      }
    }
  );

  // 29. get_customer_orders
  server.tool(
    "get_customer_orders",
    "Get all orders for a specific customer with pagination.",
    {
      customerId: z.string().describe("Customer GID"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ customerId, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetCustomerOrders($id: ID!, $first: Int!, $after: String) {
            customer(id: $id) {
              firstName
              lastName
              email
              orders(first: $first, after: $after, sortKey: CREATED_AT, reverse: true) {
                edges {
                  node {
                    id
                    name
                    createdAt
                    displayFinancialStatus
                    displayFulfillmentStatus
                    totalPriceSet { shopMoney { amount currencyCode } }
                    lineItems(first: 5) {
                      edges { node { title quantity } }
                    }
                  }
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: toGid("Customer", customerId), first: Math.min(first, 100), after: after || null }
        );

        const customer = data.customer;
        if (!customer) return text("Customer not found.");

        const orders = customer.orders.edges;
        if (orders.length === 0) {
          return text(`No orders found for ${customer.firstName || ""} ${customer.lastName || ""} (${customer.email || "N/A"}).`);
        }

        const lines = [`# Orders for ${customer.firstName || ""} ${customer.lastName || ""} (${customer.email || "N/A"})`, ``];
        for (const { node: o } of orders) {
          const items = (o.lineItems?.edges || [])
            .map((e: any) => `${e.node.title} x${e.node.quantity}`)
            .join(", ");
          lines.push(
            `${o.name} — ${formatMoney(o.totalPriceSet?.shopMoney)}`,
            `  ID: ${o.id}`,
            `  Date: ${formatDate(o.createdAt)}`,
            `  Financial: ${o.displayFinancialStatus} | Fulfillment: ${o.displayFulfillmentStatus}`,
            `  Items: ${items || "N/A"}`,
            ``
          );
        }

        const pageInfo = customer.orders.pageInfo;
        lines.push(paginationInfo(pageInfo, orders.length, "orders"));
        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting customer orders: ${e.message}`);
      }
    }
  );

  // 30. create_customer
  server.tool(
    "create_customer",
    "Create a new customer. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      firstName: z.string().optional().describe("First name"),
      lastName: z.string().optional().describe("Last name"),
      email: z.string().optional().describe("Email address"),
      phone: z.string().optional().describe("Phone number (E.164 format, e.g. +14155551234)"),
      tags: z.array(z.string()).optional().describe("Tags"),
      note: z.string().optional().describe("Internal note"),
      taxExempt: z.boolean().optional().describe("Tax exempt status"),
      addresses: z.array(z.object({
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        address1: z.string().optional(),
        address2: z.string().optional(),
        city: z.string().optional(),
        province: z.string().optional(),
        country: z.string().optional(),
        zip: z.string().optional(),
        phone: z.string().optional(),
      })).optional().describe("Customer addresses"),
    },
    async ({ firstName, lastName, email, phone, tags, note, taxExempt, addresses }) => {
      try {
        const input: Record<string, any> = {};
        if (firstName) input.firstName = firstName;
        if (lastName) input.lastName = lastName;
        if (email) input.email = email;
        if (phone) input.phone = phone;
        if (tags) input.tags = tags;
        if (note) input.note = note;
        if (taxExempt !== undefined) input.taxExempt = taxExempt;
        if (addresses) input.addresses = addresses;

        const data = await shopifyGraphQL(
          `mutation CreateCustomer($input: CustomerInput!) {
            customerCreate(input: $input) {
              customer {
                id
                firstName
                lastName
                email
                phone
                tags
                createdAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { customer, userErrors } = data.customerCreate;
        if (userErrors?.length > 0) {
          return error(`Customer creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Customer created successfully!`,
          `  ID: ${customer.id}`,
          `  Name: ${customer.firstName || ""} ${customer.lastName || ""}`.trim(),
          `  Email: ${customer.email || "N/A"}`,
          `  Phone: ${customer.phone || "N/A"}`,
          `  Tags: ${customer.tags?.join(", ") || "None"}`,
          `  Created: ${formatDate(customer.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating customer: ${e.message}`);
      }
    }
  );

  // 31. update_customer
  server.tool(
    "update_customer",
    "Update an existing customer's details. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Customer GID"),
      firstName: z.string().optional().describe("First name"),
      lastName: z.string().optional().describe("Last name"),
      email: z.string().optional().describe("Email address"),
      phone: z.string().optional().describe("Phone number"),
      tags: z.array(z.string()).optional().describe("Tags (replaces all existing tags)"),
      note: z.string().optional().describe("Internal note"),
      taxExempt: z.boolean().optional().describe("Tax exempt status"),
    },
    async ({ id, firstName, lastName, email, phone, tags, note, taxExempt }) => {
      try {
        const input: Record<string, any> = { id: toGid("Customer", id) };
        if (firstName !== undefined) input.firstName = firstName;
        if (lastName !== undefined) input.lastName = lastName;
        if (email !== undefined) input.email = email;
        if (phone !== undefined) input.phone = phone;
        if (tags !== undefined) input.tags = tags;
        if (note !== undefined) input.note = note;
        if (taxExempt !== undefined) input.taxExempt = taxExempt;

        const data = await shopifyGraphQL(
          `mutation UpdateCustomer($input: CustomerInput!) {
            customerUpdate(input: $input) {
              customer {
                id
                firstName
                lastName
                email
                phone
                tags
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { customer, userErrors } = data.customerUpdate;
        if (userErrors?.length > 0) {
          return error(`Customer update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Customer updated successfully!`,
          `  ID: ${customer.id}`,
          `  Name: ${customer.firstName || ""} ${customer.lastName || ""}`.trim(),
          `  Email: ${customer.email || "N/A"}`,
          `  Phone: ${customer.phone || "N/A"}`,
          `  Tags: ${customer.tags?.join(", ") || "None"}`,
          `  Updated: ${formatDate(customer.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating customer: ${e.message}`);
      }
    }
  );

  // 32. tag_customer
  server.tool(
    "tag_customer",
    "Add tags to a customer. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Customer GID"),
      tags: z.array(z.string()).describe("Tags to add"),
    },
    async ({ id, tags }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation TagCustomer($id: ID!, $tags: [String!]!) {
            tagsAdd(id: $id, tags: $tags) {
              node { ... on Customer { id firstName lastName tags } }
              userErrors { field message }
            }
          }`,
          { id: toGid("Customer", id), tags }
        );

        const { node, userErrors } = data.tagsAdd;
        if (userErrors?.length > 0) {
          return error(`Tag customer failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Tags added to ${node.firstName || ""} ${node.lastName || ""}. Current tags: ${node.tags?.join(", ") || "None"}`);
      } catch (e: any) {
        return error(`Error tagging customer: ${e.message}`);
      }
    }
  );

  // 33. remove_customer_tags
  server.tool(
    "remove_customer_tags",
    "Remove tags from a customer. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Customer GID"),
      tags: z.array(z.string()).describe("Tags to remove"),
    },
    async ({ id, tags }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation RemoveCustomerTags($id: ID!, $tags: [String!]!) {
            tagsRemove(id: $id, tags: $tags) {
              node { ... on Customer { id firstName lastName tags } }
              userErrors { field message }
            }
          }`,
          { id: toGid("Customer", id), tags }
        );

        const { node, userErrors } = data.tagsRemove;
        if (userErrors?.length > 0) {
          return error(`Remove customer tags failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Tags removed from ${node.firstName || ""} ${node.lastName || ""}. Current tags: ${node.tags?.join(", ") || "None"}`);
      } catch (e: any) {
        return error(`Error removing customer tags: ${e.message}`);
      }
    }
  );
}
