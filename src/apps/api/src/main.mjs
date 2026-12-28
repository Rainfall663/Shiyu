import { createApiServer } from './server.mjs';

const port = Number(process.env.API_PORT || 3000);
const server = createApiServer();

server.listen(port, '0.0.0.0', () => {
  console.log(`Shiyu API listening on ${port}`);
});

function shutdown(signal) {
  server.close(() => {
    console.log(`Shiyu API stopped by ${signal}`);
    process.exit(0);
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
