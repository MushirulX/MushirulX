// Local preview of README.md in light and dark at GitHub's README width: npm run preview
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT ?? 4173);

const page = async () => {
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const panel = (theme) => `<section class="${theme}"><h2>${theme}</h2><article>${
    readme.replace(/<source[^>]*>/g, '').replaceAll('-light.svg', `-${theme}.svg`)}</article></section>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Profile preview</title>
<style>*{box-sizing:border-box}body{margin:0;display:flex;flex-wrap:wrap;font:16px/1.5 -apple-system,sans-serif}
section{flex:1 1 894px;padding:24px;min-width:0}article{max-width:846px;margin:auto}h2{max-width:846px;margin:0 auto 16px;font-size:14px;text-transform:capitalize}
p{margin:0 0 16px}img{max-width:100%;vertical-align:middle}.light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#f0f6fc}</style>
${panel('dark')}${panel('light')}</html>`;
};

createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') {
      const html = await page();
      res.writeHead(200, { 'content-type': 'text/html' }).end(html);
    } else if (/^\/profile\/cards\/[a-z0-9-]+\.svg$/.test(path)) {
      const svg = await readFile(new URL(`.${path}`, root));
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' }).end(svg);
    } else {
      res.writeHead(404).end('Not found');
    }
  } catch (e) {
    res.writeHead(500).end(e.message);
  }
}).listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));
