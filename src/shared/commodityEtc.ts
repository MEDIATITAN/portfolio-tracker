/**
 * Erkennt börsengehandelte Rohstoff-Papiere (ETCs) am Namen, z.B. "WisdomTree Core Physical
 * Silver USD ETC", "iShares Physical Gold ETC", "Xetra-Gold".
 *
 * Yahoo führt sie als gewöhnliche ETFs, die Rohstoff-Suche findet sie nicht (dort gibt es nur
 * Futures). Wer sie anlegt, landet deshalb unter "Aktien & ETFs" - inhaltlich sind sie aber Gold,
 * Silber & Co. und gehören zu den Rohstoffen.
 *
 * Verlangt wird BEIDES: ein Rohstoff im Namen und ein Hinweis auf ein Rohstoff-Papier (ETC,
 * "Physical"). So bleibt ein "Gold Producers ETF" (Minenaktien) bei den Aktien, und Krypto-ETCs
 * wie "ETC Group Physical Bitcoin" werden ausdrücklich ausgenommen.
 */
const COMMODITY_WORDS =
  /\b(gold|silber|silver|platin|platinum|palladium|rhodium|kupfer|copper|nickel|zink|zinc|aluminium|aluminum|rohstoff\w*|commodit\w*|brent|wti|crude|oil|öl|erdgas|natural gas|weizen|wheat|corn|mais|soja|soybean|kaffee|coffee|zucker|sugar|kakao|cocoa|edelmetall\w*|precious metals?)\b/i
const ETC_HINTS = /\b(etc|physical|physisch\w*)\b|xetra-gold|euwax gold/i
const CRYPTO_WORDS =
  /\b(bitcoin|btc|ethereum|eth|ether|solana|sol|cardano|ada|xrp|ripple|crypto\w*|krypto\w*|staked|polkadot|dot|litecoin|avalanche|chainlink|tron|dogecoin)\b/i

export function isCommodityEtc(name: string): boolean {
  return COMMODITY_WORDS.test(name) && ETC_HINTS.test(name) && !CRYPTO_WORDS.test(name)
}
