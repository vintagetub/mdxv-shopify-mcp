import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { formatUserErrors, text, error } from "../utils";

export function registerMarketTools(server: McpServer) {
  // 76. get_markets
  server.tool(
    "get_markets",
    "Get all markets (international selling regions) configured in the store.",
    {},
    async () => {
      try {
        const data = await shopifyGraphQL(
          `query GetMarkets {
            markets(first: 50) {
              edges {
                node {
                  id
                  name
                  handle
                  enabled
                  primary
                  regions(first: 50) {
                    edges {
                      node {
                        ... on MarketRegionCountry {
                          code
                          name
                          currency { currencyCode }
                        }
                      }
                    }
                  }
                  webPresence {
                    domain { host }
                    subfolderSuffix
                    defaultLocale
                    alternateLocales
                  }
                }
              }
            }
          }`
        );

        const markets = data.markets?.edges || [];
        if (markets.length === 0) return text("No markets configured.");

        const lines = [`# Markets (${markets.length})`, ``];
        for (const { node: m } of markets) {
          lines.push(
            `## ${m.name}${m.primary ? " (Primary)" : ""}`,
            `  ID: ${m.id}`,
            `  Handle: ${m.handle}`,
            `  Enabled: ${m.enabled ? "Yes" : "No"}`,
          );

          const regions = m.regions?.edges || [];
          if (regions.length > 0) {
            const regionNames = regions.map((e: any) => e.node.name).join(", ");
            lines.push(`  Regions: ${regionNames}`);
          }

          if (m.webPresence) {
            const wp = m.webPresence;
            lines.push(`  Domain: ${wp.domain?.host || "N/A"}`);
            if (wp.subfolderSuffix) lines.push(`  Subfolder: /${wp.subfolderSuffix}`);
            lines.push(`  Default Locale: ${wp.defaultLocale || "N/A"}`);
            if (wp.alternateLocales?.length > 0) {
              lines.push(`  Alternate Locales: ${wp.alternateLocales.join(", ")}`);
            }
          }
          lines.push("");
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting markets: ${e.message}`);
      }
    }
  );

  // 77. get_translations
  server.tool(
    "get_translations",
    "Get translations for a specific resource in a given locale.",
    {
      resourceId: z.string().describe("Resource GID (e.g. \"gid://shopify/Product/123\")"),
      locale: z.string().describe("Locale code (e.g. \"fr\", \"es\", \"de\")"),
    },
    async ({ resourceId, locale }) => {
      try {
        const data = await shopifyGraphQL(
          `query GetTranslations($resourceId: ID!, $locale: String!) {
            translatableResource(resourceId: $resourceId) {
              resourceId
              translatableContent {
                key
                value
                digest
                locale
              }
              translations(locale: $locale) {
                key
                value
                locale
                outdated
              }
            }
          }`,
          { resourceId, locale }
        );

        const resource = data.translatableResource;
        if (!resource) return text("Resource not found or not translatable.");

        const lines = [
          `# Translations for ${resourceId} (${locale})`,
          ``,
          `## Original Content`,
        ];

        for (const content of resource.translatableContent || []) {
          const val = content.value?.length > 200 ? content.value.substring(0, 200) + "..." : content.value;
          lines.push(`  ${content.key}: ${val || "(empty)"}`);
        }

        lines.push(``, `## Translations (${locale})`);
        const translations = resource.translations || [];
        if (translations.length === 0) {
          lines.push(`  No translations found for locale "${locale}".`);
        } else {
          for (const t of translations) {
            const val = t.value?.length > 200 ? t.value.substring(0, 200) + "..." : t.value;
            lines.push(`  ${t.key}: ${val || "(empty)"}${t.outdated ? " [OUTDATED]" : ""}`);
          }
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error getting translations: ${e.message}`);
      }
    }
  );

  // 78. set_translations
  server.tool(
    "set_translations",
    "Set translations for a resource. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      resourceId: z.string().describe("Resource GID (e.g. \"gid://shopify/Product/123\")"),
      translations: z.array(z.object({
        key: z.string().describe("Translation key (e.g. \"title\", \"body_html\")"),
        value: z.string().describe("Translated value"),
        locale: z.string().describe("Locale code (e.g. \"fr\", \"es\")"),
        translatableContentDigest: z.string().describe("Digest from get_translations (ensures translation is for current content)"),
      })).describe("Array of translations to set"),
    },
    async ({ resourceId, translations }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation SetTranslations($resourceId: ID!, $translations: [TranslationInput!]!) {
            translationsRegister(resourceId: $resourceId, translations: $translations) {
              translations {
                key
                value
                locale
              }
              userErrors { field message }
            }
          }`,
          { resourceId, translations }
        );

        const { translations: saved, userErrors } = data.translationsRegister;
        if (userErrors?.length > 0) {
          return error(`Translation update failed:\n${formatUserErrors(userErrors)}`);
        }

        const lines = [`Translations saved successfully for ${resourceId}:`, ``];
        for (const t of saved || []) {
          lines.push(`  ${t.key} (${t.locale}): ${t.value}`);
        }

        return text(lines.join("\n"));
      } catch (e: any) {
        return error(`Error setting translations: ${e.message}`);
      }
    }
  );
}
