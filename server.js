const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DOCS_DIR = path.join(__dirname, 'docs');

app.disable('x-powered-by');
app.use(express.static(DOCS_DIR, { index: 'index.html' }));

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', version: '2.0.0-minimal' });
});

app.use((_req, res) => {
  res.sendFile(path.join(DOCS_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`robot-infra handbook listening on http://${HOST}:${PORT}`);
});
