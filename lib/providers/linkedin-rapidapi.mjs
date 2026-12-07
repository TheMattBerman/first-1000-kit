// LinkedIn data provider adapter (RapidAPI "Fresh LinkedIn Profile Data").
// Every LinkedIn call in the kit goes through here so the provider can be swapped in one place.
// Host: F1K_RAPIDAPI_HOST (default below). Base URL: F1K_RAPIDAPI_BASE (tests point it at the mock).
// Provider status was not verified for this release — run the live smoke test in docs/live-smoke.md first.
import { request } from '../http.mjs';
import { baseUrl, die, splitName, normalizeDomain, truncate } from '../core.mjs';

export const DEFAULT_HOST = 'fresh-linkedin-profile-data.p.rapidapi.com';

export function config() {
  const host = process.env.F1K_RAPIDAPI_HOST || DEFAULT_HOST;
  return { host, base: baseUrl('F1K_RAPIDAPI_BASE', `https://${host}`) };
}

function headers(key) {
  return { 'x-rapidapi-key': key, 'x-rapidapi-host': config().host };
}

function check(res, what) {
  if (res.ok) return res.json || {};
  if (res.status === 401 || res.status === 403) die(`RapidAPI ${what}: HTTP ${res.status}. Check RAPIDAPI_KEY and that the subscription is active.`, 3);
  if (res.status === 429) die(`RapidAPI ${what}: still rate-limited (429) after retries. Stop and try later.`, 4);
  if (res.status === 0) die(`RapidAPI ${what}: network error (${res.error}).`, 1);
  return null; // caller decides (e.g. 404 on one profile)
}

export const DATE_POSTED = { 'past-24h': 'Past 24 hours', 'past-week': 'Past week', 'past-month': 'Past month' };

export async function searchPosts(key, query, datePosted = 'past-week') {
  const res = await request(`${config().base}/search-posts`, {
    method: 'POST',
    headers: headers(key),
    body: { search_keywords: query, sort_by: 'Top match', date_posted: DATE_POSTED[datePosted] || 'Past week', page: 1 },
    label: 'rapidapi search-posts',
  });
  const j = check(res, 'search-posts');
  if (!j) die(`RapidAPI search-posts: HTTP ${res.status}`, 1);
  return Array.isArray(j.data) ? j.data : [];
}

export function influencerUrl(v) {
  const s = String(v || '').trim();
  if (/^urn:/i.test(s)) die('--influencer takes a profile URL or public id (e.g. "jane-doe"), not a URN.', 2);
  const m = s.match(/linkedin\.com\/in\/([^/?#]+)/i);
  const id = m ? m[1] : s.replace(/^@/, '');
  if (!/^[A-Za-z0-9\-_%]+$/.test(id)) die(`--influencer: cannot parse "${v}"`, 2);
  return `https://www.linkedin.com/in/${id}/`;
}

export async function profilePosts(key, profileUrl) {
  const u = `${config().base}/get-profile-posts?linkedin_url=${encodeURIComponent(profileUrl)}&type=posts`;
  const res = await request(u, { headers: headers(key), label: 'rapidapi get-profile-posts' });
  const j = check(res, 'get-profile-posts');
  if (!j) die(`RapidAPI get-profile-posts: HTTP ${res.status}`, 1);
  return Array.isArray(j.data) ? j.data : [];
}

export async function postComments(key, urn) {
  const u = `${config().base}/get-post-comments?urn=${encodeURIComponent(urn)}`;
  const res = await request(u, { headers: headers(key), label: 'rapidapi get-post-comments' });
  const j = check(res, 'get-post-comments');
  if (!j) return [];
  return Array.isArray(j.data) ? j.data : [];
}

export async function profile(key, linkedinUrl) {
  const u = `${config().base}/get-linkedin-profile?linkedin_url=${encodeURIComponent(linkedinUrl)}&include_skills=false`;
  const res = await request(u, { headers: headers(key), label: 'rapidapi get-linkedin-profile' });
  const j = check(res, 'get-linkedin-profile');
  return j && j.data ? j.data : null;
}

export function commentToLead(c, postUrl) {
  const who = c.commenter || c.author || {};
  const text = String(c.text || '');
  const name = who.name || '';
  return {
    name,
    ...splitName(name),
    headline: who.headline || null,
    linkedin_url: who.linkedin_url || null,
    company: null,
    source: 'linkedin',
    engagement_type: 'comment',
    engagement_text: truncate(text, 280),
    post_url: postUrl,
    intent_score: text.length > 100 ? 10 : text.length > 30 ? 8 : 6,
  };
}

// Normalized profile fields. Experiences/skills only with fullProfile (data minimization).
export function normalizeProfile(p, fullProfile = false) {
  const out = {
    first_name: p.first_name || null,
    last_name: p.last_name || null,
    full_name: p.full_name || null,
    title: p.job_title || null,
    headline: p.headline || null,
    company: p.company || null,
    company_domain: normalizeDomain(p.company_domain || p.company_website) || null,
    company_size: p.company_employee_range || p.company_employee_count || null,
    company_industry: p.company_industry || null,
    location: p.location || null,
  };
  if (fullProfile) {
    out.experiences = p.experiences || null;
    out.skills = p.skills || null;
  }
  return out;
}

// Opt-in gate. LinkedIn data is not the kit's default lead source (CSV import / ICP search is).
export const NOTICE = `LinkedIn source is opt-in. It uses an unofficial third-party LinkedIn data API. Automated
collection of LinkedIn data conflicts with LinkedIn's User Agreement, LinkedIn takes legal action
against scrapers, and providers can disappear. Never use tools that need your LinkedIn session
cookies. Using this source is your decision (not legal advice). To proceed after the user agrees,
add --linkedin-opt-in (or set F1K_LINKEDIN_OPT_IN=1).`;

export function optedIn(args) {
  return Boolean(args.linkedin_opt_in) || process.env.F1K_LINKEDIN_OPT_IN === '1';
}

/** Dry runs print the notice; live runs without the opt-in stop with exit 3. */
export function requireOptIn(args, live) {
  if (optedIn(args)) return;
  process.stderr.write(`\n${NOTICE}\n\n`);
  if (live) die('refusing to call the LinkedIn provider without --linkedin-opt-in.', 3);
}
