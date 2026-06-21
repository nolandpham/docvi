import type { DocviApi } from './index';

declare global {
  interface Window {
    docvi: DocviApi;
  }
}

export {};
