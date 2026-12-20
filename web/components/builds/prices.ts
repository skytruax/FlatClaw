"use client";

/**
 * Dated prices for the Builds page. The static site has no server, so
 * web/scripts/price-watch.mjs writes /builds/prices.json and
 * /builds/price-history.json next to the page and this module fetches them.
 *
 * Two kinds of price live in the file, and each carries the date it was read:
 *   items  hardware parts, read by a person at the retailer's page (the
 *          retailer does not allow automated reads) and recorded with
 *          `price-watch.mjs --record`;
 *   cloud  each provider's published on-demand list price, read by the
 *          scheduled job from the providers' own price APIs.
 * Nothing here is "live": the page always shows the date beside the price.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface PriceEntry {
  title: string;
  price: number | null;
  list: number | null;
  rebate: number;
  inStock: boolean | null;
  seller: "Newegg" | "marketplace" | null;
  url: string;
  checkedAt: string | null;
  lastError?: string;
}
export interface CloudPrice {
  hourly: number;
  /** when this price was read from the provider's price list */
  readAt: string;
  source: string;
}
export interface PricesFile {
  updatedAt: string;
  source: string;
  items: Record<string, PriceEntry>;
  /** on-demand list prices keyed like "azure:Standard_NC40ads_H100_v5:eastus"; absent in files written before December 2026 */
  cloud?: Record<string, CloudPrice>;
}
export type History = Record<string, [number, number][]>;

export interface LivePrices {
  prices: PricesFile | null;
  history: History;
  loading: boolean;
  error: string | null;
  fetchedAt: Date | null;
  refresh: () => void;
}

export const REFRESH_MS = 10 * 60_000;

export function useLivePrices(): LivePrices {
  const [prices, setPrices] = useState<PricesFile | null>(null);
  const [history, setHistory] = useState<History>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const bust = `?t=${Date.now()}`;
      const [p, h] = await Promise.all([
        fetch(`/builds/prices.json${bust}`, { cache: "no-store" }),
        fetch(`/builds/price-history.json${bust}`, { cache: "no-store" }),
      ]);
      if (!p.ok) throw new Error(`prices.json: HTTP ${p.status}`);
      setPrices((await p.json()) as PricesFile);
      setHistory(h.ok ? ((await h.json()) as History) : {});
      setError(null);
      setFetchedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void load(), 0);
    timer.current = window.setInterval(() => void load(), REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(initial);
      if (timer.current) window.clearInterval(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  return { prices, history, loading, error, fetchedAt, refresh: load };
}

/** Change versus the previous recorded price point (the point before the latest). */
export function priceDelta(points: [number, number][] | undefined, current: number | null): { abs: number; pct: number; since: number } | null {
  if (!points || current == null || points.length < 2) return null;
  const prev = points[points.length - 2];
  if (!prev || prev[1] === current) return null;
  return { abs: current - prev[1], pct: ((current - prev[1]) / prev[1]) * 100, since: prev[0] };
}

export function usd(n: number, cents = false): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 });
}

/** "October 14, 2026" for an ISO date or date-time; "no date" when there is none. */
export function longDate(iso: string | null | undefined): string {
  if (!iso) return "no date";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Whole days between an ISO date and now. */
export function ageDays(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 86_400_000));
}

/** The oldest and newest read dates among a set of entries. */
export function readRange(entries: (PriceEntry | null | undefined)[]): { oldest: string; newest: string } | null {
  const dates = entries.map((e) => e?.checkedAt).filter((d): d is string => !!d).sort();
  return dates.length ? { oldest: dates[0], newest: dates[dates.length - 1] } : null;
}

/** A hardware price older than this many days is called out as old. */
export const HARDWARE_STALE_DAYS = 30;
/** A cloud list price older than this many days is called out as old (the job reads it daily). */
export const CLOUD_STALE_DAYS = 7;

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
