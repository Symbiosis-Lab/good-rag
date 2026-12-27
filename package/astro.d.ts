import type { BakeOptions } from './bake'
export default function goodRag(options?: Omit<BakeOptions, 'dir' | 'base' | 'log'>): { name: string; hooks: Record<string, (...args: any[]) => unknown> }
