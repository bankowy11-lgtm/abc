/**
 * Vercel Serverless Function — /api/quotes
 * Pobiera kursy akcji przez pakiet yahoo-finance2
 * który automatycznie obsługuje autentykację Yahoo Finance
 *
 * GET /api/quotes?tickers=PKN,NVDA,MSFT,ASML,PFC
 */

import yahooFinance from 'yahoo-finance2'

// Mapowanie: ticker → Yahoo Finance symbol
const GPW = new Set([
  'ASB','CBF','DIAG','DNG','SNK','SYN2','PKN',
  'CDR','PKO','PZU','KGHM','LPP','XTB','ALE',
  'CPS','MBK','OPL','PEO','PGE','PGN','JSW',
])
const LSE     = new Set(['PFC','BP','BARC','HSBA','LLOY','RIO','SHEL'])
const PRIVATE = new Set(['SPX'])  // SpaceX — nie notowana

function toYahooSymbol(ticker) {
  if (PRIVATE.has(ticker)) return null
  if (GPW.has(ticker))     return `${ticker}.WA`   // Warsaw Stock Exchange
  if (LSE.has(ticker))     return `${ticker}.L`    // London Stock Exchange
  return ticker                                     // US: NVDA, MSFT, ASML itp.
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin',  '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Cache-Control', 'no-store, max-age=0')

  if (req.method === 'OPTIONS') { res.status(200).end(); return }

  const tickersParam = req.query.tickers
  if (!tickersParam) {
    res.status(400).json({ error: 'Brak parametru ?tickers=PKN,NVDA,...' })
    return
  }

  // Zbuduj mapę: yahooSymbol → originalTicker
  const inputTickers = tickersParam.split(',').map(t => t.trim().toUpperCase())
  const symbolMap    = {}
  const yahooSymbols = []

  for (const t of inputTickers) {
    const sym = toYahooSymbol(t)
    if (sym) {
      symbolMap[sym] = t
      yahooSymbols.push(sym)
    }
  }

  if (!yahooSymbols.length) {
    res.status(200).json({ quotes: [], source: 'yahoo-finance2', ts: new Date().toISOString() })
    return
  }

  try {
    // yahoo-finance2 automatycznie obsługuje crumb / cookies
    const results = await yahooFinance.quote(yahooSymbols, {
      fields: [
        'symbol',
        'shortName',
        'regularMarketPrice',
        'regularMarketPreviousClose',
        'regularMarketChange',
        'regularMarketChangePercent',
        'regularMarketVolume',
        'regularMarketOpen',
        'regularMarketDayHigh',
        'regularMarketDayLow',
        'marketCap',
        'trailingPE',
        'dividendYield',
        'fiftyTwoWeekHigh',
        'fiftyTwoWeekLow',
        'currency',
        'exchangeName',
        'marketState',
      ],
    })

    // Normalizuj do tablicy (quote() zwraca obiekt lub tablicę)
    const arr = Array.isArray(results) ? results : [results]

    const quotes = arr
      .filter(q => q && q.regularMarketPrice && q.regularMarketPrice > 0)
      .map(q => ({
        ticker:        symbolMap[q.symbol] ?? q.symbol.replace(/\.(WA|L|DE|NL)$/, ''),
        name:          q.shortName          ?? q.symbol,
        price:         q.regularMarketPrice,
        previousClose: q.regularMarketPreviousClose ?? q.regularMarketPrice,
        change:        q.regularMarketChange        ?? 0,
        changePct:     (q.regularMarketChangePercent ?? 0) / 100,
        open:          q.regularMarketOpen          ?? q.regularMarketPrice,
        dayHigh:       q.regularMarketDayHigh       ?? null,
        dayLow:        q.regularMarketDayLow        ?? null,
        volume:        q.regularMarketVolume        ?? 0,
        marketCap:     q.marketCap                  ?? null,
        peRatio:       q.trailingPE                 ?? null,
        dividendYield: q.dividendYield              ?? null,
        week52High:    q.fiftyTwoWeekHigh           ?? null,
        week52Low:     q.fiftyTwoWeekLow            ?? null,
        currency:      q.currency                   ?? 'PLN',
        exchange:      q.exchangeName               ?? '',
        marketState:   q.marketState                ?? 'CLOSED',
      }))

    console.log(`[/api/quotes] ✓ Yahoo Finance: ${quotes.length}/${yahooSymbols.length} kursów`)

    res.status(200).json({
      quotes,
      source:  'yahoo-finance2',
      fetched: quotes.length,
      total:   yahooSymbols.length,
      ts:      new Date().toISOString(),
    })

  } catch (err) {
    console.error('[/api/quotes] Error:', err.message)
    res.status(500).json({
      error:  err.message,
      quotes: [],
      source: 'error',
    })
  }
}
