'use strict';

const { buildReleaseNotes, parseSections } = require('../scripts/create-release');

const REPO = 'https://github.com/o/r';

function notes(prs, newContributors = []) {
  const lines = ['## What\'s Changed', ...prs.map((n) => `* Change ${n} by @a in ${REPO}/pull/${n}`)];
  if (newContributors.length) {
    lines.push('', '## New Contributors', ...newContributors.map((u) => `* @${u} made their first contribution`));
  }
  lines.push('', '**Full Changelog**: x');
  return lines.join('\n');
}

describe('parseSections', () => {
  test('reads entries and new contributors', () => {
    const parsed = parseSections(notes([1, 2], ['bob']));
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.newContributors).toEqual(['* @bob made their first contribution']);
  });

  test('ignores the Recent releases part of rolled-up notes', () => {
    const body = [
      '## What\'s Changed in v1.2.0',
      '* own',
      '',
      '## Recent releases',
      '',
      '### [v1.1.0](x)',
      '* repeated',
    ].join('\n');
    expect(parseSections(body).entries).toEqual(['* own']);
  });
});

describe('buildReleaseNotes', () => {
  const earlier = [
    { tag_name: 'v1.4.0', body: notes([10, 11, 12]) },
    { tag_name: 'v1.3.0', body: notes([7, 8, 9], ['carol']) },
    { tag_name: 'v1.2.0', body: notes([4, 5, 6]) },
    { tag_name: 'v1.1.0', body: '## Big release\nHand-written prose.' },
    { tag_name: 'v1.0.0', body: notes([1]) },
  ];

  test('adds whole earlier releases until the minimum is reached', () => {
    const body = buildReleaseNotes({
      repoUrl: REPO, tag: 'v1.5.0', previousTag: 'v1.4.0', generated: notes([13]), earlier, minEntries: 6,
    });
    expect(body).toContain('## What\'s Changed in v1.5.0');
    expect(body).toContain(`### [v1.4.0](${REPO}/releases/tag/v1.4.0)`);
    expect(body).toContain(`### [v1.3.0](${REPO}/releases/tag/v1.3.0)`);
    expect(body).not.toContain('v1.2.0](');
    expect(body).toContain('* @carol made their first contribution');
    expect(body).toContain(`since v1.2.0: ${REPO}/compare/v1.2.0...v1.5.0`);
  });

  test('counts hand-written notes as one entry', () => {
    const body = buildReleaseNotes({
      repoUrl: REPO, tag: 'v1.5.0', previousTag: 'v1.4.0', generated: notes([13]), earlier, minEntries: 11,
    });
    expect(body).toContain('### [v1.1.0](');
    expect(body).toContain('See the release notes.');
    expect(body).not.toContain('v1.0.0](');
  });

  test('skips the Recent releases section when the new release has enough entries', () => {
    const body = buildReleaseNotes({
      repoUrl: REPO, tag: 'v1.5.0', previousTag: 'v1.4.0', generated: notes([13, 14]), earlier, minEntries: 2,
    });
    expect(body).not.toContain('Recent releases');
    expect(body.trim().endsWith(`${REPO}/compare/v1.4.0...v1.5.0`)).toBe(true);
  });
});
