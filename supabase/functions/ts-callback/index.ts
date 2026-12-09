/**
 * TradeStation OAuth Callback — Supabase Edge Function
 *
 * Flujo:
 * 1. Sapema redirige al usuario a signin.tradestation.com/authorize
 * 2. TS redirige aquí con ?code=...
 * 3. Esta función intercambia el code por tokens
 * 4. Guarda access_token + refresh_token en tabla ts_tokens
 * 5. Redirige al usuario de vuelta a Sapema con ?ts=ok
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TS_CLIENT_ID     = 'r2lw07xM3bZ9XniMGNUMJXM7jjBOyeVW';
const TS_CLIENT_SECRET = 'tkHnXBn9HJRbCkZaOSlJeuEsBCAzu50OE75cYI2XRJxYQ1ToLDIOjkrIE7ZigF61';
const REDIRECT_URI     = 'https://xcmzxafoogqapakejgwf.supabase.co/functions/v1/ts-callback';
const DEFAULT_URL      = 'https://sapema-lac.vercel.app';

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const code  = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const state = url.searchParams.get('state') || '';
  let SAPEMA_URL = DEFAULT_URL;
  try {
    const u = new URL(state);
    if (u.protocol === 'https:' && u.hostname.endsWith('.vercel.app')) SAPEMA_URL = u.origin + u.pathname;
  } catch (_) {}

  // Error de autorización
  if (error) {
    return Response.redirect(
      `${SAPEMA_URL}?ts=error&msg=${encodeURIComponent(error)}`,
      302
    );
  }

  // Sin código
  if (!code) {
    return new Response('Bad request: missing code', { status: 400 });
  }

  // Intercambiar code por tokens
  let tokens: any;
  try {
    const body = new URLSearchParams({
      grant_type:    'authorization_code',
      client_id:     TS_CLIENT_ID,
      client_secret: TS_CLIENT_SECRET,
      code:          code,
      redirect_uri:  REDIRECT_URI,
    });

    const r = await fetch('https://signin.tradestation.com/oauth/token', {
      method:  'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body:    body.toString(),
    });

    tokens = await r.json();

    if (tokens.error) {
      throw new Error(tokens.error_description || tokens.error);
    }
  } catch (e: any) {
    return Response.redirect(
      `${SAPEMA_URL}?ts=error&msg=${encodeURIComponent(e.message)}`,
      302
    );
  }

  // Guardar en Supabase usando service role key (desde secrets)
  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    const { error: dbErr } = await supabase
      .from('ts_tokens')
      .upsert({
        id:            'tradestation',
        access_token:  tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at:    expiresAt,
        updated_at:    new Date().toISOString(),
      }, { onConflict: 'id' });

    if (dbErr) throw new Error(dbErr.message);
  } catch (e: any) {
    return Response.redirect(
      `${SAPEMA_URL}?ts=error&msg=${encodeURIComponent('DB: ' + e.message)}`,
      302
    );
  }

  // Redirigir de vuelta a Sapema con éxito
  return Response.redirect(`${SAPEMA_URL}?ts=ok`, 302);
});
