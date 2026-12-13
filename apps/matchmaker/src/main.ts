import { createMatchmakerServer } from './server.js';

const port = Number(process.env.PORT ?? 8080);
const version = process.env.APP_VERSION ?? 'dev';

const server = createMatchmakerServer({ version });
server.listen(port, () => {
  console.log(`tickback matchmaker ${version} listening on :${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
