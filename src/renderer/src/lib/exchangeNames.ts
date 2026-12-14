/**
 * Lesbare Namen für Yahoos Börsenkürzel in der Suche.
 *
 * Viele Aktien sind an mehreren Börsen gelistet, teils als verschiedene Papiere (XPeng etwa als
 * US-ADR in New York und als Aktie in Hongkong). Mit "NYQ" und "HKG" allein ist das für die
 * meisten nicht zu unterscheiden.
 */
const EXCHANGE_NAMES: Record<string, string> = {
  NYQ: 'New York (NYSE)',
  NMS: 'Nasdaq',
  NGM: 'Nasdaq',
  NCM: 'Nasdaq',
  NAS: 'Nasdaq',
  ASE: 'NYSE American',
  PCX: 'NYSE Arca',
  BTS: 'Cboe USA',
  PNK: 'USA außerbörslich (OTC)',
  OQB: 'USA außerbörslich (OTC)',
  OQX: 'USA außerbörslich (OTC)',
  HKG: 'Hongkong',
  SHH: 'Shanghai',
  SHZ: 'Shenzhen',
  TYO: 'Tokio',
  KSC: 'Seoul',
  KOE: 'Seoul (Kosdaq)',
  TAI: 'Taiwan',
  SES: 'Singapur',
  JKT: 'Jakarta',
  NSI: 'Indien (NSE)',
  BSE: 'Indien (BSE)',
  ASX: 'Sydney',
  GER: 'Xetra',
  FRA: 'Frankfurt',
  STU: 'Stuttgart',
  MUN: 'München',
  BER: 'Berlin',
  DUS: 'Düsseldorf',
  HAM: 'Hamburg',
  HAN: 'Hannover',
  LSE: 'London',
  IOB: 'London (Int. Order Book)',
  PAR: 'Paris',
  AMS: 'Amsterdam',
  BRU: 'Brüssel',
  LIS: 'Lissabon',
  MIL: 'Mailand',
  MCE: 'Madrid',
  EBS: 'Zürich (SIX)',
  VIE: 'Wien',
  STO: 'Stockholm',
  CPH: 'Kopenhagen',
  OSL: 'Oslo',
  HEL: 'Helsinki',
  WSE: 'Warschau',
  IST: 'Istanbul',
  TOR: 'Toronto',
  VAN: 'Toronto (TSXV)',
  CNQ: 'Kanada (CSE)',
  SAO: 'São Paulo',
  MEX: 'Mexiko',
  BUE: 'Buenos Aires',
  JNB: 'Johannesburg'
}

export function exchangeName(code: string | null): string | null {
  if (!code) return null
  return EXCHANGE_NAMES[code] ?? code
}
