// Local server for baslat.bat. Not used on GitHub Pages.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { exec } from 'node:child_process';

// Keep the port fixed: the browser stores the project per address, port included.
const PORT = 5180;
const URL_ = `http://localhost:${PORT}/`;
const ROOT = import.meta.dirname;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const openBrowser = () => { if (!process.argv.includes('--no-open')) exec(`start "" "${URL_}"`); };

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, URL_);
    const file = path.join(ROOT, decodeURIComponent(pathname), pathname.endsWith('/') ? 'index.html' : '');
    if (!file.startsWith(ROOT + path.sep)) throw new Error('outside root');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});

server.on('error', async (e) => {
  const page = e.code === 'EADDRINUSE' && await fetch(URL_).then((r) => r.text()).catch(() => '');
  if (page && page.includes('<title>Sanem Studio</title>')) {
    console.log('Sanem Studio zaten calisiyor, tarayici aciliyor.');
    openBrowser();
    return;
  }
  console.error(e.code === 'EADDRINUSE' ? `${PORT} portunu baska bir program kullaniyor.` : e.message);
  process.exitCode = 1;
});
server.listen(PORT, 'localhost', () => {
  console.log(`Sanem Studio calisiyor: ${URL_}`);
  console.log('Kapatmak icin bu pencereyi kapat.');
  openBrowser();
});
