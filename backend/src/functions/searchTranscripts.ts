import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from '@azure/functions';

function decodeSearchStoragePath(rawPath: string): string {
  if (!rawPath) return '';
  if (rawPath.includes('/')) {
    try {
      return decodeURIComponent(rawPath);
    } catch {
      return rawPath;
    }
  }

  // Try stripping Azure's trailing padding-count digit first, then raw base64url
  const candidates = [rawPath.slice(0, -1), rawPath];
  for (const candidate of candidates) {
    const base64Standard = candidate.replace(/-/g, '+').replace(/_/g, '/');
    try {
      const decoded = Buffer.from(base64Standard, 'base64').toString('utf-8');
      if (decoded.includes('/transcripts/')) {
        try {
          return decodeURIComponent(decoded);
        } catch {
          return decoded;
        }
      }
    } catch {}
  }

  return rawPath;
}

export async function searchTranscripts(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const searchEndpoint = process.env.AZURE_SEARCH_ENDPOINT;
  const searchKey = process.env.AZURE_SEARCH_KEY;
  const indexName = process.env.AZURE_SEARCH_INDEX || 'transcripts-index';

  if (!searchEndpoint || !searchKey) {
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Azure AI Search is not configured in backend.' },
    };
  }

  const userId = request.query.get('userId');
  const query = request.query.get('q')?.trim();

  if (!userId || !query) {
    return {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Missing required query parameters: userId and q' },
    };
  }

  const sanitizedUserId = userId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-');

  try {
    const cleanEndpoint = searchEndpoint.replace(/\/+$/, '');
    const url = `${cleanEndpoint}/indexes/${indexName}/docs/search?api-version=2024-07-01`;

    const wildcardQuery = query
      .split(/\s+/)
      .map((term) => `${term}*`)
      .join(' ');

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': searchKey,
      },
      body: JSON.stringify({
        search: wildcardQuery,
        queryType: 'simple',
        top: 50,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      context.error('Azure AI Search query failed:', response.status, errText);
      return {
        status: response.status,
        headers: { 'Content-Type': 'application/json' },
        jsonBody: { error: `Search service query failed: ${errText}` },
      };
    }

    const data = await response.json();
    const rawDocs = data.value || [];
    const results: Array<{ jsonPath: string; snippet?: string }> = [];

    for (const doc of rawDocs) {
      const rawPath: string =
        doc.metadata_storage_path ||
        doc.id ||
        doc.AzureSearch_DocumentKey ||
        '';
      const decodedPath = decodeSearchStoragePath(rawPath);

      const marker = `/transcripts/${sanitizedUserId}/`;
      const idx = decodedPath.indexOf(marker);
      if (idx !== -1) {
        const relativeJsonPath = decodedPath.slice(
          idx + '/transcripts/'.length,
        );

        // Extract text from whichever field the index populated
        const fullText: string =
          doc.content ||
          doc.combinedRecognizedPhrases?.[0]?.display ||
          doc.summary ||
          JSON.stringify(doc);

        let snippet = '';
        const matchIdx = fullText.toLowerCase().indexOf(query.toLowerCase());
        if (matchIdx !== -1) {
          const snippetLength = 80;
          const matchEnd = matchIdx + query.length;
          const contextBeforeMatch = Math.max(
            0,
            Math.floor((snippetLength - query.length) / 2),
          );
          const start = Math.max(
            0,
            Math.min(
              matchIdx - contextBeforeMatch,
              fullText.length - snippetLength,
            ),
          );
          const end = Math.min(
            fullText.length,
            Math.max(matchEnd, start + snippetLength),
          );
          const slice = fullText.slice(start, end);
          const regex = new RegExp(
            `(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`,
            'gi',
          );
          snippet = slice.replace(regex, '<mark>$1</mark>');
        }

        results.push({
          jsonPath: relativeJsonPath,
          ...(snippet ? { snippet } : {}),
        });
      }
    }

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { matches: results, rawHitCount: rawDocs.length },
    };
  } catch (err) {
    context.error('Error searching transcripts:', err);
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Internal server error during search.' },
    };
  }
}

app.http('searchTranscripts', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'search',
  handler: searchTranscripts,
});
