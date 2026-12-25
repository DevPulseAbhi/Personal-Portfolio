const USERNAME = 'DevPulseAbhi';
const CACHE_SECONDS = 900;

async function githubRequest(path) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com${path}`, { headers });
  if (!response.ok) {
    const error = new Error(`GitHub API returned ${response.status}.`);
    error.status = response.status;
    error.remaining = response.headers.get('x-ratelimit-remaining');
    error.reset = response.headers.get('x-ratelimit-reset');
    throw error;
  }
  return response.json();
}

export default async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return response.status(405).json({ error: 'Method not allowed.' });
  }
  response.setHeader('Cache-Control', `public, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=3600`);
  try {
    const [profile, repositories, events] = await Promise.all([
      githubRequest(`/users/${USERNAME}`),
      fetchRepositories(),
      githubRequest(`/users/${USERNAME}/events/public?per_page=30`),
    ]);
    const { contributions, contributionError } = await fetchContributions();
    return response.status(200).json({ profile, repositories, events, contributions, contributionError, updatedAt: new Date().toISOString() });
  } catch (error) {
    if (error.remaining === '0') response.setHeader('Retry-After', String(Math.max(0, Number(error.reset) - Math.floor(Date.now() / 1000))));
    return response.status(error.remaining === '0' ? 429 : 502).json({ error: error.remaining === '0' ? 'GitHub rate limit reached. Please try again shortly.' : 'GitHub data is temporarily unavailable.' });
  }
}

async function fetchContributions() {
  if (!process.env.GITHUB_TOKEN) return { contributions: null, contributionError: 'Contribution history requires server configuration.' };
  const toDate = new Date();
  const fromDate = new Date(toDate);
  fromDate.setFullYear(fromDate.getFullYear() - 1);
  const query = 'query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){contributionCalendar{totalContributions weeks{contributionDays{date contributionCount color}}}}}}';
  try {
    const result = await fetch('https://api.github.com/graphql', { method: 'POST', headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables: { login: USERNAME, from: fromDate.toISOString(), to: toDate.toISOString() } }) });
    if (!result.ok) return { contributions: null, contributionError: 'Contribution history is temporarily unavailable.' };
    const payload = await result.json();
    return { contributions: payload.data?.user?.contributionsCollection?.contributionCalendar || null, contributionError: payload.errors ? 'Contribution history is temporarily unavailable.' : null };
  } catch {
    return { contributions: null, contributionError: 'Contribution history is temporarily unavailable.' };
  }
}

async function fetchRepositories() {
  const repositories = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await githubRequest(`/users/${USERNAME}/repos?per_page=100&page=${page}&sort=updated`);
    repositories.push(...batch);
    if (batch.length < 100) break;
  }
  return repositories;
}
