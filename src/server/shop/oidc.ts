/**
 * GitHub Actions OIDC raktas: įrodo, kad užklausą siunčia būtent šios saugyklos (main šakos) GitHub Actions darbas.
 * Taip /api/aliexpress/kainos apsaugotas be jokių papildomų slaptažodžių.
 * https://docs.github.com/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect
 */
const ISSUER = 'https://token.actions.githubusercontent.com';
const JWKS_URL = `${ISSUER}/.well-known/jwks`;
export const REPO = 'stiklutamsinimas/stiklutamsinimas';

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
const b64urlJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlBytes(s))) as Record<string, unknown>;

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

async function jwks(fetchImpl: typeof fetch): Promise<Jwk[]> {
  const r = await fetchImpl(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } } as RequestInit);
  if (!r.ok) throw new Error(`GitHub raktai nepasiekiami (${r.status})`);
  return ((await r.json()) as { keys: Jwk[] }).keys;
}

/**
 * Patikrina GitHub OIDC raktą. workflow – leidžiamo darbo failas (pvz. „aliexpress-kainos.yml“).
 * Grąžina null, jei raktas tinkamas, kitaip – priežastį.
 */
export async function verifyGithubOidc(
  token: string | null,
  opts: { audience: string; workflow: string; now?: number; fetchImpl?: typeof fetch },
): Promise<string | null> {
  if (!token) return 'Trūksta rakto';
  const parts = token.split('.');
  if (parts.length !== 3) return 'Netinkamas raktas';
  const [h, p, s] = parts as [string, string, string];
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = b64urlJson(h);
    claims = b64urlJson(p);
  } catch {
    return 'Netinkamas raktas';
  }
  if (header.alg !== 'RS256') return 'Netinkamas algoritmas';
  const keys = await jwks(opts.fetchImpl ?? fetch);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return 'Nežinomas raktas';
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return 'Netinkamas parašas';

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== ISSUER) return 'Netinkamas išdavėjas';
  if (!aud.includes(opts.audience)) return 'Netinkama paskirtis';
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) return 'Raktas nebegalioja';
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return 'Raktas dar negalioja';
  if (claims.repository !== REPO) return 'Ne ta saugykla';
  if (claims.ref !== 'refs/heads/main') return 'Ne main šaka';
  if (typeof claims.workflow_ref !== 'string' || !claims.workflow_ref.startsWith(`${REPO}/.github/workflows/${opts.workflow}@`)) return 'Ne tas darbas';
  return null;
}
