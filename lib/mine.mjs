// linkedin-miner (opt-in source): find people who COMMENTED on recent LinkedIn posts about a topic.
// Commenters only (no reactor harvesting). Needs --linkedin-opt-in, and --live to spend.
import {
  parseArgs, usage, loadDotenv, requireKey, spendGate, writeJson, log, die, sleep, rateDelay, isMain, isLive,
} from './core.mjs';
import { assertAllowedUrl } from './http.mjs';
import * as li from './providers/linkedin-rapidapi.mjs';

const HELP = `
Usage: mine.sh "<topic>" [max_posts] [--out FILE] [--live --linkedin-opt-in]
       mine.sh --influencer <profile-url|public-id> [max_posts] [--out FILE] [--live --linkedin-opt-in]

Opt-in lead source: read the LinkedIn terms note (README, "Data Sources, Terms and Compliance").

Finds recent LinkedIn posts (keyword search, or one person's posts) and collects the people who
commented on them. Reactions are never collected.

Options:
  --date-posted past-24h|past-week|past-month   search window (default past-week)
  --out FILE    write JSON here (default stdout)
  --live        actually call RapidAPI (spends credits). Without it: estimate only.
  --linkedin-opt-in   required for --live: the user accepted the LinkedIn terms risk
`;

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['live', 'linkedin-opt-in'], options: ['out', 'influencer', 'date-posted'] });
  usage(HELP, args);
  loadDotenv();
  const datePosted = args.date_posted || 'past-week';
  if (!li.DATE_POSTED[datePosted]) die(`--date-posted must be one of ${Object.keys(li.DATE_POSTED).join(', ')}`, 2);
  const influencer = args.influencer;
  const query = influencer ? null : args._[0];
  const maxPosts = Math.max(1, Math.min(100, parseInt(influencer ? args._[0] : args._[1], 10) || 10));
  if (!influencer && !query) die('give a topic, or --influencer <profile>. See --help.', 2);
  const profileUrl = influencer ? li.influencerUrl(influencer) : null;

  const meta = {
    source: 'linkedin',
    query: query || `influencer:${profileUrl}`,
    date_posted: datePosted,
    max_posts: maxPosts,
    mined_at: new Date().toISOString(),
  };

  li.requireOptIn(args, isLive(args));
  if (!spendGate(args, { calls: 1 + maxPosts, provider: 'RapidAPI', what: `1 post lookup + up to ${maxPosts} comment pulls` })) {
    writeJson({ meta: { ...meta, dry_run: true, estimated_calls: 1 + maxPosts }, leads: [] }, args.out);
    return;
  }
  const key = requireKey('RAPIDAPI_KEY', 'LinkedIn provider');
  assertAllowedUrl(li.config().base);

  const posts = influencer ? await li.profilePosts(key, profileUrl) : await li.searchPosts(key, query, datePosted);
  const urns = posts.slice(0, maxPosts).map((p) => p && p.urn).filter(Boolean);
  log(`found ${urns.length} post(s)`);

  const byUrl = new Map();
  let comments = 0;
  for (let i = 0; i < urns.length; i++) {
    const urn = String(urns[i]);
    const postUrl = `https://www.linkedin.com/feed/update/urn:li:activity:${urn}/`;
    log(`post ${i + 1}/${urns.length}: ${urn}`);
    const rows = await li.postComments(key, urn);
    comments += rows.length;
    for (const c of rows) {
      const lead = li.commentToLead(c, postUrl);
      if (!lead.linkedin_url) continue;
      const k = lead.linkedin_url.toLowerCase().replace(/\/+$/, '');
      const prev = byUrl.get(k);
      if (!prev || lead.intent_score > prev.intent_score) byUrl.set(k, lead);
    }
    if (i < urns.length - 1) await sleep(rateDelay());
  }
  const leads = [...byUrl.values()].sort((a, b) => b.intent_score - a.intent_score);
  log(`commenters: ${comments}, unique leads: ${leads.length}`);
  writeJson({ meta: { ...meta, posts_processed: urns.length, commenters: comments, unique_leads: leads.length }, leads }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
