import type { TenteyApi } from './index';

declare global {
  interface Window {
    tentey: TenteyApi;
  }
}
