import { createServer, request } from 'node:http';

const host = '127.0.0.1';
const port = Number(process.env.PUBLIC_NOTEBOOK_GATEWAY_PORT || 3105);
const upstreamPort = Number(process.env.PUBLIC_NOTEBOOK_WEB_PORT || 3104);
const page = '/v4/notebook/public';
const api = '/api/public-notebook';
const id = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const sourcePath = new RegExp(`^${api}/sources/${id}$`);
const sourceGuidePath = new RegExp(`^${api}/sources/${id}/guide$`);
const sourceRetryPath = new RegExp(`^${api}/sources/${id}/retry$`);
const sourcePromotePath = new RegExp(`^${api}/sources/${id}/promote$`);
const notePath = new RegExp(`^${api}/notes/${id}$`);
const reviewPath = new RegExp(`^${api}/admin/suggestions/${id}$`);
const suggestionQueue = `${api}/admin/suggestions`;
const fileImportPath = `${api}/import/file`;

function allowed(method, path) {
  if ((method === 'PATCH' || method === 'DELETE') && notePath.test(path)) {
    return true;
  }
  if (method === 'GET' || method === 'HEAD') {
    return path === page || path === '/v4/notebook' || path === '/favicon.svg'
      || /^\/_next\/static\/[a-zA-Z0-9_./%~-]+$/.test(path)
      || path === api || path === `${api}/admin` || path === suggestionQueue || path === `${api}/artifacts` || path === `${api}/usage` || sourcePath.test(path) || sourceGuidePath.test(path) || notePath.test(path);
  }
  return method === 'POST' && (
    path === `${api}/messages/stream` || path === `${api}/discover` || path === `${api}/suggestions` || path === `${api}/notes` || path === `${api}/artifacts` || path === `${api}/artifacts/generate` || path === `${api}/import` || path === `${api}/import/text` || path === fileImportPath || sourceRetryPath.test(path) || sourcePromotePath.test(path) || reviewPath.test(path)
  );
}

const server = createServer((incoming, outgoing) => {
  let path;
  try { path = new URL(incoming.url, 'http://localhost').pathname; }
  catch { outgoing.writeHead(400).end(); return; }

  if (path === '/' && ['GET', 'HEAD'].includes(incoming.method)) {
    outgoing.writeHead(302, { Location: page, 'Cache-Control': 'no-store' }).end();
    return;
  }
  if (!allowed(incoming.method, path) || path.includes('..')) {
    outgoing.writeHead(404).end();
    return;
  }
  if (incoming.method === 'POST') {
    const emptyPostAllowed = sourcePromotePath.test(path) || sourceRetryPath.test(path);
    const type = incoming.headers['content-type']?.split(';')[0];
    const size = Number(incoming.headers['content-length'] ?? 0);
    const isMultipart = type === 'multipart/form-data';
    const limit = path === fileImportPath ? 5_500_000 : path === `${api}/suggestions` ? 100_000 : 20_000;
    if (!(emptyPostAllowed && size === 0)) {
      if ((type !== 'application/json' && !(isMultipart && path === fileImportPath)) || !Number.isInteger(size) || size < 1 || size > limit) {
        outgoing.writeHead(400).end();
        return;
      }
    }
  }

  const headers = {};
  for (const name of ['accept', 'accept-language', 'authorization', 'content-type', 'content-length', 'cookie', 'rsc', 'next-router-state-tree', 'next-router-prefetch']) {
    if (incoming.headers[name]) headers[name] = incoming.headers[name];
  }
  const upstream = request({ host, port: upstreamPort, method: incoming.method, path: incoming.url, headers }, (response) => {
    const responseHeaders = { ...response.headers };
    delete responseHeaders.connection;
    delete responseHeaders['transfer-encoding'];
    outgoing.writeHead(response.statusCode ?? 502, responseHeaders);
    response.on('error', () => outgoing.destroy());
    response.pipe(outgoing);
  });
  upstream.setTimeout(125_000, () => upstream.destroy());
  upstream.on('error', () => {
    if (!outgoing.headersSent) outgoing.writeHead(502, { 'Cache-Control': 'no-store' });
    outgoing.end();
  });
  outgoing.on('close', () => upstream.destroy());
  incoming.pipe(upstream);
});
server.listen(port, host);
