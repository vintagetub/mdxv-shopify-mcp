import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { toGid, formatMoney, formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

const PRODUCT_DETAIL_FRAGMENT = `
  id
  title
  handle
  status
  vendor
  productType
  tags
  totalInventory
  descriptionHtml
  createdAt
  updatedAt
  seo { title description }
  featuredImage { url altText }
  variants(first: 100) {
    edges {
      node {
        id
        title
        sku
        barcode
        price
        compareAtPrice
        inventoryQuantity
        inventoryItem { id }
        selectedOptions { name value }
      }
    }
  }
  images(first: 20) {
    edges {
      node { id url altText }
    }
  }
  collections(first: 20) {
    edges {
      node { id title }
    }
  }
  metafields(first: 50) {
    edges {
      node { namespace key value type }
    }
  }
`;

export function registerProductTools(server: McpServer) {
  // 1. search_products
  server.tool(
    "search_products",
    'Search and list products in the Shopify store. Supports Shopify search syntax: title:shower*, product_type:bathtub, vendor:"American Standard", status:active. IMPORTANT for tags: tag values with special characters must be quoted, e.g. tag:"Family:ASPIRATIONS" (not tag:Family:ASPIRATIONS). Simple tags work without quotes: tag:closeout.',
    {
      query: z.string().optional().describe('Shopify search query. Examples: "title:shower*", "status:active", "tag:\"Family:ASPIRATIONS\"" (quotes required for tags containing colons or spaces)'),
      first: z.number().optional().default(25).describe("Number of results (default 25, max 100)"),
      after: z.string().optional().describe("Pagination cursor from a previous response"),
    },
    async ({ query, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query SearchProducts($first: Int!, $query: String, $after: String) {
            products(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  title
                  handle
                  status
                  vendor
                  productType
                  totalInventory
                  totalVariants
                  createdAt
                  updatedAt
                  featuredImage { url }
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: query || null, after: after || null }
        );

        const products = data.products.edges;
        if (products.length === 0) {
          return text("No products found matching your query.");
        }

        const lines = products.map((edge: any) => {
          const p = edge.node;
          return [
            `${p.title}`,
            `  ID: ${p.id}`,
            `  Handle: ${p.handle}`,
            `  Status: ${p.status}`,
            `  Vendor: ${p.vendor || "N/A"} | Type: ${p.productType || "N/A"}`,
            `  Total Inventory: ${p.totalInventory ?? "N/A"} | Variants: ${p.totalVariants ?? "N/A"}`,
            `  Created: ${formatDate(p.createdAt)} | Updated: ${formatDate(p.updatedAt)}`,
          ].join("\n");
        });

        const pageInfo = data.products.pageInfo;
        const result = lines.join("\n\n") + paginationInfo(pageInfo, products.length, "products");
        return text(result);
      } catch (e: any) {
        return error(`Error searching products: ${e.message}`);
      }
    }
  );

  // 2. get_product
  server.tool(
    "get_product",
    "Get full details for a specific product by ID or handle, including all variants, images, metafields, SEO, tags, and collections.",
    {
      id: z.string().optional().describe("Shopify Product GID (e.g. \"gid://shopify/Product/123\" or just \"123\")"),
      handle: z.string().optional().describe("Product handle (URL slug)"),
    },
    async ({ id, handle }) => {
      try {
        if (!id && !handle) {
          return error("Provide either an id or a handle.");
        }

        let data: any;

        if (handle) {
          data = await shopifyGraphQL(
            `query GetProductByHandle($handle: String!) {
              productByHandle(handle: $handle) {
                ${PRODUCT_DETAIL_FRAGMENT}
              }
            }`,
            { handle }
          );
          data = { product: data.productByHandle };
        } else {
          data = await shopifyGraphQL(
            `query GetProduct($id: ID!) {
              product(id: $id) {
                ${PRODUCT_DETAIL_FRAGMENT}
              }
            }`,
            { id: toGid("Product", id!) }
          );
        }

        const p = data.product;
        if (!p) return text("Product not found.");

        const lines = [
          `# ${p.title}`,
          `ID: ${p.id}`,
          `Handle: ${p.handle}`,
          `Status: ${p.status}`,
          `Vendor: ${p.vendor || "N/A"} | Type: ${p.productType || "N/A"}`,
          `Tags: ${p.tags?.length ? p.tags.join(", ") : "None"}`,
          `Total Inventory: ${p.totalInventory ?? "N/A"}`,
          `Created: ${formatDate(p.createdAt)} | Updated: ${formatDate(p.updatedAt)}`,
          ``,
          `## SEO`,
          `  Title: ${p.seo?.title || "(uses product title)"}`,
          `  Description: ${p.seo?.description || "(none)"}`,
          ``,
          `## Description`,
          p.descriptionHtml || "(no description)",
          ``,
        ];

        const variants = p.variants?.edges || [];
        if (variants.length > 0) {
          lines.push(`## Variants (${variants.length})`);
          for (const { node: v } of variants) {
            lines.push(
              `  ${v.title}`,
              `    ID: ${v.id}`,
              `    SKU: ${v.sku || "N/A"} | Barcode: ${v.barcode || "N/A"}`,
              `    Price: ${formatMoney(v.price)} | Compare At: ${formatMoney(v.compareAtPrice)}`,
              `    Inventory Qty: ${v.inventoryQuantity ?? "N/A"}`,
              `    Inventory Item ID: ${v.inventoryItem?.id || "N/A"}`,
              ``
            );
          }
        }

        const images = p.images?.edges || [];
        if (images.length > 0) {
          lines.push(`## Images (${images.length})`);
          for (const { node: img } of images) {
            lines.push(`  ${img.altText || "(no alt)"}: ${img.url}`);
          }
          lines.push("");
        }

        const collections = p.collections?.edges || [];
        if (collections.length > 0) {
          lines.push(`## Collections`);
          for (const { node: c } of collections) {
            lines.push(`  ${c.title} (${c.id})`);
          }
          lines.push("");
        }

        const metafields = p.metafields?.edges || [];
        if (metafields.length > 0) {
          lines.push(`## Metafields`);
          for (const { node: m } of metafields) {
            lines.push(`  ${m.namespace}.${m.key} (${m.type}): ${m.value}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting product: ${e.message}`);
      }
    }
  );

  // 3. get_product_variants
  server.tool(
    "get_product_variants",
    "Get all variants for a specific product, including prices, SKUs, inventory, and options.",
    {
      productId: z.string().describe("Product GID (e.g. \"gid://shopify/Product/123\" or just \"123\")"),
      first: z.number().optional().default(100).describe("Number of variants (default 100)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ productId, first, after }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetProductVariants($id: ID!, $first: Int!, $after: String) {
            product(id: $id) {
              title
              variants(first: $first, after: $after) {
                edges {
                  node {
                    id
                    title
                    sku
                    barcode
                    price
                    compareAtPrice
                    inventoryQuantity
                    inventoryItem { id }
                    selectedOptions { name value }
                    weight
                    weightUnit
                  }
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: toGid("Product", productId), first: Math.min(first, 100), after: after || null }
        );

        const product = data.product;
        if (!product) return text("Product not found.");

        const variants = product.variants.edges;
        if (variants.length === 0) return text("No variants found.");

        const lines = [`# Variants for: ${product.title}`, ``];
        for (const { node: v } of variants) {
          const options = (v.selectedOptions || []).map((o: any) => `${o.name}: ${o.value}`).join(", ");
          lines.push(
            `${v.title}`,
            `  ID: ${v.id}`,
            `  SKU: ${v.sku || "N/A"} | Barcode: ${v.barcode || "N/A"}`,
            `  Price: $${v.price} | Compare At: ${v.compareAtPrice ? "$" + v.compareAtPrice : "N/A"}`,
            `  Inventory: ${v.inventoryQuantity ?? "N/A"}`,
            `  Inventory Item ID: ${v.inventoryItem?.id || "N/A"}`,
            `  Options: ${options || "N/A"}`,
            ``
          );
        }

        const pageInfo = product.variants.pageInfo;
        lines.push(paginationInfo(pageInfo, variants.length, "variants"));
        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting product variants: ${e.message}`);
      }
    }
  );

  // 4. create_product
  server.tool(
    "create_product",
    "Create a new product in the Shopify store. Defaults to DRAFT status. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      title: z.string().describe("Product title (required)"),
      descriptionHtml: z.string().optional().describe("Product description (HTML)"),
      vendor: z.string().optional().describe("Vendor name"),
      productType: z.string().optional().describe("Product type"),
      tags: z.array(z.string()).optional().describe("Product tags"),
      status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED"]).optional().default("DRAFT").describe("Status (default: DRAFT)"),
    },
    async ({ title, descriptionHtml, vendor, productType, tags, status }) => {
      try {
        const input: Record<string, any> = { title, status };
        if (descriptionHtml) input.descriptionHtml = descriptionHtml;
        if (vendor) input.vendor = vendor;
        if (productType) input.productType = productType;
        if (tags) input.tags = tags;

        const data = await shopifyGraphQL(
          `mutation CreateProduct($input: ProductInput!) {
            productCreate(input: $input) {
              product {
                id
                title
                handle
                status
                vendor
                productType
                tags
                createdAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { product, userErrors } = data.productCreate;
        if (userErrors?.length > 0) {
          return error(`Product creation failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Product created successfully!`,
          `  Title: ${product.title}`,
          `  ID: ${product.id}`,
          `  Handle: ${product.handle}`,
          `  Status: ${product.status}`,
          `  Vendor: ${product.vendor || "N/A"}`,
          `  Type: ${product.productType || "N/A"}`,
          `  Tags: ${product.tags?.join(", ") || "None"}`,
          `  Created: ${formatDate(product.createdAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating product: ${e.message}`);
      }
    }
  );

  // 5. update_product
  server.tool(
    "update_product",
    "Update an existing product's fields. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Shopify Product GID (e.g. \"gid://shopify/Product/123\" or just \"123\")"),
      title: z.string().optional().describe("New product title"),
      descriptionHtml: z.string().optional().describe("New product description (HTML)"),
      vendor: z.string().optional().describe("Vendor name"),
      productType: z.string().optional().describe("Product type"),
      tags: z.array(z.string()).optional().describe("Product tags (replaces all existing tags)"),
      status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED"]).optional().describe("Product status"),
      seoTitle: z.string().optional().describe("SEO title"),
      seoDescription: z.string().optional().describe("SEO meta description"),
    },
    async ({ id, title, descriptionHtml, vendor, productType, tags, status, seoTitle, seoDescription }) => {
      try {
        const input: Record<string, any> = { id: toGid("Product", id) };
        if (title !== undefined) input.title = title;
        if (descriptionHtml !== undefined) input.descriptionHtml = descriptionHtml;
        if (vendor !== undefined) input.vendor = vendor;
        if (productType !== undefined) input.productType = productType;
        if (tags !== undefined) input.tags = tags;
        if (status !== undefined) input.status = status;
        if (seoTitle !== undefined || seoDescription !== undefined) {
          input.seo = {};
          if (seoTitle !== undefined) input.seo.title = seoTitle;
          if (seoDescription !== undefined) input.seo.description = seoDescription;
        }

        const data = await shopifyGraphQL(
          `mutation UpdateProduct($input: ProductInput!) {
            productUpdate(input: $input) {
              product {
                id
                title
                handle
                status
                vendor
                productType
                tags
                updatedAt
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { product, userErrors } = data.productUpdate;
        if (userErrors?.length > 0) {
          return error(`Product update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Product updated successfully!`,
          `  Title: ${product.title}`,
          `  ID: ${product.id}`,
          `  Handle: ${product.handle}`,
          `  Status: ${product.status}`,
          `  Vendor: ${product.vendor}`,
          `  Type: ${product.productType}`,
          `  Tags: ${product.tags.join(", ") || "None"}`,
          `  Updated: ${formatDate(product.updatedAt)}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating product: ${e.message}`);
      }
    }
  );

  // 6. delete_product
  server.tool(
    "delete_product",
    "Delete a product from the Shopify store. ⚠️ IRREVERSIBLE — this permanently removes the product and all its variants.",
    {
      id: z.string().describe("Product GID (e.g. \"gid://shopify/Product/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteProduct($input: ProductDeleteInput!) {
            productDelete(input: $input) {
              deletedProductId
              userErrors { field message }
            }
          }`,
          { input: { id: toGid("Product", id) } }
        );

        const { deletedProductId, userErrors } = data.productDelete;
        if (userErrors?.length > 0) {
          return error(`Product deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Product deleted successfully. Deleted ID: ${deletedProductId}`);
      } catch (e: any) {
        return error(`Error deleting product: ${e.message}`);
      }
    }
  );

  // 7. update_variant
  server.tool(
    "update_variant",
    "Update a product variant (price, SKU, barcode, compare-at price). ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      id: z.string().describe("Variant GID (e.g. \"gid://shopify/ProductVariant/123\" or just \"123\")"),
      price: z.string().optional().describe("New price (e.g. \"29.99\")"),
      compareAtPrice: z.string().optional().describe("Compare-at price (e.g. \"39.99\")"),
      sku: z.string().optional().describe("New SKU"),
      barcode: z.string().optional().describe("New barcode"),
    },
    async ({ id, price, compareAtPrice, sku, barcode }) => {
      try {
        const input: Record<string, any> = { id: toGid("ProductVariant", id) };
        if (price !== undefined) input.price = price;
        if (compareAtPrice !== undefined) input.compareAtPrice = compareAtPrice;
        if (sku !== undefined) input.sku = sku;
        if (barcode !== undefined) input.barcode = barcode;

        const data = await shopifyGraphQL(
          `mutation UpdateVariant($input: ProductVariantInput!) {
            productVariantUpdate(input: $input) {
              productVariant {
                id
                title
                sku
                barcode
                price
                compareAtPrice
                inventoryQuantity
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { productVariant: v, userErrors } = data.productVariantUpdate;
        if (userErrors?.length > 0) {
          return error(`Variant update failed:\n${formatUserErrors(userErrors)}`);
        }

        return text([
          `Variant updated successfully!`,
          `  ID: ${v.id}`,
          `  Title: ${v.title}`,
          `  SKU: ${v.sku || "N/A"}`,
          `  Barcode: ${v.barcode || "N/A"}`,
          `  Price: $${v.price}`,
          `  Compare At: ${v.compareAtPrice ? "$" + v.compareAtPrice : "N/A"}`,
          `  Inventory: ${v.inventoryQuantity}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error updating variant: ${e.message}`);
      }
    }
  );

  // 8. create_variant
  server.tool(
    "create_variant",
    "Create a new variant for a product. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      productId: z.string().describe("Product GID (e.g. \"gid://shopify/Product/123\" or just \"123\")"),
      options: z.array(z.string()).optional().describe("Option values (e.g. [\"Large\", \"Red\"])"),
      price: z.string().optional().describe("Price (e.g. \"29.99\")"),
      compareAtPrice: z.string().optional().describe("Compare-at price"),
      sku: z.string().optional().describe("SKU"),
      barcode: z.string().optional().describe("Barcode"),
      inventoryQuantities: z.array(z.object({
        locationId: z.string().describe("Location GID"),
        availableQuantity: z.number().describe("Available quantity"),
      })).optional().describe("Initial inventory quantities per location"),
    },
    async ({ productId, options, price, compareAtPrice, sku, barcode, inventoryQuantities }) => {
      try {
        const input: Record<string, any> = {
          productId: toGid("Product", productId),
        };
        if (options) input.options = options;
        if (price !== undefined) input.price = price;
        if (compareAtPrice !== undefined) input.compareAtPrice = compareAtPrice;
        if (sku !== undefined) input.sku = sku;
        if (barcode !== undefined) input.barcode = barcode;
        if (inventoryQuantities) {
          input.inventoryQuantities = inventoryQuantities.map((iq) => ({
            locationId: toGid("Location", iq.locationId),
            availableQuantity: iq.availableQuantity,
          }));
        }

        const data = await shopifyGraphQL(
          `mutation CreateVariant($input: ProductVariantInput!) {
            productVariantCreate(input: $input) {
              productVariant {
                id
                title
                sku
                barcode
                price
                compareAtPrice
                inventoryQuantity
                selectedOptions { name value }
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { productVariant: v, userErrors } = data.productVariantCreate;
        if (userErrors?.length > 0) {
          return error(`Variant creation failed:\n${formatUserErrors(userErrors)}`);
        }

        const opts = (v.selectedOptions || []).map((o: any) => `${o.name}: ${o.value}`).join(", ");
        return text([
          `Variant created successfully!`,
          `  ID: ${v.id}`,
          `  Title: ${v.title}`,
          `  Options: ${opts || "N/A"}`,
          `  SKU: ${v.sku || "N/A"}`,
          `  Price: $${v.price}`,
          `  Compare At: ${v.compareAtPrice ? "$" + v.compareAtPrice : "N/A"}`,
          `  Inventory: ${v.inventoryQuantity}`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error creating variant: ${e.message}`);
      }
    }
  );

  // 9. delete_variant
  server.tool(
    "delete_variant",
    "Delete a product variant. ⚠️ IRREVERSIBLE — this permanently removes the variant. A product must have at least one variant.",
    {
      id: z.string().describe("Variant GID (e.g. \"gid://shopify/ProductVariant/123\" or just \"123\")"),
    },
    async ({ id }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteVariant($id: ID!) {
            productVariantDelete(id: $id) {
              deletedProductVariantId
              userErrors { field message }
            }
          }`,
          { id: toGid("ProductVariant", id) }
        );

        const { deletedProductVariantId, userErrors } = data.productVariantDelete;
        if (userErrors?.length > 0) {
          return error(`Variant deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`Variant deleted successfully. Deleted ID: ${deletedProductVariantId}`);
      } catch (e: any) {
        return error(`Error deleting variant: ${e.message}`);
      }
    }
  );

  // 10. update_product_images
  server.tool(
    "update_product_images",
    "Update product images — add new images by URL or update alt text on existing images. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      productId: z.string().describe("Product GID"),
      images: z.array(z.object({
        id: z.string().optional().describe("Existing image GID (to update alt text)"),
        src: z.string().optional().describe("Image URL (to add a new image)"),
        altText: z.string().optional().describe("Alt text for the image"),
      })).describe("Array of image objects to add/update"),
    },
    async ({ productId, images }) => {
      try {
        const input: Record<string, any> = {
          id: toGid("Product", productId),
          images: images.map((img) => {
            const imgInput: Record<string, any> = {};
            if (img.id) imgInput.id = img.id;
            if (img.src) imgInput.src = img.src;
            if (img.altText !== undefined) imgInput.altText = img.altText;
            return imgInput;
          }),
        };

        const data = await shopifyGraphQL(
          `mutation UpdateProductImages($input: ProductInput!) {
            productUpdate(input: $input) {
              product {
                id
                title
                images(first: 20) {
                  edges { node { id url altText } }
                }
              }
              userErrors { field message }
            }
          }`,
          { input }
        );

        const { product, userErrors } = data.productUpdate;
        if (userErrors?.length > 0) {
          return error(`Image update failed:\n${formatUserErrors(userErrors)}`);
        }

        const imgs = product.images?.edges || [];
        const lines = [`Product images updated for "${product.title}" (${product.id})`, ``];
        for (const { node: img } of imgs) {
          lines.push(`  ${img.altText || "(no alt)"}: ${img.url}`);
          lines.push(`    ID: ${img.id}`);
        }
        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error updating product images: ${e.message}`);
      }
    }
  );

  // 11. bulk_update_product_tags
  server.tool(
    "bulk_update_product_tags",
    "Add or remove tags from multiple products at once. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      productIds: z.array(z.string()).describe("Array of Product GIDs"),
      addTags: z.array(z.string()).optional().describe("Tags to add to all specified products"),
      removeTags: z.array(z.string()).optional().describe("Tags to remove from all specified products"),
    },
    async ({ productIds, addTags, removeTags }) => {
      try {
        const results: string[] = [];
        let successCount = 0;
        let errorCount = 0;

        for (const pid of productIds) {
          const gid = toGid("Product", pid);

          if (addTags && addTags.length > 0) {
            const data = await shopifyGraphQL(
              `mutation AddTags($id: ID!, $tags: [String!]!) {
                tagsAdd(id: $id, tags: $tags) {
                  node { ... on Product { id title tags } }
                  userErrors { field message }
                }
              }`,
              { id: gid, tags: addTags }
            );
            if (data.tagsAdd.userErrors?.length > 0) {
              errorCount++;
              results.push(`  ${gid}: Failed to add tags — ${formatUserErrors(data.tagsAdd.userErrors)}`);
              continue;
            }
          }

          if (removeTags && removeTags.length > 0) {
            const data = await shopifyGraphQL(
              `mutation RemoveTags($id: ID!, $tags: [String!]!) {
                tagsRemove(id: $id, tags: $tags) {
                  node { ... on Product { id title tags } }
                  userErrors { field message }
                }
              }`,
              { id: gid, tags: removeTags }
            );
            if (data.tagsRemove.userErrors?.length > 0) {
              errorCount++;
              results.push(`  ${gid}: Failed to remove tags — ${formatUserErrors(data.tagsRemove.userErrors)}`);
              continue;
            }
          }

          successCount++;
          results.push(`  ${gid}: OK`);
        }

        return text([
          `Bulk tag update complete: ${successCount} succeeded, ${errorCount} failed.`,
          ...results,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error bulk updating tags: ${e.message}`);
      }
    }
  );
}
