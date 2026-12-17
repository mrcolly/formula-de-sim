#!/usr/bin/env node
// Serves the GUI to watch a race in the browser: the page in gui/, the race
// engine in src/ (the browser runs it) and the track files.
//
//   node src/gui-server.js [--port 8765]
//
// Listens on this computer only (127.0.0.1).

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTracks } from './track.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOLDERS = ['gui', 'src', 'tracks']; // the only folders served
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.dat': 'text/plain; charset=utf-8',
};

/** The file a URL path asks for, or null if it is not one we serve. */
function fileFor(urlPath) {
  const relative = urlPath === '/' ? 'gui/index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.resolve(ROOT, relative);
  const folder = path.relative(ROOT, file).split(path.sep)[0];
  if (!FOLDERS.includes(folder) || !file.startsWith(ROOT + path.sep) || !TYPES[path.extname(file)]) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

function handle(request, response) {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname === '/api/tracks') {
    response.writeHead(200, { 'content-type': 'application/json' });
    return response.end(JSON.stringify(listTracks()));
  }
  const file = fileFor(pathname);
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    return response.end('Not found');
  }
  response.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(response);
}

const portArg = process.argv.indexOf('--port');
const port = portArg > 0 ? Number(process.argv[portArg + 1]) : 8765;
const server = http.createServer(handle);
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use: try --port ${port + 1}` : error.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => console.log(`Formula Dé race viewer: http://localhost:${port}`));
