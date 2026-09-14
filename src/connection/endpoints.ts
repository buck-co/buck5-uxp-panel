export interface Endpoints {
  apiUrl: string;
  bridgeUrl: string;
}

// Restrict the panel to the local Desktop proxy; it supplies authentication.
// This also works without a browser URL constructor in UXP.
export function validateEndpoints(value: unknown): Endpoints {
  if (!value || typeof value !== 'object')
    throw new Error('Choose a BUCK5 connection file.');
  const input = value as Partial<Endpoints>;
  function address(value: unknown, protocol: 'http' | 'ws') {
    if (typeof value !== 'string')
      throw new Error(
        `Missing ${protocol === 'http' ? 'API' : 'bridge'} address.`,
      );
    const match = value
      .trim()
      .match(/^(https?|wss?):\/\/(localhost|127\.0\.0\.1):([0-9]+)\/?$/);
    if (!match || ![protocol, `${protocol}s`].includes(match[1]))
      throw new Error(
        `Use ${protocol}://localhost:port for the local Desktop connection.`,
      );
    const port = Number(match[3]);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('Port must be between 1 and 65535.');
    return `${match[1]}://localhost:${port}`;
  }
  return {
    apiUrl: address(input.apiUrl, 'http'),
    bridgeUrl: address(input.bridgeUrl, 'ws'),
  };
}
