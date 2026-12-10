#!/usr/bin/env node
'use strict';

/**
 * Create the GitHub release (and its tag) for the version in package.json,
 * if it doesn't exist yet. Run by the `create-release` job in
 * .github/workflows/publish-dev.yml on every push to `main`, so a release
 * commit ("vX.Y.Z") gets its tag + release without anyone clicking through
 * the GitHub UI. If the release already exists it does nothing, which also
 * lets a missed release be filled in by the next push to `main`.
 *
 * Release notes roll up GitHub's generated notes for this release plus whole
 * earlier releases until there are at least MIN_ENTRIES entries, since
 * releases are frequent and often carry a single change.
 *
 * Needs GITHUB_TOKEN (contents: write) and GITHUB_REPOSITORY ("owner/repo").
 * Optional: TARGET_SHA (defaults to GITHUB_SHA), DRY_RUN=1 to print only.
 */

const MIN_ENTRIES = 20;

function parseSections(body) {
  const entries = [];
  const newContributors = [];
  let section = null;
  for (const line of String(body || '').split(/\r?\n/)) {
    if (/^#{2,4} What's Changed/.test(line)) {
      section = entries;
      continue;
    }
    if (/^#{2,4} New Contributors/.test(line)) {
      section = newContributors;
      continue;
    }
    // Rolled-up notes: only a release's own section counts, never the
    // earlier releases it repeats.
    if (/^## Recent releases/.test(line)) {
      break;
    }
    if (line.startsWith('#')) {
      section = null;
      continue;
    }
    if (section && line.startsWith('* ')) {
      section.push(line);
    }
  }
  return { entries, newContributors };
}

function contributorsBlock(lines) {
  return lines.length ? ['', '#### New Contributors', ...lines] : [];
}

/**
 * @param {object} opts
 * @param {string} opts.repoUrl       e.g. https://github.com/owner/repo
 * @param {string} opts.tag           the new release's tag, e.g. v4.9.0
 * @param {string} opts.previousTag   the latest existing release's tag
 * @param {string} opts.generated     GitHub's generated notes for this release
 * @param {Array<{tag_name: string, body: string}>} opts.earlier
 *   earlier releases, newest first
 * @param {number} [opts.minEntries]
 */
function buildReleaseNotes({ repoUrl, tag, previousTag, generated, earlier, minEntries = MIN_ENTRIES }) {
  const own = parseSections(generated);
  const lines = [`## What's Changed in ${tag}`, ...own.entries, ...contributorsBlock(own.newContributors)];
  let total = own.entries.length;
  let sinceTag = null;

  const included = [];
  for (let i = 0; i < earlier.length && total < minEntries; i++) {
    const release = earlier[i];
    const parsed = parseSections(release.body);
    included.push(`### [${release.tag_name}](${repoUrl}/releases/tag/${release.tag_name})`);
    if (parsed.entries.length) {
      included.push(...parsed.entries, ...contributorsBlock(parsed.newContributors));
      total += parsed.entries.length;
    } else {
      // Hand-written notes (e.g. v4.0.0) don't split into entries.
      included.push('See the release notes.');
      total += 1;
    }
    included.push('');
    sinceTag = earlier[i + 1] ? earlier[i + 1].tag_name : null;
  }

  if (included.length) {
    lines.push('', '## Recent releases', '', ...included);
  } else {
    lines.push('');
  }

  let changelog = `**Full Changelog**: ${repoUrl}/compare/${previousTag}...${tag}`;
  if (sinceTag && sinceTag !== previousTag) {
    changelog += ` · since ${sinceTag}: ${repoUrl}/compare/${sinceTag}...${tag}`;
  }
  lines.push(changelog);
  return lines.join('\n') + '\n';
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const target = process.env.TARGET_SHA || process.env.GITHUB_SHA;
  const dryRun = process.env.DRY_RUN === '1';
  if (!token || !repo || !target) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_SHA/TARGET_SHA are required');
  }

  const api = async (method, path, body) => {
    const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`${method} ${path} -> ${res.status}: ${await res.text()}`);
    }
    return res.json();
  };

  const tag = `v${require('../package.json').version}`;
  if (await api('GET', `/releases/tags/${tag}`)) {
    console.log(`Release ${tag} already exists; nothing to do.`);
    return;
  }

  const releases = ((await api('GET', '/releases?per_page=30')) || [])
    .filter((r) => !r.draft && !r.prerelease && r.tag_name !== tag);
  if (!releases.length) {
    throw new Error('No earlier release found to compare against');
  }

  const generated = await api('POST', '/releases/generate-notes', {
    tag_name: tag,
    target_commitish: target,
    previous_tag_name: releases[0].tag_name,
  });

  const body = buildReleaseNotes({
    repoUrl: `https://github.com/${repo}`,
    tag,
    previousTag: releases[0].tag_name,
    generated: generated.body,
    earlier: releases,
  });

  if (dryRun) {
    console.log(body);
    return;
  }

  // Creating the release also creates the tag on `target` if it's missing.
  const created = await api('POST', '/releases', {
    tag_name: tag,
    target_commitish: target,
    name: tag,
    body,
  });
  console.log(`Created ${created.html_url}`);
}

module.exports = { buildReleaseNotes, parseSections, MIN_ENTRIES };

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
