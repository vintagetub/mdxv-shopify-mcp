export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui", padding: "2rem" }}>
      <h1>Shopify MCP Server</h1>
      <p>This server exposes Shopify Admin API data via the Model Context Protocol.</p>
      <p>Connect to <code>/mcp</code> from Claude.ai or any MCP client.</p>
    </main>
  );
}
