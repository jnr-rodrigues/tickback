import { createServer, type Server } from 'node:http';
import { PROTOCOL_VERSION } from '@tickback/protocol';

export interface ServerOptions {
  readonly version: string;
}

export function createMatchmakerServer({ version }: ServerOptions): Server {
  return createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version, protocol: PROTOCOL_VERSION }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });
}
