export function maintainDatabase(db) {
  const integrityRow = db.prepare('PRAGMA integrity_check').get();
  const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  db.exec('VACUUM');

  return {
    integrity: Object.values(integrityRow)[0],
    checkpointBusy: Number(checkpoint.busy || 0),
    checkpointLog: Number(checkpoint.log || 0),
    checkpointCheckpointed: Number(checkpoint.checkpointed || 0)
  };
}
