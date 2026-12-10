import type { AssetClass } from './types'

/**
 * Ob eine Position ihren Kurs von CoinGecko bekommt - statt über Yahoo von der Börse.
 *
 * Nicht allein an der Anlageklasse festzumachen: ein Krypto-ETP wie der 21Shares Solana ist ein
 * börsengehandeltes Wertpapier, wird aber sinnvollerweise als Krypto eingeordnet. CoinGecko kennt
 * es nicht - sein Kurs blieb deshalb auf dem Stand des Anlegens stehen. Unterscheidbar sind beide
 * an der Kennung: CoinGecko vergibt kleingeschriebene Namen ('bitcoin', 'blazestake-staked-sol'),
 * Börsenkürzel sind großgeschrieben ('ASOL.DE', 'ETHEREUM-XBTE.ST').
 */
export function usesCoinGecko(position: {
  assetClass: AssetClass
  identifier: string | null
}): boolean {
  return (
    position.assetClass === 'CRYPTO' &&
    position.identifier !== null &&
    /^[a-z0-9-]+$/.test(position.identifier)
  )
}
