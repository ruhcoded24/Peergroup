export interface ProjectVerificationIssue {
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  file?: string;
  description: string;
  recommendation?: string;
}

export interface ProjectVerificationReport {
  model: string;
  verifiedAt: string;
  githubUrl?: string;
  filesAnalyzed: string[];
  overallScore: number;
  verificationStatus: 'verified' | 'needs_review' | 'flagged';
  summary: string;
  categoryScores: Record<string, number>;
  criticalIssues: ProjectVerificationIssue[];
}

interface ParsedGithubRepo {
  owner: string;
  repo: string;
  branch?: string;
}

const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.cs',
  '.cpp',
  '.c',
  '.h',
  '.rb',
  '.php',
  '.swift',
  '.sql',
  '.html',
  '.css',
  '.scss',
  '.json',
  '.md',
  '.yml',
  '.yaml',
  '.toml',
]);

const IGNORED_PATH_PREFIXES = [
  'node_modules/',
  'dist/',
  'build/',
  '.next/',
  '.git/',
  'vendor/',
  'venv/',
  '__pycache__/',
  'coverage/',
];

const IGNORED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
]);

export function parseGithubRepoUrl(rawUrl: string): ParsedGithubRepo | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
    return null;
  }

  let branch: string | undefined;
  if (segments[2] === 'tree' && segments[3]) {
    branch = segments[3];
  }
  return { owner, repo, branch };
}

function getFileExtension(filePath: string): string {
  const idx = filePath.lastIndexOf('.');
  return idx >= 0 ? filePath.slice(idx).toLowerCase() : '';
}

function scoreFilePriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  if (lower === 'readme.md') return 100;
  if (lower === 'package.json' || lower === 'requirements.txt' || lower === 'pyproject.toml') {
    return 95;
  }
  if (lower === 'server.ts' || lower === 'server.js' || lower === 'app.py' || lower === 'main.py') {
    return 90;
  }
  if (lower.startsWith('src/app.') || lower.startsWith('src/main.') || lower.startsWith('src/index.')) {
    return 85;
  }
  if (lower.startsWith('src/')) return 70;
  return 50;
}

