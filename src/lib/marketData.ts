/**
 * Market Data Service — 2026
 *
 * Kolejność prób:
 *  1. /api/quotes  → Vercel Function + yahoo-finance2  (PRODUKCJA ✓)
 *  2. /proxy/stooq → Vite dev proxy + Stooq           (LOKALNIE ✓)
 *  3. corsproxy.io → publiczny CORS proxy              (FALLBACK)
 */

import type { MarketQuote, FXRate } from '@/types'

const GPW_SET     = new Set(['ASB','CBF','DIAG','DNG','SNK','SYN2','PKN','CDR','PKO','PZU','KGHM','LPP','XTB','ALE','CPS','MBK','OPL','PEO','PGE','PGN','JSW'])
const LSE_SET     = new Set(['PFC','BP','BARC','HSBA','LLOY','RIO','SHEL'])
const PRIVATE_SET = new Set(['SPX'])

export function stooqSymbol(ticker: string): string | null {
  if (PRIVATE_SET.has(ticker)) return null
  if (GPW_SET.has(ticker))     return `${ticker.toLowerCase()}.pl`
  if (LSE_SET.has(ticker))     return `${ticker.toLowerCase()}.uk`
  return `${ticker.toLowerCase()}.us`
}

// ─── Strategia 1: /api/quotes (Vercel Function + yahoo-finance2) ──

