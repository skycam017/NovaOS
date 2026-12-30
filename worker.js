const GOOGLE_CERTS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const encoder = new TextEncoder();
let cachedKeys;
let cachedKeysUntil = 0;

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Vary': 'Origin'
    }
  });
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

async function getGoogleKeys() {
  if (cachedKeys && cachedKeysUntil > Date.now()) return cachedKeys;
  const response = await fetch(GOOGLE_CERTS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!response.ok) throw new Error('Could not fetch Firebase token verification keys.');
  const jwks = await response.json();
  cachedKeys = jwks.keys;
  cachedKeysUntil = Date.now() + 60 * 60 * 1000;
  return cachedKeys;
}

async function verifyFirebaseToken(token, projectId) {
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  let header;
  let claims;
  try {
    header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
  } catch {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256'
    || !header.kid
    || claims.aud !== projectId
    || claims.iss !== `https://securetoken.google.com/${projectId}`
    || typeof claims.sub !== 'string'
    || claims.sub.length === 0
    || claims.sub.length > 128
    || typeof claims.exp !== 'number'
    || claims.exp <= now
    || typeof claims.iat !== 'number'
    || claims.iat > now + 60) {
    return false;
  }

  const jwk = (await getGoogleKeys()).find(key => key.kid === header.kid);
  if (!jwk) return false;
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    decodeBase64Url(parts[2]),
    encoder.encode(`${parts[0]}.${parts[1]}`)
  );
}

function extractHtml(text) {
  const fenced = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
  const html = (fenced ? fenced[1] : text).trim();
  return /<html[\s>]|<!doctype html/i.test(html) ? html : null;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowedOrigin = env.ALLOWED_ORIGIN;
    if (!origin || origin !== allowedOrigin) {
      return new Response('Forbidden origin', { status: 403 });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': allowedOrigin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
          'Vary': 'Origin'
        }
      });
    }

    if (request.method !== 'POST') return jsonResponse({ error: 'Use POST to generate an app.' }, 405, allowedOrigin);

    const authorization = request.headers.get('Authorization') || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) return jsonResponse({ error: 'Sign in with Google before generating an app.' }, 401, allowedOrigin);

    try {
      if (!await verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID)) {
        return jsonResponse({ error: 'Your sign-in expired. Sign in again and retry.' }, 401, allowedOrigin);
      }
    } catch (error) {
      console.error('Firebase token verification failed:', error);
      return jsonResponse({ error: 'Could not verify sign-in right now. Please retry.' }, 503, allowedOrigin);
    }

    if (!env.GEMINI_API_KEY) {
      return jsonResponse({ error: 'AI generation is not configured yet. Add the Gemini API key to the Worker secret GEMINI_API_KEY.' }, 503, allowedOrigin);
    }

    let payload;
    try {
      const body = await request.text();
      if (body.length > 200000) return jsonResponse({ error: 'The request is too large.' }, 413, allowedOrigin);
      payload = JSON.parse(body);
    } catch {
      return jsonResponse({ error: 'Send a valid JSON request.' }, 400, allowedOrigin);
    }

    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    const existingHtml = typeof payload.existingHtml === 'string' ? payload.existingHtml : '';
    if (!prompt || prompt.length > 4000 || existingHtml.length > 150000) {
      return jsonResponse({ error: 'Add an app idea under 4,000 characters and keep existing HTML under 150,000 characters.' }, 400, allowedOrigin);
    }

    const userPrompt = existingHtml
      ? `Update this existing single-file HTML mini-app. Return the complete updated HTML document.\n\nExisting HTML:\n${existingHtml}\n\nRequested changes:\n${prompt}`
      : `Create a polished, interactive, responsive single-file HTML mini-app for this idea:\n\n${prompt}`;

    let geminiResponse;
    try {
      geminiResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: 'You are NovaOS Studio, an AI mini-app creator. Return only a complete self-contained single-file HTML document with inline CSS and JavaScript. Do not return Markdown fences or explanations. Make the app accessible, responsive, polished, and functional in a sandboxed iframe. Never use alert(), confirm(), popups, or top-level navigation.'
              }]
            },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { maxOutputTokens: 8192, temperature: 0.7 }
          })
        }
      );
    } catch (error) {
      console.error('Gemini request failed:', error);
      return jsonResponse({ error: 'Could not reach Gemini. Please retry in a moment.' }, 502, allowedOrigin);
    }

    const result = await geminiResponse.json().catch(() => ({}));
    if (!geminiResponse.ok) {
      console.error('Gemini API returned an error:', geminiResponse.status, result?.error?.message);
      const status = geminiResponse.status === 429 ? 429 : 502;
      return jsonResponse({
        error: geminiResponse.status === 429
          ? 'The AI service is busy. Wait a moment and retry.'
          : 'Gemini could not generate the app. Check the Worker API key and try again.'
      }, status, allowedOrigin);
    }

    const text = result?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';
    const html = extractHtml(text);
    if (!html) return jsonResponse({ error: 'Gemini did not return a complete HTML app. Try a more specific idea.' }, 502, allowedOrigin);
    if (html.length > 150000) return jsonResponse({ error: 'The generated app is too large. Ask for a smaller app.' }, 502, allowedOrigin);
    return jsonResponse({ html }, 200, allowedOrigin);
  }
};
