/** Own queue, so sweeps never compete with document send jobs. */
export const Q_BACKUP = 'instance-backup';

export const BACKUP_SWEEP_JOB_NAME = 'backup-sweep';

/** BullMQ derives the scheduler id from the repeat options, not from this value. */
export const BACKUP_SWEEP_JOB_ID = 'backup-sweep-singleton';
