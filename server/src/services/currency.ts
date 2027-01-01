/** 沒有報價可參考時，由代碼後綴推斷交易幣別（上市 .TW 與上櫃 .TWO 都是台幣） */
export function currencyOfSymbol(symbol: string): string {
  return /\.TWO?$/i.test(symbol) ? 'TWD' : 'USD';
}
