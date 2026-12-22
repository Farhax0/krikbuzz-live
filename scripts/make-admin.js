import { init, pool, query } from '../server/db.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('Usage: npm run make-admin -- you@example.com');
  process.exit(1);
}
await init();
const { rowCount } = await query(`update users set role = 'admin' where email = $1`, [email]);
console.log(rowCount ? `${email} is now an admin.` : `No account for ${email}. Sign up first, then run this again.`);
await pool.end();
