import type { CvaApi } from '../../shared/ipc';

/**
 * The preload script exposes the real API as window.cva. In the `uitest` build mode (headless layout screenshots only)
 * a clearly labelled stand-in is installed instead; that module is not part of production builds.
 */
export async function ensureApi(): Promise<CvaApi> {
  if (window.cva) return window.cva;
  if (import.meta.env.MODE === 'uitest') {
    const { installMockApi } = await import('./mockApi');
    installMockApi();
    return window.cva;
  }
  if (import.meta.env.MODE === 'web') {
    const { installWebApi } = await import('../web/webApi');
    installWebApi();
    return window.cva;
  }
  throw new Error('The application bridge is missing. Please start Chess Vision AI from its installed shortcut.');
}

export const api = new Proxy({} as CvaApi, {
  get: (_t, prop: string) => (window.cva as unknown as Record<string, unknown>)[prop],
});
