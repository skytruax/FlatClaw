export interface Part {
  id: string;
  role: string;
  pick: string;
  why: string;
  qty: number;
  newegg?: string | null;
  referencePrice?: number;
  referenceNote?: string;
  searchUrl?: string;
  /** what to search for on Google Shopping, where a reader sees today's price at every retailer that lists the part */
  shop?: string;
  phase?: number;
  optional?: boolean;
  tag?: string;
  /** sold by quote: there is no public price to show */
  quote?: boolean;
}
export interface Variant {
  id: string;
  title: string;
  summary: string;
  parts: Part[];
  phases?: { n: number; title: string; note: string }[];
  notes: string[];
  software?: { label: string; value: string }[];
}
export interface CloudOption {
  /** cloud-neutral service name, e.g. "GPU node" or "Control plane" */
  name: string;
  spec: string;
  hourly: number;
  monthlyWarm: number;
  spotHourly?: number;
  monthlySpot?: number;
  notes: string[];
  recommended?: boolean;
  /** the same class on each cloud, the reference lane among them */
  skus?: { cloud: string; sku: string }[];
}
/** One provider's published on-demand list price for the instance nearest a class's GPU footprint. */
export interface CloudEstimate {
  cloud: string;
  instance: string;
  gpu: string;
  region: string;
  hourly: number;
  /** key into the refreshed price file, e.g. "azure:Standard_NC40ads_H100_v5:eastus" */
  key?: string;
  /** how many of the keyed instance make up the row (the refreshed price is for one) */
  count?: number;
  /** set when the provider has no instance of the footprint and this is the nearest one */
  nearest?: string;
  /** the provider's published commitment price, when it publishes one */
  commit?: string;
  /** which of a build's footprints the row is for, when it has more than one */
  footprint?: string;
}
export interface CloudEstimates {
  /** the date the prices in this file were read, YYYY-MM-DD */
  read: string;
  rows: CloudEstimate[];
  sources: { label: string; href: string }[];
}
export interface Build {
  id: string;
  klass: string;
  title: string;
  subtitle: string;
  /** What the class is for and how many people it is sized for at the same moment, in the Managed Service Subscription's words. */
  use?: { band: string; role: string; for: string[]; users: string; example: string };
  model: Record<string, string>;
  glance: { v: string; l: string }[];
  quantLadder?: { tier: string; footprint: string; fits: string }[];
  local: { variants: Variant[] };
  cloud: { lead?: string; priceBasis: string; options: CloudOption[]; estimates?: CloudEstimates; notes: string[]; allInNote: string };
  sheetPdf?: string;
  /** file name of the build sheet, without extension, and its title */
  sheetBase?: string;
  sheetTitle?: string;
}
export interface Recipe {
  id: string;
  eyebrow: string;
  title: string;
  summary: string;
  /** spec tiles; `backticks` in a value render as code chips */
  specs: { k: string; v: string }[];
  /** launch lines, shown as a code block; lines starting with # are comments */
  launch?: string;
  sections: { title: string; items: string[] }[];
  links?: { label: string; href: string }[];
}
export interface BuildsData {
  updated: string;
  builds: Build[];
  recipes: Recipe[];
}
