/**
 * TradeStation OAuth — captura refresh_token y lo guarda en Supabase
 *
 * USO:
 *   1. npm install (solo la primera vez)
 *   2. node ts-auth.js
 *   3. Se abre el browser → haz login en TradeStation → aprueba
 *   4. El script captura el token y lo guarda en Supabase automáticamente
 *
 * REQUIERE Node.js 18+
 */

const http = require('http');
const { exec } = require('child_process');
const https = require('https');
const readline = require('readline');

// ── Configuración ────────────────────────────────────────────────────────────
const TS_CLIENT_ID     = 'r2lw07xM3bZ9XniMGNUMJXM7jjBOyeVW';
const TS_CLIENT_SECRET = 'tkHnXBn9HJRbCkZaOSlJeuEsBCAzu50OE75cYI2XRJxYQ1ToLDIOjkrIE7ZigF61';
const REDIRECT_URI     = 'http://localhost:3000/callback';
const SCOPE            = 'openid profile email MarketData ReadAccount Trade Matrix OptionSpreads offline_access';

// Supabase
const SUPA_URL    = 'https://xcmzxafoogqapakejgwf.supabase.co';
const SUPA_KEY    = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhjbXp4YWZvb2dxYXBha2VqZ3dmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MjI1Mjk2OTgsImV4cCI6MjAzODEwNTY5OH0.o5oXMPJMNmM8GD7OLsrS-OgJh8a0hKZPinezLTFe9vg';

// ────────────────────────────────────────────────────────────────────────────

const authUrl = `https://signin.tradestation.com/authorize?`
  + `response_type=code`
  + `&client_id=${TS_CLIENT_ID}`
  + `&audience=https://api.tradestation.com`
  + `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`
  + `&scope=${encodeURIComponent(SCOPE)}`
  + `&state=sapema_ts_auth`;

function openBrowser(url) {
  const platform = process.platform;
  const cmd = platform === 'win32' ? `start "" "${url}"`
            : platform === 'darwin' ? `open "${url}"`
            : `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) {
      console.log('\n⚠️  No se pudo abrir el browser automáticamente.');
      console.log('Abre esta URL manualmente:\n');
      console.log(url + '\n');
    }
  });
}

function exchangeCode(code) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams({
      grant_type:    'authorization_code',
      client_id:     TS_CLIENT_ID,
      client_secret: TS_CLIENT_SECRET,
      code:          code,
      redirect_uri:  REDIRECT_URI,
    }).toString();

    const options = {
      hostname: 'signin.tradestation.com',
      path:     '/oauth/token',
      method:   'POST',
      headers: {
        'Content-Type':   'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.error) reject(new Error(json.error_description || json.error));
          else resolve(json);
        } catch (e) {
          reject(new Error('Respuesta inválida de TS: ' + data));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function saveToSupabase(tokens) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      id:            'tradestation',
      access_token:  tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at:    new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      updated_at:    new Date().toISOString(),
    });

    const options = {
      hostname: 'xcmzxafoogqapakejgwf.supabase.co',
      path:     '/rest/v1/ts_tokens',
      method:   'POST',
      headers: {
        'Content-Type':  'application/json',
        'apikey':        SUPA_KEY,
        'Authorization': 'Bearer ' + SUPA_KEY,
        'Prefer':        'resolution=merge-duplicates',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve();
        else reject(new Error(`Supabase ${res.statusCode}: ${data}`));
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('\n🔐 TradeStation Auth — Sapema\n');
  console.log('Abriendo browser para login en TradeStation...\n');

  // Servidor local que captura el callback
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost:3000');
    if (url.pathname !== '/callback') {
      res.end('Not found'); return;
    }

    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');

    if (error) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h2>❌ Error: ${error}</h2><p>${url.searchParams.get('error_description') || ''}</p>`);
      console.error('\n❌ Error en autorización:', error);
      server.close();
      return;
    }

    if (!code) {
      res.end('Sin código'); return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`
      <html><body style="font-family:sans-serif;padding:40px;text-align:center;">
        <h2>✅ Autorización recibida</h2>
        <p>Intercambiando código por tokens...</p>
        <p style="color:#666;font-size:14px;">Puedes cerrar esta ventana en un momento.</p>
      </body></html>
    `);

    server.close();

    try {
      console.log('✅ Código recibido — intercambiando por tokens...');
      const tokens = await exchangeCode(code);
      console.log('✅ Tokens obtenidos');
      console.log('   Access token expira en:', tokens.expires_in, 'segundos');
      console.log('   Refresh token:', tokens.refresh_token ? '✓ presente' : '✗ ausente');

      console.log('\n💾 Guardando en Supabase...');
      await saveToSupabase(tokens);
      console.log('✅ Tokens guardados en Supabase');
      console.log('\n🎉 Listo! Ya puedes usar el módulo de Inversiones en Sapema.\n');
    } catch (err) {
      console.error('\n❌ Error:', err.message);
    }
  });

  server.listen(3000, () => {
    openBrowser(authUrl);
  });

  // Timeout de seguridad: 5 minutos
  setTimeout(() => {
    console.log('\n⏱️  Timeout — no se recibió respuesta en 5 minutos.');
    server.close();
    process.exit(1);
  }, 5 * 60 * 1000);
}

main().catch(console.error);
