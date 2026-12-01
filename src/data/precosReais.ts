import type { PriceReference } from '@vale/engine';

/** Formato de public/data/precos-ml.json, gerado no build por scripts/mercadolivre.mjs. */
export interface PrecosReais {
  geradoEm: string;
  referencias: Record<string, { priceCents: number; anuncios: number; source: string; updatedAt: string }>;
}

let cache: Promise<PrecosReais | null> | null = null;

export function loadPrecosReais(): Promise<PrecosReais | null> {
  cache ??= fetch(`${import.meta.env.BASE_URL}data/precos-ml.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<PrecosReais>) : null))
    .then((d) => (d && typeof d === 'object' && d.referencias ? d : null))
    .catch(() => null);
  return cache;
}

/**
 * Troca o preço estimado pelo preço real conferido no Mercado Livre, com fonte e data.
 * A correção pelo IPCA é aplicada depois e só conta meses posteriores a essa data.
 */
export function applyPrecosReais(refs: PriceReference[], data: PrecosReais | null): PriceReference[] {
  if (!data) return refs;
  return refs.map((ref) => {
    const real = data.referencias[ref.id.replace(/^seed-/, '')];
    if (!real || !(real.priceCents > 0)) return ref;
    return { ...ref, priceCents: real.priceCents, source: real.source, updatedAt: real.updatedAt, estimated: false };
  });
}
