// Serves src/ on 127.0.0.1 so the renderer can be previewed in a browser (uses the built-in stub API).
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, 'src');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
http.createServer((req, res) => {
  const file = path.join(root, path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([\\/])+/, '') || 'index.html');
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file.endsWith(path.sep) || file === root ? path.join(root, 'index.html') : file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/html', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(5178, '127.0.0.1');
