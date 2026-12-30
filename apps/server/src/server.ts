import { createApp } from './app.js';
import { env } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { disconnectPrisma } from './lib/prisma.js';

const logger = createLogger(env.logLevel);
const app = createApp({ logger });

const server = app.listen(env.port, () => {
  logger.info(
    { port: env.port, nodeEnv: env.nodeEnv, appOrigins: env.appOrigins },
    'DevTrack API listening',
  );
});

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down API server');

  server.close(() => {
    void disconnectPrisma()
      .catch((error: unknown) => {
        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'error disconnecting Prisma',
        );
      })
      .finally(() => {
        process.exit(0);
      });
  });

  // Do not hang forever if an open connection prevents server.close().
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
