/**
 * `react-native-config` on the web, read from `VITE_`-prefixed variables.
 * Defaults are same-origin paths the dev server proxies.
 */

function read(name: string, fallback: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[name];
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  return value.trim();
}

const Config = {
  API_BASE_URL: read('VITE_API_BASE_URL', '/api/v1'),
  WS_BASE_URL: read('VITE_WS_BASE_URL', '/ws'),
} as const;

export default Config;
