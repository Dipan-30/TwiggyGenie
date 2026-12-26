import { env, validateEnv } from './config/env.js';
import { connectDb } from './config/db.js';
import { createApp } from './app.js';

async function start() {
  validateEnv();
  await connectDb();
  const app = createApp();
  app.listen(env.port, () => {
    console.log(`Twiggy Genie server listening on http://localhost:${env.port}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});
