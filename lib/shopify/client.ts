const SHOPIFY_STORE_DOMAIN = process.env.SHOPIFY_STORE_DOMAIN!;
const SHOPIFY_CLIENT_ID = process.env.SHOPIFY_CLIENT_ID!;
const SHOPIFY_CLIENT_SECRET = process.env.SHOPIFY_CLIENT_SECRET!;
const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-04";

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }

  if (!SHOPIFY_STORE_DOMAIN || !SHOPIFY_CLIENT_ID || !SHOPIFY_CLIENT_SECRET) {
    throw new Error(
      "Missing required env vars. Set SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID, and SHOPIFY_CLIENT_SECRET."
    );
  }

  const res = await fetch(
    `https://${SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: SHOPIFY_CLIENT_ID,
        client_secret: SHOPIFY_CLIENT_SECRET,
        grant_type: "client_credentials",
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Token exchange failed (${res.status}): ${text}. Check SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET.`
    );
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error(`Token exchange returned no access_token: ${JSON.stringify(data)}`);
  }

  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ? data.expires_in * 1000 : 23 * 60 * 60 * 1000),
  };

  return cachedToken.token;
}

export async function shopifyGraphQL<T = any>(
  query: string,
  variables?: Record<string, any>
): Promise<T> {
  const token = await getAccessToken();

  const res = await fetch(
    `https://${SHOPIFY_STORE_DOMAIN}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token,
      },
      body: JSON.stringify({ query, variables }),
    }
  );

  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After") || "2";
    throw new Error(
      `Shopify rate limit hit. Retry after ${retryAfter} seconds. ` +
      `This happens when too many requests are made in quick succession.`
    );
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Shopify API error (${res.status}): ${text}`);
  }

  const json = await res.json();

  if (json.errors) {
    const messages = json.errors.map((e: any) => e.message).join("; ");
    throw new Error(`GraphQL error: ${messages}`);
  }

  return json.data;
}
