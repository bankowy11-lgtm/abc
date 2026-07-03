/**
 * Vercel Serverless Function — /api/fx
 * Kursy walut z NBP (Narodowy Bank Polski)
 *
 * GET /api/fx
 */

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin',  '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Cache-Control', 'public, max-age=3600')

  if (req.method === 'OPTIONS') { res.status(200).end(); return }

  const today = new Date().toISOString().slice(0, 10)

  try {
    const response = await fetch('https://api.nbp.pl/api/exchangerates/tables/A/?format=json')
    if (!response.ok) throw new Error(`NBP HTTP ${response.status}`)

    const data  = await response.json()
    const rates = { PLN: 1 }
    for (const r of (data[0]?.rates ?? [])) {
      rates[r.code] = r.mid
    }

    console.log(`[/api/fx] ✓ NBP: ${Object.keys(rates).length} walut`)
    res.status(200).json({ rates, date: today, source: 'nbp' })

  } catch (err) {
    console.warn('[/api/fx] NBP error — fallback:', err.message)
    // Przybliżone kursy 2026 jako fallback
    res.status(200).json({
      rates: {
        PLN: 1, USD: 3.85, EUR: 4.18, GBP: 4.92,
        CHF: 4.35, SEK: 0.365, NOK: 0.35, CZK: 0.165,
        HUF: 0.011, DKK: 0.56, JPY: 0.025,
      },
      date:   today,
      source: 'fallback',
    })
  }
}
