// A small S3 lookalike for tests and local trials: path-style PUT (with If-None-Match), GET (with Range), HEAD,
// DELETE and ListObjectsV2. It does not check signatures.
const { createServer } = require('node:http');

function startFakeS3(port = 0) {
  const objects = new Map();
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://fake');
    const [bucket, ...rest] = url.pathname.slice(1).split('/');
    const key = `${bucket}/${decodeURIComponent(rest.join('/'))}`;
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const fail = (status, code) => {
        response.writeHead(status, { 'content-type': 'application/xml' });
        response.end(request.method === 'HEAD' ? undefined : `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
      };
      if (request.method === 'GET' && url.searchParams.get('list-type') === '2') {
        const prefix = `${bucket}/${url.searchParams.get('prefix') ?? ''}`;
        const names = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort();
        response.writeHead(200, { 'content-type': 'application/xml' });
        response.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${names.map((name) => `<Contents><Key>${name.slice(bucket.length + 1)}</Key></Contents>`).join('')}</ListBucketResult>`);
      } else if (request.method === 'PUT') {
        if (request.headers['if-none-match'] === '*' && objects.has(key)) return fail(412, 'PreconditionFailed');
        const body = Buffer.concat(chunks);
        if (body.length !== Number(request.headers['content-length'])) return fail(400, 'IncompleteBody');
        objects.set(key, body);
        response.writeHead(200, { etag: '"fake"' });
        response.end();
      } else if (request.method === 'DELETE') {
        objects.delete(key);
        response.writeHead(204);
        response.end();
      } else {
        const body = objects.get(key);
        if (!body) return fail(404, 'NoSuchKey');
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
        const part = range ? body.subarray(Number(range[1]), Number(range[2]) + 1) : body;
        response.writeHead(range ? 206 : 200, {
          'content-length': part.length,
          ...(range ? { 'content-range': `bytes ${range[1]}-${Number(range[1]) + part.length - 1}/${body.length}` } : {}),
        });
        response.end(request.method === 'HEAD' ? undefined : part);
      }
    });
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({
    endpoint: `http://127.0.0.1:${server.address().port}`,
    objects,
    close: () => new Promise((closed) => { server.closeAllConnections(); server.close(closed); }),
  })));
}

module.exports = { startFakeS3 };
