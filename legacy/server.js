const { openDb } = require('./src/db');
const { createApp } = require('./src/app');

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

const db = openDb();
createApp(db).listen(port, host, () => {
  console.log(`Sales funnel app running at http://localhost:${port}`);
});
