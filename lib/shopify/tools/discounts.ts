import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerDiscountTools(server: McpServer) {
  // 52. search_discounts
  server.tool(
    "search_discounts",
    "Search and list discount codes and automatic discounts.",
    {
      query: z.string().optional().describe("Search query (title, code)"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
      sortKey: z.enum(["CREATED_AT", "UPDATED_AT", "TITLE"]).optional().describe("Sort field"),
      reverse: z.boolean().optional().default(true).describe("Reverse sort"),
    },
    async ({ query, first, after, sortKey, reverse }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchDiscounts($first: Int!, $query: String, $after: String, $sortKey: DiscountSortKeys, $reverse: Boolean) {
            discountNodes(first: $first, query: $query, after: $after, sortKey: $sortKey, reverse: $reverse) {
              edges {
                node {
                  id
                  discount {
                    ... on DiscountCodeBasic {
                      title
                      status
                      startsAt
                      endsAt
                      codes(first: 3) { edges { node { code } } }
                      customerGets {
                        value {
                          ... on DiscountPercentage { percentage }
                          ... on DiscountAmount { amount { amount currencyCode } }
                        }
                      }
                    }
                    ... on DiscountCodeBxgy {
                      title
                      status
                      startsAt
                      endsAt
                      codes(first: 3) { edges { node { code } } }
                    }
                    ... on DiscountCodeFreeShipping {
                      title
                      status
                      startsAt
                      endsAt
                      codes(first: 3) { edges { node { code } } }
                    }
                    ... on DiscountAutomaticBasic {
                      title
                      status
                      startsAt
                      endsAt
                      customerGets {
                        value {
                          ... on DiscountPercentage { percentage }
                          ... on DiscountAmount { amount { amount currencyCode } }
                        }
                      }
                    }
                    ... on DiscountAutomaticBxgy {
                      title
                      status
                      startsAt
                      endsAt
                    }
                    ... on DiscountAutomaticFreeShipping {
                      title
                      status
                      startsAt
                      endsAt
                    }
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

        const discounts = data.discountNodes.edges;
        if (discounts.length === 0) {
          return text("No discounts found.");
        }

        const lines = discounts.map((edge: any) => {
          const n = edge.node;
          const d = n.discount;
          const codes = d.codes?.edges?.map((e: any) => e.node.code).join(", ");
          const percentage = d.customerGets?.value?.percentage;
          const amount = d.customerGets?.value?.amount;
          let valueStr = "N/A";
          if (percentage !== undefined) valueStr = `${(percentage * 100).toFixed(0)}% off`;
          else if (amount) valueStr = `$${parseFloat(amount.amount).toFixed(2)} ${amount.currencyCode} off`;

          return [
            `${d.title || "Untitled"}`,
            `  ID: ${n.id}`,
            `  Status: ${d.status || "N/A"}`,
            codes ? `  Codes: ${codes}` : null,
            `  Value: ${valueStr}`,
            `  Starts: ${formatDate(d.startsAt)} | Ends: ${d.endsAt ? formatDate(d.endsAt) : "No end date"}`,
          ].filter(Boolean).join("\n");
        });

        const pageInfo = data.discountNodes.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, discounts.length, "discounts"));
      } catch (e: any) {
        return error(`Error searching discounts: ${e.message}`);
      }
    }
  );

  // 53. get_discount
  server.tool(
    "get_discount",
    "Get full details for a specific discount by its node ID.",
    {
      id: z.string().describe("Discount node GID (e.g. \"gid://shopify/DiscountNode/123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetDiscount($id: ID!) {
            discountNode(id: $id) {
              id
              discount {
                ... on DiscountCodeBasic {
                  title
                  status
                  startsAt
                  endsAt
                  usageLimit
                  asyncUsageCount
                  combinesWith { orderDiscounts productDiscounts shippingDiscounts }
                  codes(first: 10) { edges { node { code usageCount } } }
                  customerGets {
                    value {
                      ... on DiscountPercentage { percentage }
                      ... on DiscountAmount { amount { amount currencyCode } }
                    }
                    items {
                      ... on AllDiscountItems { allItems }
                    }
                  }
                  customerSelection {
                    ... on DiscountCustomerAll { allCustomers }
                  }
                  minimumRequirement {
                    ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount currencyCode } }
                    ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity }
                  }
                }
                ... on DiscountAutomaticBasic {
                  title
                  status
                  startsAt
                  endsAt
                  combinesWith { orderDiscounts productDiscounts shippingDiscounts }
                  customerGets {
                    value {
                      ... on DiscountPercentage { percentage }
                      ... on DiscountAmount { amount { amount currencyCode } }
                    }
                  }
                  minimumRequirement {
                    ... on DiscountMinimumSubtotal { greaterThanOrEqualToSubtotal { amount currencyCode } }
                    ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity }
                  }
                }
                ... on DiscountCodeFreeShipping {
                  title
                  status
                  startsAt
                  endsAt
                  codes(first: 10) { edges { node { code usageCount } } }
                }
                ... on DiscountAutomaticFreeShipping {
                  title
                  status
                  startsAt
                  endsAt
                }
              }
            }
          }`,
          { id }
        );

        const node = data.discountNode;
        if (!node) return text("Discount not found.");

        const d = node.discount;
        const lines = [
          `# ${d.title || "Untitled Discount"}`,
          `ID: ${node.id}`,
          `Status: ${d.status || "N/A"}`,
          `Starts: ${formatDate(d.startsAt)} | Ends: ${d.endsAt ? formatDate(d.endsAt) : "No end date"}`,
        ];

        if (d.usageLimit !== undefined) lines.push(`Usage Limit: ${d.usageLimit || "Unlimited"}`);
        if (d.asyncUsageCount !== undefined) lines.push(`Usage Count: ${d.asyncUsageCount}`);

        const codes = d.codes?.edges || [];
        if (codes.length > 0) {
          lines.push(``, `## Codes`);
          for (const { node: c } of codes) {
            lines.push(`  ${c.code} (used: ${c.usageCount || 0})`);
          }
        }

        const percentage = d.customerGets?.value?.percentage;
        const amount = d.customerGets?.value?.amount;
        if (percentage !== undefined) lines.push(``, `Value: ${(percentage * 100).toFixed(0)}% off`);
        else if (amount) lines.push(``, `Value: $${parseFloat(amount.amount).toFixed(2)} ${amount.currencyCode} off`);

        const minSubtotal = d.minimumRequirement?.greaterThanOrEqualToSubtotal;
        const minQty = d.minimumRequirement?.greaterThanOrEqualToQuantity;
        if (minSubtotal) lines.push(`Minimum Subtotal: $${parseFloat(minSubtotal.amount).toFixed(2)} ${minSubtotal.currencyCode}`);
        if (minQty) lines.push(`Minimum Quantity: ${minQty}`);

        if (d.combinesWith) {
          const combines = [];
          if (d.combinesWith.orderDiscounts) combines.push("order discounts");
          if (d.combinesWith.productDiscounts) combines.push("product discounts");
          if (d.combinesWith.shippingDiscounts) combines.push("shipping discounts");
          if (combines.length > 0) lines.push(`Combines With: ${combines.join(", ")}`);
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting discount: ${e.message}`);
      }
    }
  );

  // 54. create_discount_code
  server.tool(
    "create_discount_code",
    "Create a new discount code (percentage or fixed amount). ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      title: z.string().describe("Discount title (internal name)"),
      code: z.string().describe("Discount code customers will enter"),
      percentage: z.number().optional().describe("Percentage discount (e.g. 10 for 10% off). Provide this OR amount, not both."),
      amount: z.string().optional().describe("Fixed amount discount (e.g. \"5.00\"). Provide this OR percentage, not both."),
      startsAt: z.string().optional().describe("Start date (ISO 8601). Defaults to now."),
      endsAt: z.string().optional().describe("End date (ISO 8601). Omit for no end date."),
      usageLimit: z.number().optional().describe("Max total uses. Omit for unlimited."),
      oncePerCustomer: z.boolean().optional().default(true).describe("Limit to one use per customer (default true)"),
      minimumSubtotal: z.string().optional().describe("Minimum order subtotal (e.g. \"50.00\")"),
      minimumQuantity: z.number().optional().describe("Minimum item quantity"),
      appliesOncePerCustomer: z.boolean().optional().default(true).describe("One use per customer"),
    },
    async ({ title, code, percentage, amount, startsAt, endsAt, usageLimit, oncePerCustomer, minimumSubtotal, minimumQuantity }) => {
      try {
        if (!percentage && !amount) {
          return error("Provide either a percentage or amount for the discount value.");
        }

        const customerGets: Record<string, any> = {
          items: { all: true },
        };
        if (percentage) {
          customerGets.value = { percentage: percentage / 100 };
        } else {
          customerGets.value = { discountAmount: { amount: amount, appliesOnEachItem: false } };
        }

        const basicCodeDiscount: Record<string, any> = {
          title,
          code,
          startsAt: startsAt || new Date().toISOString(),
          customerGets,
          customerSelection: { all: true },
          appliesOncePerCustomer: oncePerCustomer ?? true,
        };

        if (endsAt) basicCodeDiscount.endsAt = endsAt;
        if (usageLimit) basicCodeDiscount.usageLimit = usageLimit;

        if (minimumSubtotal) {
          basicCodeDiscount.minimumRequirement = { subtotal: { greaterThanOrEqualToSubtotal: minimumSubtotal } };
        } else if (minimumQuantity) {
          basicCodeDiscount.minimumRequirement = { quantity: { greaterThanOrEqualToQuantity: minimumQuantity.toString() } };
        }

        const data = await shopifyGraphQL(
          `mutation CreateDiscountCode($basicCodeDiscount: DiscountCodeBasicInput!) {
            discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
              codeDiscountNode {
                id
                codeDiscount {
                  ... on DiscountCodeBasic {
                    title
                    status
                    codes(first: 1) { edges { node { code } } }
                  }
                }
              }
              userErrors { field message code }
            }
          }`,
          { basicCodeDiscount }
        );

        const { codeDiscountNode, userErrors } = data.discountCodeBasicCreate;
        if (userErrors?.length > 0) {
          return error(`Discount creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const disc = codeDiscountNode.codeDiscount;
        const createdCode = disc.codes?.edges?.[0]?.node?.code;
        return text([
          `Discount code created successfully!`,
          `  ID: ${codeDiscountNode.id}`,
          `  Title: ${disc.title}`,
          `  Code: ${createdCode || code}`,
          `  Status: ${disc.status}`,
          `  Value: ${percentage ? `${percentage}% off` : `$${amount} off`}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating discount code: ${e.message}`);
      }
    }
  );

  // 55. create_automatic_discount
  server.tool(
    "create_automatic_discount",
    "Create an automatic discount (no code needed, applies automatically at checkout). ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      title: z.string().describe("Discount title (shown to customers)"),
      percentage: z.number().optional().describe("Percentage discount (e.g. 10 for 10% off). Provide this OR amount, not both."),
      amount: z.string().optional().describe("Fixed amount discount (e.g. \"5.00\"). Provide this OR percentage, not both."),
      startsAt: z.string().optional().describe("Start date (ISO 8601). Defaults to now."),
      endsAt: z.string().optional().describe("End date (ISO 8601). Omit for no end date."),
      minimumSubtotal: z.string().optional().describe("Minimum order subtotal"),
      minimumQuantity: z.number().optional().describe("Minimum item quantity"),
    },
    async ({ title, percentage, amount, startsAt, endsAt, minimumSubtotal, minimumQuantity }) => {
      try {
        if (!percentage && !amount) {
          return error("Provide either a percentage or amount for the discount value.");
        }

        const customerGets: Record<string, any> = {
          items: { all: true },
        };
        if (percentage) {
          customerGets.value = { percentage: percentage / 100 };
        } else {
          customerGets.value = { discountAmount: { amount: amount, appliesOnEachItem: false } };
        }

        const automaticBasicDiscount: Record<string, any> = {
          title,
          startsAt: startsAt || new Date().toISOString(),
          customerGets,
        };

        if (endsAt) automaticBasicDiscount.endsAt = endsAt;

        if (minimumSubtotal) {
          automaticBasicDiscount.minimumRequirement = { subtotal: { greaterThanOrEqualToSubtotal: minimumSubtotal } };
        } else if (minimumQuantity) {
          automaticBasicDiscount.minimumRequirement = { quantity: { greaterThanOrEqualToQuantity: minimumQuantity.toString() } };
        }

        const data = await shopifyGraphQL(
          `mutation CreateAutoDiscount($automaticBasicDiscount: DiscountAutomaticBasicInput!) {
            discountAutomaticBasicCreate(automaticBasicDiscount: $automaticBasicDiscount) {
              automaticDiscountNode {
                id
                automaticDiscount {
                  ... on DiscountAutomaticBasic {
                    title
                    status
                    startsAt
                  }
                }
              }
              userErrors { field message code }
            }
          }`,
          { automaticBasicDiscount }
        );

        const { automaticDiscountNode, userErrors } = data.discountAutomaticBasicCreate;
        if (userErrors?.length > 0) {
          return error(`Automatic discount creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const disc = automaticDiscountNode.automaticDiscount;
        return text([
          `Automatic discount created successfully!`,
          `  ID: ${automaticDiscountNode.id}`,
          `  Title: ${disc.title}`,
          `  Status: ${disc.status}`,
          `  Starts: ${formatDate(disc.startsAt)}`,
          `  Value: ${percentage ? `${percentage}% off` : `$${amount} off`}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating automatic discount: ${e.message}`);
      }
    }
  );

  // 56. deactivate_discount
  server.tool(
    "deactivate_discount",
    "Deactivate a discount code. ⚠️ This tool MODIFIES data in the Shopify store. The discount will no longer be usable.",
    {
      id: z.string().describe("Discount code node GID (e.g. \"gid://shopify/DiscountCodeNode/123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeactivateDiscount($id: ID!) {
            discountCodeDeactivate(id: $id) {
              codeDiscountNode {
                id
                codeDiscount {
                  ... on DiscountCodeBasic { title status }
                  ... on DiscountCodeBxgy { title status }
                  ... on DiscountCodeFreeShipping { title status }
                }
              }
              userErrors { field message }
            }
          }`,
          { id }
        );

        const { codeDiscountNode, userErrors } = data.discountCodeDeactivate;
        if (userErrors?.length > 0) {
          return error(`Discount deactivation failed:\n${formatUserErrors(userErrors)}`);
        }

        const disc = codeDiscountNode.codeDiscount;
        return text(`Discount "${disc.title}" deactivated. Status: ${disc.status}`);
      } catch (e: any) {
        return error(`Error deactivating discount: ${e.message}`);
      }
    }
  );
}
