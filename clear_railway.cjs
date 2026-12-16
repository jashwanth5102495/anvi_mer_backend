const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL.includes('railway.internal') ? false : { rejectUnauthorized: false } });
(async () => {
  const client = await pool.connect();
  try {
    await client.query('DELETE FROM anvi_farmer_listings');
    await client.query('DELETE FROM anvi_mobile_users');
    await client.query('DELETE FROM anvi_orders');
    console.log('Cleared farmer listings, users, orders.');
    const r = await client.query('SELECT (SELECT COUNT(*) FROM anvi_farmer_listings) AS l, (SELECT COUNT(*) FROM anvi_mobile_users) AS u, (SELECT COUNT(*) FROM anvi_orders) AS o');
    console.log(JSON.stringify(r.rows[0]));
  } finally {
    client.release();
    await pool.end();
  }
})();
