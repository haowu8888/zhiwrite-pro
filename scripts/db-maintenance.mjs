import dotenv from 'dotenv';
import { openDatabase } from '../server/src/db/connection.js';
import { maintainDatabase } from '../server/src/db/maintenance.js';

dotenv.config();

const dbPath = process.env.DATABASE_PATH || './data/app.sqlite';
const db = openDatabase(dbPath);
const result = maintainDatabase(db);
db.close();

console.log(JSON.stringify(result));
