import { buildApp } from './app.js';
import { config } from './config/env.js';
import { closeScheduledJobs, initializeScheduledJobs } from './jobs/index.js';
import { connectPrisma, disconnectPrisma } from './plugins/prisma.js';
import { redis } from './plugins/redis.js';

async function main() {
  await connectPrisma();
  const app = await buildApp();

  // Initialize Background Scheduled Jobs
  await initializeScheduledJobs();

  // Graceful Shutdown
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
  for (const signal of signals) {
    process.on(signal, async () => {
      console.log(`\nReceived ${signal}, shutting down gracefully...`);
      await app.close();
      await closeScheduledJobs();
      await disconnectPrisma();
      redis.disconnect();
      process.exit(0);
    });
  }

  // Start Server
  try {
    const address = await app.listen({
      port: config.PORT,
      host: config.HOST,
    });
    console.log(`🚀 Stocktify Backend Server running at: ${address}`);
    console.log(`📈 Market API: ${address}/api/v1/market/quote?symbols=AAPL,2330.TW`);
    console.log(`💚 Health Check: ${address}/health`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main();
