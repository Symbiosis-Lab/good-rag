export interface BakeOptions {
  /** the built site (dist, out, build); changed in place */
  dir: string | URL
  /** only these HTML files (paths in dir); default: every .html in it */
  files?: string[]
  /** screen widths to set the paragraphs at, in CSS px; default WIDTHS */
  widths?: number[]
  /** how much wider than the width it was set at a paragraph keeps its lines, 0.05 = 5% */
  stretch?: number
  /** bake paragraphs in a font the page does not load (a system font) as well */
  anyFont?: boolean
  /** the site's base path when it is served below one, like /docs/ */
  base?: string
  log?: (message: string) => void
  /** a Playwright Browser to use instead of launching Chromium */
  browser?: unknown
}
export interface BakeReport {
  pages: { file: string; paragraphs: number; baked: number; ranges: ([number, number] | null)[][] }[]
  paragraphs: number
  baked: number
  skipped: { file: string; paragraph?: number; width?: number; why: string }[]
}
export const WIDTHS: number[]
export function bake(options: BakeOptions): Promise<BakeReport>
export function findMarked(html: string): { name: string; start: number; openEnd: number; innerEnd: number; end: number; attr: { start: number; end: number; value: string } }[]
