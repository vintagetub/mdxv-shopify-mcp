import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { shopifyGraphQL } from "../client";
import { formatDate, paginationInfo, formatUserErrors, text, error } from "../utils";

export function registerFileTools(server: McpServer) {
  // 71. search_files
  server.tool(
    "search_files",
    "Search files (images, videos, documents) uploaded to Shopify.",
    {
      query: z.string().optional().describe("Search query (filename, alt text)"),
      first: z.number().optional().default(25).describe("Number of results (default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
      fileType: z.enum(["IMAGE", "VIDEO", "GENERIC_FILE"]).optional().describe("Filter by file type"),
    },
    async ({ query, first, after, fileType }) => {
      try {
        let searchQuery = query || "";
        if (fileType) {
          searchQuery = searchQuery ? `${searchQuery} media_type:${fileType}` : `media_type:${fileType}`;
        }

        const data = await shopifyGraphQL(
          `query SearchFiles($first: Int!, $query: String, $after: String) {
            files(first: $first, query: $query, after: $after) {
              edges {
                node {
                  id
                  alt
                  fileStatus
                  createdAt
                  ... on MediaImage {
                    image { url width height }
                    mimeType
                  }
                  ... on GenericFile {
                    url
                    mimeType
                  }
                  ... on Video {
                    sources { url mimeType }
                  }
                }
              }
              pageInfo { hasNextPage endCursor }
            }
          }`,
          { first: Math.min(first, 100), query: searchQuery || null, after: after || null }
        );

        const files = data.files.edges;
        if (files.length === 0) return text("No files found.");

        const lines = files.map((edge: any) => {
          const f = edge.node;
          const url = f.image?.url || f.url || f.sources?.[0]?.url || "N/A";
          const dims = f.image ? `${f.image.width}x${f.image.height}` : "";
          return [
            `${f.alt || "(no alt text)"}`,
            `  ID: ${f.id}`,
            `  Status: ${f.fileStatus}`,
            `  URL: ${url}`,
            dims ? `  Dimensions: ${dims}` : null,
            f.mimeType ? `  Type: ${f.mimeType}` : null,
            `  Created: ${formatDate(f.createdAt)}`,
          ].filter(Boolean).join("\n");
        });

        const pageInfo = data.files.pageInfo;
        return text(lines.join("\n\n") + paginationInfo(pageInfo, files.length, "files"));
      } catch (e: any) {
        return error(`Error searching files: ${e.message}`);
      }
    }
  );

  // 72. upload_file
  server.tool(
    "upload_file",
    "Upload a file to Shopify from a URL. Supports images, videos, and generic files. ⚠️ This tool MODIFIES data in the Shopify store.",
    {
      url: z.string().describe("Source URL of the file to upload"),
      alt: z.string().optional().describe("Alt text for the file"),
      filename: z.string().optional().describe("Custom filename"),
      contentType: z.enum(["IMAGE", "VIDEO", "FILE"]).optional().default("IMAGE").describe("File content type (default IMAGE)"),
    },
    async ({ url, alt, filename, contentType }) => {
      try {
        const files: Record<string, any>[] = [{
          originalSource: url,
          contentType: contentType || "IMAGE",
        }];
        if (alt) files[0].alt = alt;
        if (filename) files[0].filename = filename;

        const data = await shopifyGraphQL(
          `mutation FileCreate($files: [FileCreateInput!]!) {
            fileCreate(files: $files) {
              files {
                id
                alt
                fileStatus
                createdAt
                ... on MediaImage {
                  image { url }
                }
                ... on GenericFile {
                  url
                }
              }
              userErrors { field message }
            }
          }`,
          { files }
        );

        const { files: createdFiles, userErrors } = data.fileCreate;
        if (userErrors?.length > 0) {
          return error(`File upload failed:\n${formatUserErrors(userErrors)}`);
        }

        const f = createdFiles?.[0];
        if (!f) return text("File upload initiated but no file details returned. Check back shortly as processing may take a moment.");

        return text([
          `File upload initiated!`,
          `  ID: ${f.id}`,
          `  Status: ${f.fileStatus}`,
          `  Alt: ${f.alt || "N/A"}`,
          `  URL: ${f.image?.url || f.url || "(processing)"}`,
          `  Created: ${formatDate(f.createdAt)}`,
          ``,
          `Note: The file may take a few seconds to process. Status will change from PROCESSING to READY.`,
        ].join("\n"));
      } catch (e: any) {
        return error(`Error uploading file: ${e.message}`);
      }
    }
  );

  // 73. delete_files
  server.tool(
    "delete_files",
    "Delete one or more files from Shopify. ⚠️ IRREVERSIBLE — this permanently removes the files.",
    {
      fileIds: z.array(z.string()).describe("Array of File GIDs to delete"),
    },
    async ({ fileIds }) => {
      try {
        const data = await shopifyGraphQL(
          `mutation DeleteFiles($fileIds: [ID!]!) {
            fileDelete(fileIds: $fileIds) {
              deletedFileIds
              userErrors { field message }
            }
          }`,
          { fileIds }
        );

        const { deletedFileIds, userErrors } = data.fileDelete;
        if (userErrors?.length > 0) {
          return error(`File deletion failed:\n${formatUserErrors(userErrors)}`);
        }

        return text(`${deletedFileIds?.length || 0} file(s) deleted successfully.\nDeleted IDs: ${(deletedFileIds || []).join(", ")}`);
      } catch (e: any) {
        return error(`Error deleting files: ${e.message}`);
      }
    }
  );
}
