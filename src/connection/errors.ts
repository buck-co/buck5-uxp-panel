import type { Client } from '@buck5/uxp-client';

/** The generated client throws JSON response bodies, not necessarily Errors. */
export function errorMessage(error: unknown): string {
  const seen = new Set<object>();
  function describe(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value == null) return 'Unknown error';
    if (typeof value !== 'object') return String(value);
    if (seen.has(value)) return 'Circular error response';
    seen.add(value);
    if (Array.isArray(value)) return value.map(describe).join('; ');
    const item = value as Record<string, unknown>;
    // FastAPI validation errors: show the field and message, not its input.
    if (typeof item.msg === 'string') {
      const location = Array.isArray(item.loc)
        ? item.loc
            .filter(
              (part) => typeof part === 'string' || typeof part === 'number',
            )
            .join('.')
        : '';
      return location ? `${location}: ${item.msg}` : item.msg;
    }
    for (const key of ['detail', 'message', 'error', 'errors'])
      if (item[key] != null && item[key] !== '') return describe(item[key]);
    if (typeof item.code === 'string') return item.code;
    return `Unrecognized error response (fields: ${Object.keys(item).join(', ') || 'none'})`;
  }
  return describe(error);
}

export function reportApiErrors(client: Client): Client {
  client.interceptors.error.use((error, response, request, options) => {
    const endpoint = (request?.url ?? options.url).split('?')[0];
    const operation = `${options.method} ${endpoint}`;
    const status = response ? `HTTP ${response.status}` : 'request failed';
    const message = `${operation} — ${status}: ${errorMessage(error)}`;
    console.error(`[BUCK5 API] ${message}`);
    return new Error(message);
  });
  return client;
}
