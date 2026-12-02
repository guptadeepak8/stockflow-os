export interface AdminGraphQLClient {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
}

export interface GraphQLResponseBase<TData> {
  data?: TData;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
}

/**
 * Executes a Shopify Admin GraphQL query with exponential-backoff retries on
 * HTTP 429/5xx responses and GraphQL THROTTLED errors.
 */
export async function executeShopifyGraphQL<TData>(
  admin: AdminGraphQLClient,
  query: string,
  variables: Record<string, unknown> = {},
  maxRetries = 3,
): Promise<GraphQLResponseBase<TData>> {
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const response = await admin.graphql(query, { variables });

    if (response.status === 429 || response.status >= 500) {
      if (attempt >= maxRetries) {
        throw new Error(
          `Shopify Admin GraphQL failed with HTTP ${response.status} after ${attempt} attempts.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
      continue;
    }

    const json = (await response.json()) as GraphQLResponseBase<TData>;
    const throttled = json.errors?.some(
      (err) => err.extensions?.code === "THROTTLED",
    );

    if (throttled && attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
      continue;
    }

    if (json.errors?.length) {
      throw new Error(json.errors.map((e) => e.message).join("; "));
    }

    return json;
  }

  throw new Error(`Shopify Admin GraphQL failed after ${maxRetries} attempts.`);
}
