import { useState, useEffect, useCallback, useRef } from 'react'
import { fetchQuotes, fetchNBPRates, isMarketOpen, getPrivateTickers, testConnection } from '@/lib/marketData'
import { usePortfolioStore } from '@/store/portfolioStore'
import toast from 'react-hot-toast'

const REFRESH_MS = 5 * 60 * 1000
const STALE_MS   = 12 * 60 * 1000

export function useMarketData() {
  const { positions, updateQuotes, updateFXRates, quotesLastUpdated, setIsLoadingQuotes } = usePortfolioStore()

  const [isRefreshing, setIsRefreshing] = useState(false)
  const [progress,     setProgress]     = useState(0)
  const [fetchedCount, setFetchedCount] = useState(0)
  const [lastError,    setLastError]    = useState<string | null>(null)
  const [connMode,     setConnMode]     = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const tickers        = positions.map((p: any) => p.ticker)
  const privateTickers = getPrivateTickers(tickers)
  const publicTickers  = tickers.filter((t: string) => !privateTickers.includes(t))

  useEffect(() => {
    testConnection().then(mode => {
      const labels: Record<string, string> = {
        api: '● Yahoo Finance', proxy: '● Dev proxy', cors: '● corsproxy.io', none: '○ Offline',
      }
      setConnMode(labels[mode] ?? mode)
    })
  }, [])

  const refresh = useCallback(async (silent = false) => {
    if (!publicTickers.length || isRefreshing) return
    setIsRefreshing(true); setIsLoadingQuotes(true)
    setProgress(0); setFetchedCount(0); setLastError(null)

    const id = 'market-toast'
    if (!silent) toast.loading('Pobieranie kursów z Yahoo Finance…', { id })

    try {
      const fx = await fetchNBPRates()
      updateFXRates(fx)

      const quotes = await fetchQuotes(
        publicTickers,
        (done: number, total: number) => {
          setProgress(Math.round(done / total * 100))
          setFetchedCount(done)
        }
      )

      const count = Object.keys(quotes).length

      if (count === 0) {
        throw new Error('Brak danych rynkowych. Spróbuj za chwilę.')
      }

      updateQuotes(Object.values(quotes))
      setLastError(null)

      const skipMsg = privateTickers.length
        ? ` · ${privateTickers.join(',')} pominięto (spółka prywatna)`
        : ''

      if (!silent) {
        toast.success(`✓ Zaktualizowano ${count} kursów${skipMsg}`, { id, duration: 5000 })
      }

      // Odśwież info o połączeniu
      testConnection().then(mode => {
        const labels: Record<string, string> = {
          api: '● Yahoo Finance', proxy: '● Dev proxy', cors: '● corsproxy.io', none: '○ Offline',
        }
        setConnMode(labels[mode] ?? mode)
      })

    } catch (err: any) {
      const msg = err?.message ?? 'Błąd pobierania kursów'
      setLastError(msg)
      if (!silent) toast.error(msg, { id, duration: 6000 })
      console.error('[useMarketData]', err)
    } finally {
      setIsRefreshing(false)
      setIsLoadingQuotes(false)
      setProgress(100)
    }
  }, [publicTickers.join(','), isRefreshing]) // eslint-disable-line

  useEffect(() => {
    if (!tickers.length) return
    const lastMs  = quotesLastUpdated ? new Date(quotesLastUpdated as any).getTime() : 0
    const isStale = Date.now() - lastMs > STALE_MS

    if (isStale) {
      const t = setTimeout(() => refresh(true), 1500)
      return () => clearTimeout(t)
    }

    timerRef.current = setInterval(() => {
      if (isMarketOpen()) refresh(true)
    }, REFRESH_MS)

    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [tickers.length]) // eslint-disable-line

  const lastMs  = quotesLastUpdated ? new Date(quotesLastUpdated as any).getTime() : 0

  return {
    refresh:        () => refresh(false),
    isRefreshing,   progress,         fetchedCount,
    totalCount:     publicTickers.length,
    lastError,      isDataStale:      Date.now() - lastMs > STALE_MS,
    connMode,       quotesLastUpdated, privateTickers,
  }
}
