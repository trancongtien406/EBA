// Money = integer minor units + ISO 4217 currency. Providers often return decimal major units.
import { ProviderError } from './errors.mjs';

const EXP = { VND: 0, JPY: 0, KRW: 0, IDR: 2, USD: 2, EUR: 2, GBP: 2, INR: 2, THB: 2, SGD: 2, MYR: 2, PHP: 2, AUD: 2, CNY: 2, BHD: 3, KWD: 3 };
export const exponentOf = (cur) => {
  if (!/^[A-Z]{3}$/.test(cur || '')) throw new ProviderError('VALIDATION', 'BAD_CURRENCY', 'currency must be ISO 4217');
  if (!(cur in EXP)) throw new ProviderError('VALIDATION', 'UNKNOWN_CURRENCY_EXPONENT', `no exponent known for ${cur}`);
  return EXP[cur];
};
/** decimal major units (number|string) -> integer minor units, half away from zero. */
export function toMinor(amount, currency) {
  const n = Number(amount);
  if (!Number.isFinite(n)) throw new ProviderError('VALIDATION', 'BAD_AMOUNT', 'amount is not a finite number');
  const f = 10 ** exponentOf(currency);
  const v = Math.abs(n) * f;
  return Math.sign(n) * Math.round(v + 1e-9 * v);
}
export function fromMinor(minor, currency) {
  if (!Number.isInteger(minor)) throw new ProviderError('VALIDATION', 'BAD_AMOUNT', 'minor units must be an integer');
  return minor / 10 ** exponentOf(currency);
}
