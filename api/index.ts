import { createApp } from '../apps/server/dist/app.js';

/**
 * Vercel Node function entry.
 *
 * The server workspace is compiled to `apps/server/dist` by the root build
 * command before Vercel bundles this function. Keeping this file tiny means the
 * same Express app factory runs locally (via `apps/server/src/server.ts`) and
 * on Vercel.
 */
const app = createApp();

export default app;