async function fetchViaVercelAPI(tickers: string[]): Promise<MarketQuote[]> {
  const resp = await fetch(`/api/quotes?tickers=${tickers.join(',')}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!resp.ok) throw new Error(`/api/quotes HTTP ${resp.status}`)

  const json = await resp.json() as {
    quotes?: Array<{
      ticker: string; price: number; previousClose: number
      change: number; changePct: number; volume: number
      currency: string; name?: string
    }>
    error?: string
  }

  if (json.error) throw new Error(json.error)

  return (json.quotes ?? []).map(q => ({
    ticker:        q.ticker,
    price:         q.price,
    previousClose: q.previousClose,
    change:        q.change,
    changePercent: q.changePct,
    volume:        q.volume,
    currency:      q.currency,
    lastUpdated:   new Date().toISOString(),
  }))
}

// ─── Strategia 2: Vite proxy + Stooq CSV ────────────────────────

function parseStooqCSV(text: string, map: Record<string, string>): MarketQuote[] {
  if (!text || text.startsWith('<') || !text.includes(',')) return []
  const lines = text.trim().split('\n')
  const out: MarketQuote[] = []
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',')
    if (c.length < 7) continue
    const close = parseFloat(c[6]), open = parseFloat(c[3])
    if (isNaN(close) || close <= 0) continue
    const sym    = c[0].trim()
    const ticker = map[sym] ?? sym.split('.')[0].toUpperCase()
    const prev   = open > 0 ? open : close
    const sfx    = sym.split('.').pop()
    out.push({
      ticker, price: close, previousClose: prev,
      change: close - prev,
      changePercent: prev > 0 ? (close - prev) / prev : 0,
      volume:   parseInt(c[7]) || 0,
      currency: sfx === 'pl' ? 'PLN' : sfx === 'uk' ? 'GBP' : sfx === 'nl' ? 'EUR' : 'USD',
      lastUpdated: new Date().toISOString(),
    })
  }
  return out
}

async function fetchViaViteProxy(tickers: string[]): Promise<MarketQuote[]> {
  const map: Record<string, string> = {}
  const syms: string[] = []
  for (const t of tickers) {
    const s = stooqSymbol(t); if (s) { map[s] = t; syms.push(s) }
  }
  if (!syms.length) return []
  const r = await fetch(`/proxy/stooq/q/l/?s=${syms.join(',')}&f=sd2t2ohlcvn&h&e=csv`, {
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  })
  if (!r.ok) throw new Error(`Stooq ${r.status}`)
  return parseStooqCSV(await r.text(), map)
}

async function fetchViaCorsProxy(tickers: string[]): Promise<MarketQuote[]> {
  const map: Record<string, string> = {}
  const syms: string[] = []
  for (const t of tickers) {
    const s = stooqSymbol(t); if (s) { map[s] = t; syms.push(s) }
  }
  if (!syms.length) return []
  const target = encodeURIComponent(`https://stooq.com/q/l/?s=${syms.join(',')}&f=sd2t2ohlcvn&h&e=csv`)
  const r = await fetch(`https://corsproxy.io/?url=${target}`, {
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) throw new Error(`corsproxy ${r.status}`)
  return parseStooqCSV(await r.text(), map)
}

// ─── Główna funkcja ──────────────────────────────────────────────

export async function fetchQuotes(
  tickers: string[],
  onProgress?: (done: number, total: number) => void
): Promise<Record<string, MarketQuote>> {
  const pub = tickers.filter(t => !PRIVATE_SET.has(t))
  const res: Record<string, MarketQuote> = {}
  const BATCH = 20
  let done = 0

  for (let i = 0; i < pub.length; i += BATCH) {
    const batch = pub.slice(i, i + BATCH)
    let quotes: MarketQuote[] = []

    try {
      quotes = await fetchViaVercelAPI(batch)
      if (quotes.length) console.log(`[/api/quotes yahoo-finance2] ✓ ${quotes.length}`)
    } catch (e1) {
      console.warn('[api/quotes]', (e1 as Error).message)
      try {
        quotes = await fetchViaViteProxy(batch)
        if (quotes.length) console.log(`[vite/stooq] ✓ ${quotes.length}`)
      } catch (e2) {
        console.warn('[vite proxy]', (e2 as Error).message)
        try {
          quotes = await fetchViaCorsProxy(batch)
          if (quotes.length) console.log(`[corsproxy] ✓ ${quotes.length}`)
        } catch (e3) {
          console.error('[fetchQuotes] wszystkie źródła zawiodły')
        }
      }
    }

    for (const q of quotes) res[q.ticker] = q
    done += batch.length
    onProgress?.(Math.min(done, pub.length), pub.length)
    if (i + BATCH < pub.length) await sleep(200)
  }

  return res
}

// ─── NBP FX ──────────────────────────────────────────────────────

export async function fetchNBPRates(): Promise<FXRate[]> {
  const today = new Date().toISOString().slice(0, 10)
  const fb: FXRate[] = [
    {from:'PLN',to:'PLN',rate:1,   date:today},
    {from:'USD',to:'PLN',rate:3.85,date:today},
    {from:'EUR',to:'PLN',rate:4.18,date:today},
    {from:'GBP',to:'PLN',rate:4.92,date:today},
    {from:'CHF',to:'PLN',rate:4.35,date:today},
  ]
  try {
    const r = await fetch('/api/fx', { signal: AbortSignal.timeout(6000) })
    if (r.ok) {
      const j = await r.json() as { rates: Record<string, number>; date: string }
      const out: FXRate[] = Object.entries(j.rates).map(([c, v]) => ({from:c,to:'PLN',rate:v,date:j.date??today}))
      if (out.length > 1) return out
    }
  } catch { /* */ }
  try {
    const r = await fetch('/proxy/nbp/api/exchangerates/tables/A/?format=json', { signal: AbortSignal.timeout(5000) })
    if (r.ok) {
      const d = await r.json() as Array<{rates:Array<{code:string;mid:number}>}>
      const out: FXRate[] = [{from:'PLN',to:'PLN',rate:1,date:today}]
      for (const x of (d[0]?.rates??[])) out.push({from:x.code,to:'PLN',rate:x.mid,date:today})
      if (out.length > 1) return out
    }
  } catch { /* */ }
  return fb
}

// ─── Utils ───────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export function isMarketOpen(): boolean {
  const d = new Date(), day = d.getDay(), h = d.getUTCHours()
  return day >= 1 && day <= 5 && h >= 7 && h <= 21
}

export function getPrivateTickers(t: string[]): string[] { return t.filter(x => PRIVATE_SET.has(x)) }

export async function testConnection(): Promise<'api' | 'proxy' | 'cors' | 'none'> {
  try {
    const r = await fetch('/api/quotes?tickers=PKN', { signal: AbortSignal.timeout(6000), cache: 'no-store' })
    if (r.ok) { const j = await r.json() as any; if ((j.quotes?.length ?? 0) > 0) return 'api' }
  } catch { /* */ }
  try {
    const r = await fetch('/proxy/stooq/q/l/?s=pkn.pl&f=sd2&h&e=csv', { signal: AbortSignal.timeout(4000), cache:'no-store' })
    if (r.ok) { const t = await r.text(); if (t.includes(',') && t.length > 20) return 'proxy' }
  } catch { /* */ }
  try {
    const u = `https://corsproxy.io/?url=${encodeURIComponent('https://stooq.com/q/l/?s=pkn.pl&f=sd2&h&e=csv')}`
    const r = await fetch(u, { signal: AbortSignal.timeout(8000), cache:'no-store' })
    if (r.ok) { const t = await r.text(); if (t.includes(',') && t.length > 20) return 'cors' }
  } catch { /* */ }
  return 'none'
}
