// Uploads a built site to the My Job System site host, then points its branch at the upload.
// Run by the shared publish workflow; no dependencies beyond Node 22.
//   SITE, BRANCH, DEPLOY (commit sha), SITES_DEPLOY_URL (default https://deploy.myjobsystem.site).
// It signs in with the workflow's own GitHub token (OIDC, `id-token: write`): no secret is needed, and the
// host only lets a repository publish the site of its own name.
import { readdir, readFile, stat, appendFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const URL_ = (process.env.SITES_DEPLOY_URL || 'https://deploy.myjobsystem.site').replace(/\/$/, '');
const { SITE, BRANCH, DEPLOY, ACTIONS_ID_TOKEN_REQUEST_URL: OIDC_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN: OIDC_TOKEN } = process.env;
if (!SITE || !BRANCH || !DEPLOY) { console.error('SITE, BRANCH and DEPLOY are required.'); process.exit(1); }
if (!OIDC_URL || !OIDC_TOKEN) { console.error('The workflow needs `permissions: id-token: write` to sign in to the site host.'); process.exit(1); }
// A sign-in token from GitHub for the host, fetched again every few minutes (they're short-lived).
let signIn = { at: 0, value: '' };
const token = async () => {
  if (Date.now() - signIn.at < 4 * 60_000) return signIn.value;
  const r = await fetch(`${OIDC_URL}&audience=${encodeURIComponent(URL_)}`, { headers: { authorization: `Bearer ${OIDC_TOKEN}` } });
  if (!r.ok) throw new Error(`GitHub sign-in failed: ${r.status}`);
  signIn = { at: Date.now(), value: (await r.json()).value };
  return signIn.value;
};

// The built site: the first of these that has an index.html.
let root = null;
for (const d of ['dist', 'build', 'out', 'site', '.']) {
  if (await stat(join(d, 'index.html')).then(() => true, () => false)) { root = d; break; }
}
if (!root) { console.error('No index.html found in dist/, build/, out/, site/ or the repository root.'); process.exit(1); }

const skip = /(^|\/)(\.git|\.github|\.site-tools|node_modules|\.env[^/]*)(\/|$)/;
const files = [];
const walk = async (dir) => {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name), rel = relative(root, p).split(sep).join('/');
    if (skip.test(rel)) continue;
    if (e.isDirectory()) await walk(p); else if (e.isFile()) files.push(rel);
  }
};
await walk(root);
console.log(`Publishing ${files.length} files from ${root}/ for ${SITE} (${BRANCH}).`);

const put = async (rel, tries = 3) => {
  const body = await readFile(join(root, rel));
  const path = rel.split('/').map(encodeURIComponent).join('/');
  const r = await fetch(`${URL_}/files/${SITE}/${DEPLOY}/${path}`, { method: 'PUT', body, headers: { authorization: `Bearer ${await token()}` } });
  if (!r.ok) {
    if (tries > 1 && r.status >= 500) return put(rel, tries - 1);
    throw new Error(`${rel}: ${r.status} ${await r.text()}`);
  }
};
const queue = [...files];
await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await put(queue.shift()); }));

// Only the branch's latest commit goes live. Two quick pushes (a new site's first commit and its setup commit) can
// finish in either order; the older one stops here instead of putting stale pages back.
if (process.env.REPO && process.env.GH_TOKEN) {
  const h = await fetch(`https://api.github.com/repos/${process.env.REPO}/commits/${encodeURIComponent(BRANCH)}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' } });
  const head = h.ok ? (await h.json()).sha : null;
  if (head && head !== DEPLOY) {
    console.log(`A newer push (${head.slice(0, 7)}) is on ${BRANCH}; not switching the site to this one.`);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `superseded=1\n`);
    process.exit(0);
  }
}

const r = await fetch(`${URL_}/activate`, { method: 'POST', headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' }, body: JSON.stringify({ site: SITE, branch: BRANCH, deploy: DEPLOY }) });
const out = await r.json().catch(() => ({}));
if (!r.ok) { console.error(`Activating failed: ${r.status} ${out.error ?? ''}`); process.exit(1); }
console.log(`Live at ${out.url}`);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `url=${out.url}\n`);