export async function fetchGithubRepoFiles(githubUrl: string): Promise<{
  owner: string;
  repo: string;
  branch: string;
  files: Array<{ path: string; content: string }>;
}> {
  const parsed = parseGithubRepoUrl(githubUrl);
  if (!parsed) {
    throw new Error('Please provide a valid public GitHub repository URL (e.g. https://github.com/owner/repo).');
  }

  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'PeerGroup-Project-Verifier',
  };
  if (process.env.GITHUB_TOKEN?.trim()) {
    ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }

  const repoRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
    { headers: ghHeaders }
  );
  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error('GitHub repository not found or is private.');
    }
    throw new Error(`Unable to fetch GitHub repository metadata (${repoRes.status}).`);
  }

  const repoMeta = (await repoRes.json()) as { default_branch?: string };
  const branch = parsed.branch || repoMeta.default_branch || 'main';

  const treeRes = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: ghHeaders }
  );
  if (!treeRes.ok) {
    throw new Error(`Unable to read repository file tree (${treeRes.status}).`);
  }

  const treeData = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
  };

  const candidates = (treeData.tree ?? [])
    .filter((item) => {
      if (item.type !== 'blob' || !item.path) return false;
      const lower = item.path.toLowerCase();
      if (IGNORED_PATH_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        return false;
      }
      const base = lower.split('/').pop() ?? '';
      if (IGNORED_FILENAMES.has(base)) return false;
      if ((item.size ?? 0) > 40_000) return false;
      return ALLOWED_EXTENSIONS.has(getFileExtension(lower));
    })
    .sort((a, b) => scoreFilePriority(b.path!) - scoreFilePriority(a.path!))
    .slice(0, 16);

  if (candidates.length === 0) {
    throw new Error('No readable source files were found in this GitHub repository.');
  }

  const fetched = await Promise.all(
    candidates.map(async (item) => {
      const filePath = item.path!;
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${encodeURIComponent(branch)}/${filePath
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`;
      const res = await fetch(rawUrl, { headers: { 'User-Agent': 'PeerGroup-Project-Verifier' } });
      if (!res.ok) return null;
      const text = await res.text();
      return { path: filePath, content: text.slice(0, 6000) };
    })
  );

  const files: Array<{ path: string; content: string }> = [];
  let totalChars = 0;
  for (const f of fetched) {
    if (!f) continue;
    if (totalChars + f.content.length > 55_000) break;
    files.push(f);
    totalChars += f.content.length;
  }

  if (files.length === 0) {
    throw new Error('Could not download files from the GitHub repository.');
  }

  return { owner: parsed.owner, repo: parsed.repo, branch, files };
}

function extractTextFromAdaptionResponse(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }

  // Responses API output array
  if (Array.isArray(payload.output)) {
    const parts: string[] = [];
    for (const item of payload.output) {
      if (item && typeof item === 'object' && Array.isArray((item as { content?: unknown[] }).content)) {
        for (const c of (item as { content: Array<Record<string, unknown>> }).content) {
          if (typeof c.text === 'string') parts.push(c.text);
        }
      }
    }
    if (parts.length > 0) return parts.join('\n');
  }

  // Chat Completions API choices fallback
  if (Array.isArray(payload.choices) && payload.choices[0]) {
    const first = payload.choices[0] as { message?: { content?: string } };
    if (typeof first.message?.content === 'string') {
      return first.message.content;
    }
  }

  throw new Error('Adaption Labs model returned an empty evaluation response.');
}

function parseJsonFromModelText(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('Adaption Labs model did not return valid JSON.');
  }
}

function clampScore(value: unknown, fallback = 75): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function normalizeSeverity(raw: unknown): ProjectVerificationIssue['severity'] {
  const s = String(raw || 'medium').trim().toLowerCase();
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low' || s === 'info') {
    return s;
  }
  if (s === 'error' || s === 'severe') return 'high';
  if (s === 'warning' || s === 'warn') return 'medium';
  return 'low';
}

export function normalizeAdaptionEvaluation(
  rawJson: Record<string, unknown>,
  meta: { model: string; githubUrl?: string; filesAnalyzed: string[] }
): ProjectVerificationReport {
  const overallScore = clampScore(
    rawJson.overall_score ?? rawJson.overallScore ?? rawJson.score,
    75
  );

  const rawCategories =
    (rawJson.category_scores as Record<string, unknown> | undefined) ??
    (rawJson.categories as Record<string, unknown> | undefined) ??
    (rawJson.categoryScores as Record<string, unknown> | undefined) ??
    {};

  const categoryScores: Record<string, number> = {};
  if (rawCategories && typeof rawCategories === 'object' && !Array.isArray(rawCategories)) {
    for (const [k, v] of Object.entries(rawCategories)) {
      categoryScores[k] = clampScore(v, overallScore);
    }
  }

  const rawIssues =
    (rawJson.critical_issues as unknown[] | undefined) ??
    (rawJson.findings as unknown[] | undefined) ??
    (rawJson.criticalIssues as unknown[] | undefined) ??
    (rawJson.issues as unknown[] | undefined) ??
    [];

  const criticalIssues: ProjectVerificationIssue[] = Array.isArray(rawIssues)
    ? rawIssues
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .slice(0, 12)
        .map((item) => ({
          title: String(item.title || item.name || item.issue || 'Code observation'),
          severity: normalizeSeverity(item.severity ?? item.level),
          file: typeof item.file === 'string' ? item.file : typeof item.path === 'string' ? item.path : undefined,
          description: String(item.description || item.details || item.message || ''),
          recommendation:
            typeof item.recommendation === 'string'
              ? item.recommendation
              : typeof item.fix === 'string'
                ? item.fix
                : undefined,
        }))
    : [];

  const rawStatus = String(
    rawJson.verification_status ?? rawJson.verificationStatus ?? rawJson.status ?? ''
  )
    .trim()
    .toLowerCase();

  let verificationStatus: ProjectVerificationReport['verificationStatus'];
  if (rawStatus === 'verified' || rawStatus === 'pass' || rawStatus === 'approved') {
    verificationStatus = 'verified';
  } else if (rawStatus === 'flagged' || rawStatus === 'rejected' || rawStatus === 'fail') {
    verificationStatus = 'flagged';
  } else if (rawStatus === 'needs_review' || rawStatus === 'review') {
    verificationStatus = 'needs_review';
  } else {
    verificationStatus = overallScore >= 75 ? 'verified' : overallScore >= 50 ? 'needs_review' : 'flagged';
  }

  const summary =
    typeof rawJson.summary === 'string' && rawJson.summary.trim()
      ? rawJson.summary.trim()
      : `Evaluated ${meta.filesAnalyzed.length} file(s) with an overall score of ${overallScore}/100.`;

  return {
    model: meta.model,
    verifiedAt: new Date().toISOString(),
    githubUrl: meta.githubUrl,
    filesAnalyzed: meta.filesAnalyzed,
    overallScore,
    verificationStatus,
    summary,
    categoryScores,
    criticalIssues,
  };
}

export async function evaluateProjectWithAdaption(params: {
  githubUrl?: string;
  code?: string;
  title?: string;
  description?: string;
}): Promise<ProjectVerificationReport> {
  const apiKey = (process.env.ADAPTION_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('ADAPTION_API_KEY is not configured on the server.');
  }

  const baseUrl = (
    process.env.ADAPTION_API_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const model = (process.env.ADAPTION_MODEL_ID || 'glm-5.3-flash').trim();

  const sections: string[] = [];
  const filesAnalyzed: string[] = [];

  if (params.title || params.description) {
    sections.push(
      `Project Title: ${params.title || 'Untitled'}\nProject Description: ${params.description || 'N/A'}`
    );
  }

  if (params.githubUrl?.trim()) {
    const repoData = await fetchGithubRepoFiles(params.githubUrl.trim());
    sections.push(`GitHub Repository: ${repoData.owner}/${repoData.repo} (branch: ${repoData.branch})`);
    for (const file of repoData.files) {
      filesAnalyzed.push(file.path);
      sections.push(`--- FILE: ${file.path} ---\n${file.content}`);
    }
  }

  if (params.code?.trim()) {
    filesAnalyzed.push('submitted-snippet');
    sections.push(`--- SUBMITTED CODE SNIPPET ---\n${params.code.trim().slice(0, 20_000)}`);
  }

  if (filesAnalyzed.length === 0) {
    throw new Error('Provide a GitHub repository URL or code snippet to verify.');
  }

  const systemPrompt = `You are a senior software engineer & security reviewer verifying student/peer projects for the PeerGroup platform.
Analyze the submitted repository files or code and return ONLY valid JSON (no markdown fences, no commentary) with this exact structure:
{
  "overall_score": <integer 0-100>,
  "verification_status": "<verified | needs_review | flagged>",
  "summary": "<2-3 sentence concise evaluation>",
  "category_scores": {
    "code_quality": <integer 0-100>,
    "architecture": <integer 0-100>,
    "security": <integer 0-100>,
    "documentation": <integer 0-100>,
    "completeness": <integer 0-100>
  },
  "critical_issues": [
    {
      "title": "<short issue title>",
      "severity": "<critical | high | medium | low | info>",
      "file": "<filename or general>",
      "description": "<what is wrong or noteworthy>",
      "recommendation": "<how to fix or improve>"
    }
  ]
}`;

  const userPrompt = sections.join('\n\n');

  const authHeaders = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  const isDirectChatEndpoint =
    baseUrl.includes('.modal.run') ||
    baseUrl.includes('127.0.0.1') ||
    baseUrl.includes('localhost');

  let responsePayload: Record<string, unknown> | null = null;
  if (!isDirectChatEndpoint) {
    const responsesRes = await fetch(`${baseUrl}/responses`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        model,
        input: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (responsesRes.ok) {
      responsePayload = (await responsesRes.json()) as Record<string, unknown>;
    }
  }

  if (!responsePayload) {
    // OpenAI-compatible /chat/completions (used by Modal/vLLM, local serve_local.py, and fallback)
    let chatRes: Response;
    try {
      chatRes = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.2,
        }),
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Connection failed';
      throw new Error(
        `Could not reach Adaption AI server at ${baseUrl} (${detail}). If running locally, ensure serve_local.py has finished loading the model.`
      );
    }
    if (!chatRes.ok) {
      const errText = await chatRes.text().catch(() => '');
      throw new Error(
        `Adaption Labs API error (${chatRes.status}): ${errText.slice(0, 200) || chatRes.statusText}`
      );
    }
    responsePayload = (await chatRes.json()) as Record<string, unknown>;
  }

  const rawText = extractTextFromAdaptionResponse(responsePayload);
  const parsedJson = parseJsonFromModelText(rawText);
  return normalizeAdaptionEvaluation(parsedJson, {
    model,
    githubUrl: params.githubUrl?.trim() || undefined,
    filesAnalyzed,
  });
}
