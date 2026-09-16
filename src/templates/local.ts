import fixture from './fixture.json';

export const localTemplatesEnabled =
  import.meta.env?.VITE_LOCAL_TEMPLATES === 'true';

/** Development policy; server sanitization/padding must be confirmed separately. */
export function formatLocalTemplate(
  name: string,
  data: Record<string, string>,
  platform = 'darwin',
  patterns: Record<string, string> = fixture,
): string {
  function token(key: string): string {
    const value = data[key];
    if (typeof value !== 'string' || !value.trim())
      throw new Error(`Missing template token: ${key}`);
    if (key === 'network_share') {
      if (value !== 'buck')
        throw new Error('Local fixture requires network_share=buck.');
      return platform === 'win32' ? '//buck' : '/buck';
    }
    if (key === 'version') {
      if (value === '*') return value;
      if (
        !/^\d+$/.test(value) ||
        Number(value) < 1 ||
        !Number.isSafeInteger(Number(value))
      )
        throw new Error('Invalid template version.');
      return String(Number(value)).padStart(3, '0');
    }
    if (key === 'extension') {
      if (!/^[a-zA-Z0-9]+$/.test(value))
        throw new Error('Invalid template extension.');
      return value.toLowerCase();
    }
    const cleaned = Array.from(value.trim())
      .map((char) =>
        char.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(char) ? '_' : char,
      )
      .join('')
      .replace(/[. ]+$/, '');
    if (!cleaned || cleaned === '.' || cleaned === '..')
      throw new Error(`Invalid template token: ${key}`);
    return cleaned;
  }
  function expand(template: string, stack: string[]): string {
    if (!Object.keys(patterns).includes(template))
      throw new Error(`Unknown local template: ${template}`);
    if (stack.includes(template))
      throw new Error(`Cyclic template reference: ${template}`);
    return patterns[template].replace(
      /\{(@?)(\w+)\}/g,
      (_, reference: string, key: string) =>
        reference ? expand(key, [...stack, template]) : token(key),
    );
  }
  return expand(name, []);
}

/** Only panel requests for proposed Edit templates are intercepted. */
export function localTemplateFetch(upstream: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (
      init?.method === 'POST' &&
      /\/templates\/format(?:\?.*)?$/.test(url) &&
      typeof init.body === 'string'
    ) {
      const body = JSON.parse(init.body);
      if (
        typeof body.templateName === 'string' &&
        /^(?:ppro_edit_|edits_root$|edit_root$|edit_task_root$)/.test(
          body.templateName,
        )
      ) {
        if (init.signal?.aborted) throw new Error('Template request aborted.');
        const platform = new Headers(init.headers).get('X-BUCK-OS') ?? 'darwin';
        const result = {
          templateName: body.templateName,
          output: formatLocalTemplate(
            body.templateName,
            body.data ?? {},
            platform,
          ),
        };
        // UXP does not need a native Response constructor for the client JSON path.
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            'Content-Type': 'application/json',
            'X-BUCK-Template-Provider': 'local',
          }),
          text: async () => JSON.stringify(result),
        } as Response;
      }
    }
    return upstream(input, init);
  }) as typeof fetch;
}
