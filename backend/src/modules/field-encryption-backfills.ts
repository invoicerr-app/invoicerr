import type { BackfillLog } from '@/lib/field-encryption/backfill';
import { logKeyUsage } from '@/lib/field-encryption/key-usage';

import { backfillClientContacts } from './clients/contacts/client-contact-backfill';
import { backfillCompanyBankDetails } from './company/company-bank-backfill';

/** Every field encryption backfill in turn, then which data keys are still needed. */
export async function runFieldEncryptionBackfills(log: BackfillLog): Promise<void> {
  await backfillCompanyBankDetails(log);
  await backfillClientContacts(log);
  await logKeyUsage(log);
}
