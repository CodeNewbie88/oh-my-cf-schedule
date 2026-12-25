type AccessJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };

interface JwksResponse {
  keys?: AccessJwk[];
}

interface JwtHeader {
  alg?: string;
  kid?: string;
}

interface JwtPayload {
  aud?: string | string[];
  iss?: string;
  exp?: number;
  nbf?: number;
  email?: string;
  common_name?: string;
}

const JWKS_TTL_MS = 10 * 60 * 1000;
let cachedTeamDomain = "";
let cachedKeys: Map<string, CryptoKey> = new Map();
let cachedAt = 0;

function base64UrlToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + "=".repeat(padding));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    const json = new TextDecoder().decode(base64UrlToUint8Array(part));
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function loadJwks(teamDomain: string, forceRefresh = false): Promise<Map<string, CryptoKey>> {
  const now = Date.now();
  if (!forceRefresh && cachedTeamDomain === teamDomain && cachedKeys.size > 0 && now - cachedAt < JWKS_TTL_MS) {
    return cachedKeys;
  }
  const response = await fetch(`${teamDomain}/cdn-cgi/access/certs`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch Cloudflare Access certs (${response.status})`);
  }
  const data = (await response.json()) as JwksResponse;
  const keys = new Map<string, CryptoKey>();
  for (const jwk of data.keys ?? []) {
    if (!jwk.kid || jwk.kty !== "RSA") continue;
    try {
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
      keys.set(jwk.kid, cryptoKey);
    } catch {
      // Skip unsupported key types cleanly.
    }
  }
  cachedTeamDomain = teamDomain;
  cachedKeys = keys;
  cachedAt = now;
  return keys;
}

export async function verifyCloudflareAccessJwt(
  request: Request,
  teamDomain: string,
  policyAud: string,
): Promise<{ ok: true; payload: JwtPayload } | { ok: false; status: number; message: string }> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    return { ok: false, status: 403, message: "Missing Cloudflare Access authentication token" };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 403, message: "Malformed Cloudflare Access token" };
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJwtPart<JwtHeader>(headerPart);
  const payload = decodeJwtPart<JwtPayload>(payloadPart);
  if (!header || !payload || header.alg !== "RS256" || !header.kid) {
    return { ok: false, status: 403, message: "Invalid Cloudflare Access token header or payload" };
  }

  const normalizedDomain = teamDomain.replace(/\/+$/, "");
  if (payload.iss !== normalizedDomain) {
    return { ok: false, status: 403, message: "Invalid Cloudflare Access token issuer" };
  }

  const audiences = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audiences.includes(policyAud)) {
    return { ok: false, status: 403, message: "Invalid Cloudflare Access token audience" };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
    return { ok: false, status: 403, message: "Expired Cloudflare Access token" };
  }
  if (typeof payload.nbf === "number" && payload.nbf > nowSeconds + 60) {
    return { ok: false, status: 403, message: "Cloudflare Access token is not yet valid" };
  }

  let keys = await loadJwks(normalizedDomain, false);
  let key = keys.get(header.kid);
  if (!key) {
    keys = await loadJwks(normalizedDomain, true);
    key = keys.get(header.kid);
  }
  if (!key) {
    return { ok: false, status: 403, message: "Unknown Cloudflare Access signing key" };
  }

  const signedData = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = base64UrlToUint8Array(signaturePart);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signedData);
  if (!valid) {
    return { ok: false, status: 403, message: "Invalid Cloudflare Access token signature" };
  }

  return { ok: true, payload };
}
