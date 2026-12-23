// Reads public GitHub data for the user in config.json and saves it to profile/data/github.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN set, so nothing was fetched. Cards will use existing data, or sample data.');
  process.exit(0);
}

const here = new URL('./', import.meta.url);
const { username: login } = JSON.parse(await readFile(new URL('config.json', here), 'utf8'));

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    throw new Error(`GitHub API ${res.status}: ${body.errors?.map((e) => e.message).join('; ') ?? body.message ?? 'unknown error'}`);
  }
  if (!body.data.user) throw new Error(`GitHub user "${login}" not found`);
  return body.data.user;
}

const user = await gql(
  `query($login: String!) { user(login: $login) {
    createdAt
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      contributionYears
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
    }
  } }`,
  { login },
);

// Commit counts are only available one year at a time.
const years = user.contributionsCollection.contributionYears;
const perYear = await Promise.all(years.map((y) =>
  gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) { user(login: $login) {
      contributionsCollection(from: $from, to: $to) { totalCommitContributions }
    } }`,
    { login, from: `${y}-01-01T00:00:00Z`, to: `${y}-12-31T23:59:59Z` },
  )));
const commits = perYear.reduce((n, u) => n + u.contributionsCollection.totalCommitContributions, 0);

const repos = [];
for (let after = null; ;) {
  const { repositories: page } = await gql(
    `query($login: String!, $after: String) { user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
        pageInfo { hasNextPage endCursor }
        nodes { name stargazerCount languages(first: 100) { edges { size node { name } } } }
      }
    } }`,
    { login, after },
  );
  repos.push(...page.nodes);
  if (!page.pageInfo.hasNextPage) break;
  after = page.pageInfo.endCursor;
}

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const calendar = user.contributionsCollection.contributionCalendar;
const data = {
  login,
  createdAt: user.createdAt,
  followers: user.followers.totalCount,
  commits,
  pullRequests: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  stars: repos.reduce((n, r) => n + r.stargazerCount, 0),
  repos: repos.length,
  totalContributions: calendar.totalContributions,
  days: calendar.weeks.flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] })),
  languages: repos.map((r) => ({
    repo: r.name,
    sizes: Object.fromEntries(r.languages.edges.map((e) => [e.node.name, e.size])),
  })),
};

await mkdir(new URL('data/', here), { recursive: true });
await writeFile(new URL('data/github.json', here), JSON.stringify(data, null, 2) + '\n');
console.log(`Saved data for ${login}: ${data.totalContributions} contributions this year, ${commits} commits, ${data.repos} repos.`);
