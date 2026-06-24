import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { formatMoney, formatDate, text, error } from "../utils";

export function registerShopTools(server: McpServer) {
  // 79. get_shop_info
  server.tool(
    "get_shop_info",
    "Get basic store information including name, domain, plan, currency, timezone, locations, and resource counts.",
    {},
    async () => {
      try {
        const data = await shopifyGraphQL(
          `query {
            shop {
              name
              myshopifyDomain
              primaryDomain { host }
              plan { displayName }
              currencyCode
              timezoneAbbreviation
              ianaTimezone
              email
              billingAddress { country }
              createdAt
            }
            locations(first: 50) {
              edges {
                node { id name isActive address { formatted } }
              }
            }
          }`
        );

        const s = data.shop;
        const locations = data.locations?.edges || [];

        const lines = [
          `# ${s.name}`,
          `Domain: ${s.primaryDomain?.host || s.myshopifyDomain}`,
          `Shopify Domain: ${s.myshopifyDomain}`,
          `Plan: ${s.plan?.displayName || "N/A"}`,
          `Currency: ${s.currencyCode}`,
          `Timezone: ${s.timezoneAbbreviation} (${s.ianaTimezone})`,
          `Email: ${s.email || "N/A"}`,
          `Country: ${s.billingAddress?.country || "N/A"}`,
          `Created: ${formatDate(s.createdAt)}`,
          ``,
          `## Locations (${locations.length})`,
        ];

        for (const { node: loc } of locations) {
          lines.push(`  ${loc.name} ${loc.isActive ? "(active)" : "(inactive)"} — ${loc.id}`);
          if (loc.address?.formatted) {
            lines.push(`    ${loc.address.formatted.join(", ")}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting shop info: ${e.message}`);
      }
    }
  );

  // 80. get_sales_report
  server.tool(
    "get_sales_report",
    "Get a sales summary for a date range. Shows order count, total sales, average order value, top products, and top customers.",
    {
      startDate: z.string().describe("Start date (ISO 8601, e.g. \"2024-01-01\")"),
      endDate: z.string().optional().describe("End date (ISO 8601). Defaults to today."),
    },
    async ({ startDate, endDate }) => {
      try {
        const end = endDate || new Date().toISOString().split("T")[0];
        const query = `created_at:>=${startDate} created_at:<=${end}`;

        // Get orders summary
        const data = await shopifyGraphQL(
          `query SalesReport($query: String!) {
            orders(first: 100, query: $query, sortKey: TOTAL_PRICE, reverse: true) {
              edges {
                node {
                  id
                  name
                  totalPriceSet { shopMoney { amount currencyCode } }
                  customer { firstName lastName email }
                  lineItems(first: 10) {
                    edges { node { title quantity } }
                  }
                }
              }
            }
          }`,
          { query }
        );

        const orders = data.orders.edges;
        if (orders.length === 0) {
          return text(`No orders found between ${startDate} and ${end}.`);
        }

        let totalSales = 0;
        let currency = "USD";
        const productCounts: Record<string, number> = {};
        const customerSpending: Record<string, { name: string; total: number }> = {};

        for (const { node: o } of orders) {
          const amount = parseFloat(o.totalPriceSet?.shopMoney?.amount || "0");
          currency = o.totalPriceSet?.shopMoney?.currencyCode || currency;
          totalSales += amount;

          // Track products
          for (const { node: li } of o.lineItems?.edges || []) {
            productCounts[li.title] = (productCounts[li.title] || 0) + li.quantity;
          }

          // Track customers
          if (o.customer?.email) {
            const key = o.customer.email;
            if (!customerSpending[key]) {
              customerSpending[key] = {
                name: `${o.customer.firstName || ""} ${o.customer.lastName || ""}`.trim(),
                total: 0,
              };
            }
            customerSpending[key].total += amount;
          }
        }

        const avgOrderValue = totalSales / orders.length;

        const topProducts = Object.entries(productCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10);

        const topCustomers = Object.entries(customerSpending)
          .sort((a, b) => b[1].total - a[1].total)
          .slice(0, 10);

        const lines = [
          `# Sales Report: ${startDate} to ${end}`,
          ``,
          `## Summary`,
          `  Orders: ${orders.length}${orders.length >= 100 ? "+" : ""}`,
          `  Total Sales: $${totalSales.toFixed(2)} ${currency}`,
          `  Average Order Value: $${avgOrderValue.toFixed(2)} ${currency}`,
          ``,
        ];

        if (topProducts.length > 0) {
          lines.push(`## Top Products (by units sold)`);
          for (const [title, qty] of topProducts) {
            lines.push(`  ${title}: ${qty} units`);
          }
          lines.push("");
        }

        if (topCustomers.length > 0) {
          lines.push(`## Top Customers (by spending)`);
          for (const [email, info] of topCustomers) {
            lines.push(`  ${info.name || email} (${email}): $${info.total.toFixed(2)} ${currency}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error generating sales report: ${e.message}`);
      }
    }
  );
}
