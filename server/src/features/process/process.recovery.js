const INTERRUPTED_MESSAGE = '服务重启，处理任务已中断，请重新处理';

export function recoverInterruptedJobs(db) {
  const result = db.prepare(`
    UPDATE process_jobs
    SET status = 'failed', error_message = ?, completed_at = CURRENT_TIMESTAMP
    WHERE status = 'processing'
  `).run(INTERRUPTED_MESSAGE);
  return Number(result.changes);
}
