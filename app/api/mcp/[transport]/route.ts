import { createMcpHandler } from "@vercel/mcp-adapter";
import { registerProductTools } from "@/lib/shopify/tools/products";
import { registerOrderTools } from "@/lib/shopify/tools/orders";
import { registerDraftOrderTools } from "@/lib/shopify/tools/draft-orders";
import { registerCustomerTools } from "@/lib/shopify/tools/customers";
import { registerInventoryTools } from "@/lib/shopify/tools/inventory";
import { registerCollectionTools } from "@/lib/shopify/tools/collections";
import { registerMetafieldTools } from "@/lib/shopify/tools/metafields";
import { registerMetaobjectTools } from "@/lib/shopify/tools/metaobjects";
import { registerDiscountTools } from "@/lib/shopify/tools/discounts";
import { registerPageTools } from "@/lib/shopify/tools/pages";
import { registerArticleTools } from "@/lib/shopify/tools/articles";
import { registerRedirectTools } from "@/lib/shopify/tools/redirects";
import { registerFileTools } from "@/lib/shopify/tools/files";
import { registerShippingTools } from "@/lib/shopify/tools/shipping";
import { registerMarketTools } from "@/lib/shopify/tools/markets";
import { registerShopTools } from "@/lib/shopify/tools/shop";
import { registerGraphQLTools } from "@/lib/shopify/tools/graphql";

const handler = createMcpHandler(
  (server) => {
    registerProductTools(server);
    registerOrderTools(server);
    registerDraftOrderTools(server);
    registerCustomerTools(server);
    registerInventoryTools(server);
    registerCollectionTools(server);
    registerMetafieldTools(server);
    registerMetaobjectTools(server);
    registerDiscountTools(server);
    registerPageTools(server);
    registerArticleTools(server);
    registerRedirectTools(server);
    registerFileTools(server);
    registerShippingTools(server);
    registerMarketTools(server);
    registerShopTools(server);
    registerGraphQLTools(server);
  },
  {
    serverInfo: {
      name: "mdxv-shopify-mcp",
      version: "1.0.0",
    },
  },
  {
    basePath: "/api/mcp",
  }
);

const MCP_AUTH_TOKEN = process.env.MCP_AUTH_TOKEN;

function authorized(req: Request): boolean {
  // Fail closed: if no token is configured, reject everything.
  if (!MCP_AUTH_TOKEN) return false;
  // Accept the token either as an Authorization: Bearer header (Claude Code CLI)
  // or as a ?key= query param (Claude.ai web connector, which has no header field).
  if (req.headers.get("authorization") === `Bearer ${MCP_AUTH_TOKEN}`) return true;
  const key = new URL(req.url).searchParams.get("key");
  return key === MCP_AUTH_TOKEN;
}

async function guarded(req: Request) {
  if (!authorized(req)) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }
  return handler(req);
}

export { guarded as GET, guarded as POST, guarded as DELETE };
