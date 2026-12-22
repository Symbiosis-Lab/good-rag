import type { RefObject } from 'react';
import type { GoodRagSettings } from './settings.js';
export type { GoodRagSettings } from './settings.js';
export function useGoodRag<T extends HTMLElement = HTMLElement>(name: string, settings?: GoodRagSettings): RefObject<T>;
/** Optional. `import 'good-rag/dev'` is the usual way to open the panel. */
export function GoodRagRoot(): null;
