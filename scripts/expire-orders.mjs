import dotenv from 'dotenv';
import { openDatabase } from '../server/src/db/connection.js';
import { expireRechargeOrders } from '../server/src/features/recharge/recharge.expire.js';

dotenv.config();

const dbPath = process.env.DATABASE_PATH || './data/app.sqlite';
const db = openDatabase(dbPath);
const changed = expireRechargeOrders(db);
db.close();

console.log(`Expired recharge orders: ${changed}`);
