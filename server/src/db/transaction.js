const transactionDepth = new WeakMap();

export function runTransaction(db, action) {
  const depth = transactionDepth.get(db) || 0;
  if (depth > 0) {
    return action();
  }

  db.exec('BEGIN IMMEDIATE');
  transactionDepth.set(db, 1);
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) {
      db.exec('ROLLBACK');
    }
    throw err;
  } finally {
    transactionDepth.delete(db);
  }
}
