export function formatMoney(amount: number, currency = 'BRL'): string {
  const code = (currency || 'BRL').toUpperCase();
  const abs = Math.abs(amount);
  const formatted = abs.toFixed(2);
  const sign = amount < 0 ? '-' : '';

  if (code === 'BRL') return `${sign}R$ ${formatted}`;
  if (code === 'USD') return `${sign}US$ ${formatted}`;
  if (code === 'EUR') return `${sign}€ ${formatted}`;
  return `${sign}${formatted} ${code}`;
}

export function formatSignedMoney(amount: number, currency = 'BRL'): string {
  const prefix = amount > 0 ? '+' : '';
  return `${prefix}${formatMoney(amount, currency)}`;
}

export function formatAssetLabel(asset: string): string {
  switch (asset) {
    case 'R_100':
      return 'R_100 · Volatility 100 (24/7)';
    case 'R_75':
      return 'R_75 · Volatility 75 (24/7)';
    case '1HZ100V':
      return '1HZ100V · Volatility 100 1s (24/7)';
    default:
      return asset;
  }
}
