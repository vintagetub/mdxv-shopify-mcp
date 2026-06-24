/** Ensure a raw numeric ID becomes a full Shopify GID */
export function toGid(type: string, idOrGid: string): string {
  if (idOrGid.startsWith("gid://")) return idOrGid;
  return `gid://shopify/${type}/${idOrGid.replace(/\D/g, "")}`;
}

/** Extract the numeric ID from a GID */
export function fromGid(gid: string): string {
  const parts = gid.split("/");
  return parts[parts.length - 1];
}

/** Format Shopify MoneyV2 as "$XX.XX USD" */
export function formatMoney(money: { amount: string; currencyCode: string } | null | undefined): string {
  if (!money) return "N/A";
  const amt = parseFloat(money.amount);
  return `$${amt.toFixed(2)} ${money.currencyCode}`;
}

/** Format a date string to readable form */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "N/A";
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Build pagination info string */
export function paginationInfo(
  pageInfo: { hasNextPage: boolean; endCursor?: string | null },
  shown: number,
  label: string
): string {
  if (pageInfo.hasNextPage) {
    return `\nShowing ${shown} ${label}. More results available — use after: "${pageInfo.endCursor}" to see the next page.`;
  }
  return `\nShowing all ${shown} ${label}.`;
}

/** Format Shopify userErrors from mutations into a readable message */
export function formatUserErrors(userErrors: Array<{ field?: string[]; message: string }>): string {
  if (!userErrors || userErrors.length === 0) return "";
  return userErrors
    .map((e) => {
      const field = e.field ? e.field.join(".") : "general";
      return `  - ${field}: ${e.message}`;
    })
    .join("\n");
}

/** Build a simple text table */
export function formatTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] || "").length))
  );
  const sep = widths.map((w) => "-".repeat(w)).join(" | ");
  const header = headers.map((h, i) => h.padEnd(widths[i])).join(" | ");
  const body = rows
    .map((r) => r.map((c, i) => (c || "").padEnd(widths[i])).join(" | "))
    .join("\n");
  return `${header}\n${sep}\n${body}`;
}

/** MCP text content helper */
export function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

/** MCP error content helper */
export function error(msg: string) {
  return { content: [{ type: "text" as const, text: msg }], isError: true as const };
}
