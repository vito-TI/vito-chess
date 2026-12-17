import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bin as rawCloudflaredBin } from 'cloudflared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SETUP_PATH = path.join(__dirname, 'dist', 'Vito Chess Setup.exe');
const PORTABLE_PATH = path.join(__dirname, 'dist', 'Vito Chess.exe');
const BG_PATH = path.join(__dirname, 'public', 'assets', 'ulquiorra-1.png');

function formatMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function copyToClipboardWin(text) {
  if (process.platform !== 'win32') return;
  try {
    const child = spawn('clip', [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.stdin.write(text);
    child.stdin.end();
  } catch {
    // ignore clipboard errors
  }
}

function buildDownloadHtml({ setupSize, portableSize }) {
  const portableBlock = portableSize
    ? `<a class="btn btn-secondary" href="/baixar/portatil">Baixar Versão Portátil (Vito Chess.exe — ${portableSize})</a>`
    : '';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Vito Chess — Download</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #050505;
      color: #fafafa;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
      position: relative;
    }
    .bg {
      position: fixed;
      inset: 0;
      background: url("/bg.png") center/cover no-repeat;
      filter: grayscale(100%) contrast(1.08) brightness(0.38);
      z-index: -1;
    }
    .bg::after {
      content: "";
      position: absolute;
      inset: 0;
      background: radial-gradient(circle, rgba(0,0,0,0.25) 0%, rgba(0,0,0,0.88) 100%);
    }
    .card {
      width: 100%;
      max-width: 480px;
      background: rgba(14, 14, 14, 0.88);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 18px;
      padding: 32px 26px;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.7);
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .badge {
      width: 60px;
      height: 60px;
      margin: 0 auto;
      border-radius: 16px;
      background: #ffffff;
      color: #09090b;
      display: grid;
      place-items: center;
      font-size: 2.1rem;
      box-shadow: 0 8px 24px rgba(255, 255, 255, 0.2);
    }
    h1 {
      font-size: 2rem;
      letter-spacing: -0.02em;
    }
    p {
      color: #a1a1aa;
      font-size: 0.95rem;
      line-height: 1.5;
    }
    .actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 6px;
    }
    .btn {
      display: block;
      width: 100%;
      padding: 13px 18px;
      border-radius: 11px;
      font-size: 0.96rem;
      font-weight: 700;
      text-decoration: none;
      transition: background-color 0.15s ease, transform 0.08s ease;
    }
    .btn:active { transform: translateY(1px); }
    .btn-primary {
      background: #ffffff;
      color: #09090b;
    }
    .btn-primary:hover { background: #e4e4e7; }
    .btn-secondary {
      background: #18181b;
      color: #fafafa;
      border: 1px solid rgba(255, 255, 255, 0.18);
      font-size: 0.88rem;
      font-weight: 600;
    }
    .btn-secondary:hover { background: #27272a; }
    .hint {
      font-size: 0.8rem;
      color: #71717a;
      margin-top: 4px;
    }
  </style>
</head>
<body>
  <div class="bg" aria-hidden="true"></div>
  <main class="card">
    <div class="badge">♔</div>
    <h1>Vito Chess</h1>
    <p>Baixe o instalador oficial para Windows para jogar xadrez online com amigos e espectadores.</p>
    <div class="actions">
      <a class="btn btn-primary" href="/baixar/setup">Baixar Vito Chess Setup.exe (${setupSize})</a>
      ${portableBlock}
    </div>
    <p class="hint">Após baixar, abra o arquivo para instalar no Windows (com atalho na Área de Trabalho).</p>
  </main>
</body>
</html>`;
}

function streamFile(req, res, filePath, downloadFilename) {
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(stat.size),
    'Content-Disposition': `attachment; filename="${downloadFilename}"`,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

export async function startShareServer({ withTunnel = true } = {}) {
  if (!fs.existsSync(SETUP_PATH)) {
    throw new Error(
      `Instalador não encontrado em "${SETUP_PATH}". Rode "npm.cmd run build:setup" primeiro.`
    );
  }

  const setupSize = formatMb(fs.statSync(SETUP_PATH).size);
  const hasPortable = fs.existsSync(PORTABLE_PATH);
  const portableSize = hasPortable ? formatMb(fs.statSync(PORTABLE_PATH).size) : null;
  const htmlPage = buildDownloadHtml({ setupSize, portableSize });

  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const reqPath = (req.url || '/').split('?')[0];

    if ((req.method === 'GET' || req.method === 'HEAD') && reqPath === '/') {
      const buf = Buffer.from(htmlPage, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(buf.length),
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
      return;
    }

    if (req.method === 'GET' && reqPath === '/bg.png' && fs.existsSync(BG_PATH)) {
      const stat = fs.statSync(BG_PATH);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(stat.size),
      });
      fs.createReadStream(BG_PATH).pipe(res);
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && reqPath === '/baixar/setup') {
      streamFile(req, res, SETUP_PATH, 'Vito Chess Setup.exe');
      return;
    }

    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      reqPath === '/baixar/portatil' &&
      hasPortable
    ) {
      streamFile(req, res, PORTABLE_PATH, 'Vito Chess.exe');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Não encontrado.');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const port = server.address().port;
  let tunnelProcess = null;
  let tunnelUrl = null;

  if (withTunnel) {
    tunnelUrl = await new Promise((resolve, reject) => {
      const child = spawn(
        rawCloudflaredBin,
        ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      tunnelProcess = child;

      let settled = false;
      let outputBuffer = '';

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill();
          } catch {
            // ignore
          }
          reject(new Error('Tempo esgotado ao gerar link de download.'));
        }
      }, 25000);

      const onChunk = (chunk) => {
        if (settled) return;
        outputBuffer += chunk.toString();
        const match = outputBuffer.match(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/i);
        if (match) {
          settled = true;
          clearTimeout(timeout);
          resolve(`https://${match[1]}.trycloudflare.com`);
        }
      };

      child.stdout.on('data', onChunk);
      child.stderr.on('data', onChunk);

      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });

      child.on('exit', (code) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`cloudflared encerrou inesperadamente (código ${code ?? 'desconhecido'}).`));
        }
      });
    });
  }

  async function close() {
    if (tunnelProcess) {
      try {
        tunnelProcess.kill();
      } catch {
        // ignore
      }
      tunnelProcess = null;
    }
    server.closeAllConnections?.();
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  return { port, tunnelUrl, close };
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  console.log('Gerando link de download para o Vito Chess Setup...');
  startShareServer({ withTunnel: true })
    .then((srv) => {
      const directUrl = `${srv.tunnelUrl}/baixar/setup`;
      copyToClipboardWin(directUrl);

      console.log('');
      console.log('====================================================');
      console.log('         VITO CHESS - LINK DE DOWNLOAD              ');
      console.log('====================================================');
      console.log(`  Página de download: ${srv.tunnelUrl}`);
      console.log(`  Link direto (baixa o Setup): ${directUrl}`);
      console.log('');
      console.log('  (O link direto já foi copiado para a área de transferência!)');
      console.log('  Mantenha esta janela aberta enquanto seu amigo baixa o Setup.');
      console.log('  Pressione Ctrl+C ou feche esta janela quando ele terminar.');
      console.log('====================================================');

      const shutdown = async () => {
        await srv.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Erro ao gerar link de download:', err.message);
      process.exit(1);
    });
}
