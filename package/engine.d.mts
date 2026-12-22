import type { GoodRagSettings } from './settings.js';
export type { GoodRagSettings } from './settings.js';

export function apply(el: HTMLElement, settings?: GoodRagSettings): {
  lines: number;
  measure: number;
  widths: number[];
  edgeMin: number;
  edgeMax: number;
  last: number;
  hyphens: number;
  track: [number, number];
  moved: number;
  perLine: Array<{
    text: string;
    tracking: number;
    wordSpacing: number;
    kind: string;
    moved: string[];
    hyphen: boolean;
    width: number | null;
  }>;
} | null;
export function restore(el: HTMLElement): void;
