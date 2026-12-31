import { DEFAULT_BACKOFF_OPTIONS, OrderBookApiError } from '@cowprotocol/cow-sdk'

export function retryOrderBookRequest(
  error: unknown,
  attempt: number,
  ...limitedUrls: (string | undefined)[]
): boolean | Promise<boolean> {
  if (
    error instanceof OrderBookApiError &&
    limitedUrls.some(
      (url) =>
        url &&
        error.response.url.startsWith(`${url}/`) &&
        (error.response.status === 429 ||
          attempt >= 3 ||
          (error.response.url === `${url}/api/v1/quote` && error.response.status >= 500)),
    )
  ) {
    // RPC exhaustion also surfaces as 5xx. Let normal quote polling recover without a retry burst.
    return false
  }
  return DEFAULT_BACKOFF_OPTIONS.retry?.(error, attempt) ?? true
}
