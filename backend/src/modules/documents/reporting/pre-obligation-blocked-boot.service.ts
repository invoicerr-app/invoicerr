import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';

import { markPreObligationBlockedDeclarations } from './mark-pre-obligation-blocked';

/** Runs the pass at every boot, without delaying or failing it. */
@Injectable()
export class PreObligationBlockedBootService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PreObligationBlockedBootService.name);

  onApplicationBootstrap(): void {
    void this.run();
  }

  async run(): Promise<void> {
    try {
      const added = await markPreObligationBlockedDeclarations((documentId, error) => {
        this.logger.warn(`Blocked declaration of document ${documentId} left as is: ${String(error)}`);
      });
      if (added > 0) this.logger.log(`${added} blocked declaration(s) marked as not required.`);
    } catch (error) {
      this.logger.error(`Could not review the blocked declarations: ${String(error)}`);
    }
  }
}
