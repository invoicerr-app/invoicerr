import { SUPPORTED_RENDER_LANGUAGES } from '@/modules/documents/rendering/language/supported-languages';

import { mailT } from './i18n';
import {
  buildBlockedZipWarningEmail,
  buildDeletionWarningEmail,
  ctaButtonHtml,
  layoutFooterHtml,
  layoutFooterText,
} from './system-email-templates';

/**
 * buildBlockedZipWarningEmail and buildDeletionWarningEmail now share one private helper (SonarCloud
 * duplicated block in system-email-templates.ts). The two functions below are the bodies they had
 * before that change, kept here as the oracle: subject, text and HTML must stay identical, byte for
 * byte, in every supported language and at both milestones.
 */
const APP_URL = 'https://app.example.test';

function legacyBlockedZip(daysRemaining: number, language: string) {
  const t = mailT(language);
  const settingsUrl = `${APP_URL}/settings/billing`;
  const count = daysRemaining;
  return {
    subject: t('billingWarning.blockedZip.subject', { count }),
    text:
      `${t('layout.greeting')}\n\n` +
      `${t('billingWarning.blockedZip.introText', { count })}\n\n` +
      `${t('billingWarning.manageLine').replace('{settingsUrl}', settingsUrl)}\n\n` +
      layoutFooterText(t, APP_URL),
    html:
      `<h2>${t('billingWarning.blockedZip.heading')}</h2>` +
      `<p>${t('layout.greeting')}</p><p>${t('billingWarning.blockedZip.introHtml', { count })}</p>` +
      `<p>${ctaButtonHtml(settingsUrl, t('billingWarning.ctaLabel'))}</p>` +
      layoutFooterHtml(t, APP_URL),
  };
}

function legacyDeletion(daysRemaining: number, language: string) {
  const t = mailT(language);
  const settingsUrl = `${APP_URL}/settings/billing`;
  const count = daysRemaining;
  return {
    subject: t('billingWarning.deletion.subject', { count }),
    text:
      `${t('layout.greeting')}\n\n` +
      `${t('billingWarning.deletion.textBody', { count })}\n\n` +
      `${t('billingWarning.manageLine').replace('{settingsUrl}', settingsUrl)}\n\n` +
      layoutFooterText(t, APP_URL),
    html:
      `<h2>${t('billingWarning.deletion.heading')}</h2>` +
      `<p>${t('layout.greeting')}</p><p>${t('billingWarning.deletion.htmlBody', { count })}</p>` +
      `<p><a href="${settingsUrl}" style="background: #dc3545; color: white; padding: 12px 24px; ` +
      `text-decoration: none; border-radius: 6px; display: inline-block;">${t('billingWarning.ctaLabel')}</a></p>` +
      layoutFooterHtml(t, APP_URL),
  };
}

const CASES = SUPPORTED_RENDER_LANGUAGES.flatMap((language) => [
  { language, daysRemaining: 7 },
  { language, daysRemaining: 1 },
]);

describe('billing warning emails are unchanged by the shared helper', () => {
  it.each(CASES)('blocked-zip warning, $language, J-$daysRemaining', ({ language, daysRemaining }) => {
    expect(buildBlockedZipWarningEmail({ appUrl: APP_URL, daysRemaining, language })).toStrictEqual(
      legacyBlockedZip(daysRemaining, language),
    );
  });

  it.each(CASES)('deletion warning, $language, J-$daysRemaining', ({ language, daysRemaining }) => {
    expect(buildDeletionWarningEmail({ appUrl: APP_URL, daysRemaining, language })).toStrictEqual(
      legacyDeletion(daysRemaining, language),
    );
  });

  it('defaults to English when no language is given', () => {
    expect(buildDeletionWarningEmail({ appUrl: APP_URL, daysRemaining: 7 })).toStrictEqual(
      legacyDeletion(7, 'en'),
    );
  });
});
