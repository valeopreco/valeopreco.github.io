// Busca na API oficial do Mercado Livre o preço atual dos anúncios listados em
// scripts/ml-anuncios.json e grava a mediana por referência em public/data/precos-ml.json.
//
// Precisa de ML_CLIENT_ID e ML_CLIENT_SECRET (Secrets do GitHub). Sem eles, ou se a API
// falhar, não quebra o build: o app segue com os preços estimados.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const API = 'https://api.mercadolibre.com';
const OUT = new URL('../public/data/precos-ml.json', import.meta.url);
const LOTE = 20; // anúncios por chamada (multiget)
const { ML_CLIENT_ID: id, ML_CLIENT_SECRET: secret } = process.env;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Repete com espera crescente quando a API responde 429 (limite de requisições). */
async function chamar(url, init = {}, tentativas = 5) {
  for (let i = 0; i < tentativas; i++) {
    const res = await fetch(url, init);
    if (res.status !== 429) return res;
    const espera = 1000 * 2 ** i + Math.random() * 500;
    console.warn(`429 do Mercado Livre; nova tentativa em ${Math.round(espera)} ms`);
    await sleep(espera);
  }
  throw new Error('Limite de requisições do Mercado Livre persistiu.');
}

async function token() {
  const res = await chamar(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // Nunca imprime as credenciais; só o motivo devolvido pela API.
    throw new Error(`token recusado (${res.status} ${body.error ?? ''} ${body.message ?? ''})`.trim());
  }
  return body.access_token;
}

function mediana(valores) {
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

async function main() {
  if (!id || !secret) {
    console.log('Mercado Livre: ML_CLIENT_ID/ML_CLIENT_SECRET não configurados; pulando.');
    return;
  }
  const mapa = JSON.parse(await readFile(new URL('./ml-anuncios.json', import.meta.url), 'utf8'));
  delete mapa._comentario;
  const todos = [...new Set(Object.values(mapa).flat())].filter((x) => /^MLB\d+$/.test(x));
  if (!todos.length) {
    console.log('Mercado Livre: nenhum anúncio listado em scripts/ml-anuncios.json; pulando.');
    return;
  }

  const bearer = await token();
  const precos = {};
  for (let i = 0; i < todos.length; i += LOTE) {
    const ids = todos.slice(i, i + LOTE).join(',');
    const res = await chamar(`${API}/items?ids=${ids}&attributes=id,title,price,currency_id,status`, {
      headers: { authorization: `Bearer ${bearer}`, accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`consulta de anúncios falhou (${res.status})`);
    for (const r of await res.json()) {
      const b = r.body ?? {};
      const ok = r.code === 200 && b.status === 'active' && b.currency_id === 'BRL' && b.price > 0;
      precos[b.id ?? r.id] = ok ? { preco: b.price, titulo: b.title } : null;
      if (!ok) console.log(`  ${b.id ?? '?'}: ignorado (${r.code !== 200 ? `código ${r.code}` : b.status ?? 'sem preço'})`);
    }
    await sleep(300);
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const referencias = {};
  for (const [ref, anuncios] of Object.entries(mapa)) {
    const validos = anuncios.map((a) => precos[a]).filter(Boolean);
    if (!validos.length) continue;
    const cents = Math.round(mediana(validos.map((v) => v.preco)) * 100);
    referencias[ref] = {
      priceCents: cents,
      anuncios: validos.length,
      source: `Mercado Livre, mediana de ${validos.length} ${validos.length === 1 ? 'anúncio' : 'anúncios'}`,
      updatedAt: hoje,
    };
    console.log(`  ${ref}: R$ ${(cents / 100).toFixed(2)} (${validos.map((v) => v.preco).join(' / ')})`);
  }

  await mkdir(new URL('.', OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ geradoEm: hoje, referencias }));
  console.log(`Mercado Livre: ${Object.keys(referencias).length} referências com preço real.`);
}

main().catch((e) => {
  console.warn(`Aviso: preços do Mercado Livre não atualizados (${e.message}). O app segue com as estimativas.`);
});
