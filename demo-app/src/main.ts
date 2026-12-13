import { createApp } from './app.js';
import { configFromEnv } from './config.js';

const config = configFromEnv();
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const host = process.env.HOST ?? '127.0.0.1';

createApp(config).listen(port, host, () => {
  console.log(
    `Fernleaf Supply v${config.version}${config.plantedBug ? ' (PLANTED_BUG on)' : ''} on http://${host}:${port}`,
  );
});
