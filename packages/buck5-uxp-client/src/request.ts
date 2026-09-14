/** Request metadata for interceptors; deliberately not a browser Request/stream. */
export class UxpRequest {
  url: string;
  method: string;
  headers: Headers;
  body: BodyInit | null | undefined;
  signal: AbortSignal | null | undefined;
  private init: RequestInit;

  constructor(url: string, init: RequestInit = {}) {
    this.url = url;
    this.method = init.method ?? 'GET';
    this.headers = new Headers(init.headers);
    this.body = init.body;
    this.signal = init.signal;
    this.init = init;
  }

  toInit(): RequestInit {
    const headers: Record<string, string> = {};
    this.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const result: RequestInit = {
      method: this.method,
      headers,
    };
    if (this.body !== undefined) result.body = this.body;
    // UXP interprets an explicitly undefined signal as a supplied signal and
    // attempts signal.addEventListener(). Omit absent options entirely.
    if (this.signal) result.signal = this.signal;
    for (const key of [
      'redirect',
      'credentials',
      'cache',
      'mode',
      'integrity',
      'keepalive',
      'referrer',
      'referrerPolicy',
    ] as const) {
      const value = this.init[key];
      if (value !== undefined) Object.assign(result, { [key]: value });
    }
    return result;
  }
}
