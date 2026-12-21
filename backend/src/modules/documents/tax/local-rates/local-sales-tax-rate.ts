/**
 * The combined state and local sales tax rate of a domestic sale, from the sourcing address: the
 * buyer's, except an in-state sale in a state the country data lists as origin-sourced, which takes
 * the seller's place of business. Only states the country data maps to rate files are looked up;
 * any other state, or an address the files do not cover, answers `undefined` and the caller keeps
 * the state base rate.
 */
import { SalesTaxSystemSpec } from '../types';
import { lookupSstCombinedRate, SstStore } from './sst-lookup';

export interface SalesTaxAddress {
  subdivision?: string | null;
  postalCode?: string | null;
}

export async function localSalesTaxRate(
  taxSystem: SalesTaxSystemSpec,
  seller: SalesTaxAddress,
  buyer: SalesTaxAddress,
  /** The invoice's own issue date, never the server clock. */
  issueDate: Date,
  store: SstStore,
): Promise<number | undefined> {
  const localRates = taxSystem.localRates;
  if (!localRates) return undefined;
  const buyerState = (buyer.subdivision ?? '').trim().toUpperCase();
  const sellerState = (seller.subdivision ?? '').trim().toUpperCase();
  const stateFips = localRates.stateFipsCodes[buyerState];
  if (!buyerState || !stateFips) return undefined;

  const intrastate = sellerState === buyerState;
  const originSourced = intrastate && localRates.originSourcedIntrastate.includes(buyerState);
  const postalCode = ((originSourced ? seller : buyer).postalCode ?? '').trim();
  if (!postalCode) return undefined;

  return lookupSstCombinedRate(store, {
    stateFips,
    postalCode,
    date: issueDate.toISOString().slice(0, 10).replace(/-/g, ''),
    intrastate,
  });
}
