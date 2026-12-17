import { createApp } from './app.ts';
import { readPort } from './config.ts';

const server = createApp();
const port = readPort(process.env.PORT);

server.on('error', (error) => {
  console.error(`Unable to start server: ${error.message}`);
  process.exitCode = 1;
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Service usage dashboard: http://127.0.0.1:${port}`);
});
