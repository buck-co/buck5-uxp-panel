import { type Endpoints, validateEndpoints } from './endpoints';
export const settings = {
  async load(): Promise<Endpoints | null> {
    const text = localStorage.getItem('buck5-connection');
    return text ? validateEndpoints(JSON.parse(text)) : null;
  },
  async save(value: Endpoints) {
    localStorage.setItem(
      'buck5-connection',
      JSON.stringify(validateEndpoints(value)),
    );
  },
  async pick(): Promise<Endpoints | null> {
    throw new Error(
      'Use the address fields in browser preview. Import is available in Premiere.',
    );
  },
};
