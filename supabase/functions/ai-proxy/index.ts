import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// WerkHub AI-proxy.
// De Anthropic-key staat als secret op de server (ANTHROPIC_API_KEY) en gaat
// nooit mee naar de browser. De app stuurt hier een gewone messages-body heen.
//
// 22 dec 2026: alleen nog met Remy's eigen login. verify_jwt is niet genoeg: die laat ook
// de publieke sleutel door, en die staat in de publieke WerkHub-code. Zo kon iedereen op
// zijn kosten AI-vragen stellen. Secrets: ANTHROPIC_API_KEY, ALLOWED_USER_IDS (gedeeld).

const TOEGESTANE_ORIGINS = ["https://remyster.github.io"];

const TOEGESTANE_MODELLEN = new Set([
  "claude-sonnet-5",
  "claude-haiku-5-5",
  "claude-haiku-4-5-20251001",
]);

const MAX_TOKENS = 2000;

function corsHeaders(origin: string | null) {
  const toegestaan = origin && TOEGESTANE_ORIGINS.includes(origin) ? origin : TOEGESTANE_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": toegestaan,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

// Geeft null als dit Remy is, anders de foutmelding met status.
async function weigering(req: Request): Promise<{ fout: string; status: number } | null> {
  const toegestaan = (Deno.env.get("ALLOWED_USER_IDS") || "").split(",").map((id) => id.trim()).filter(Boolean);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!toegestaan.length || !url || !anon) return { fout: "proxy niet goed ingesteld", status: 500 };
  const token = (req.headers.get("authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return { fout: "log eerst in", status: 401 };
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: anon, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { fout: "log eerst in", status: 401 };
    const user = await res.json();
    return toegestaan.includes(user?.id) ? null : { fout: "geen toegang met dit account", status: 403 };
  } catch {
    return { fout: "login controleren lukte niet", status: 503 };
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") {
    return json({ error: "alleen POST" }, 405, origin);
  }
  if (origin && !TOEGESTANE_ORIGINS.includes(origin)) {
    return json({ error: "origin niet toegestaan" }, 403, origin);
  }

  const nee = await weigering(req);
  if (nee) return json({ error: nee.fout }, nee.status, origin);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "ongeldige JSON" }, 400, origin);
  }

  if (typeof body.model !== "string" || !TOEGESTANE_MODELLEN.has(body.model)) {
    return json({ error: `model niet toegestaan: ${body.model}` }, 400, origin);
  }
  const gevraagd = Number(body.max_tokens) || 1000;
  body.max_tokens = Math.min(gevraagd, MAX_TOKENS);

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) {
    return json({ error: "ANTHROPIC_API_KEY staat niet ingesteld als secret" }, 500, origin);
  }

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    });
    const tekst = await res.text();
    return new Response(tekst, {
      status: res.status,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
    });
  } catch (e) {
    return json({ error: "anthropic onbereikbaar: " + String(e) }, 502, origin);
  }
});
