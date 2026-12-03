import { Module } from '@nestjs/common';

import { ErrorTrackingConsentController } from './error-tracking-consent.controller';
import { ErrorTrackingConsentService } from './error-tracking-consent.service';

/**
 * Always imported: the route answers `available: false` on an instance without error tracking, so the
 * frontend has one place to ask whether there is anything to decide. The service is exported for
 * `ErrorTrackingInterceptor`, which reads the same decision before reporting a server error.
 */
@Module({
  controllers: [ErrorTrackingConsentController],
  providers: [ErrorTrackingConsentService],
  exports: [ErrorTrackingConsentService],
})
export class ErrorTrackingConsentModule {}
