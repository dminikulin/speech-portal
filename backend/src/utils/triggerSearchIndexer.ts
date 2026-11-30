export async function triggerSearchIndexer(): Promise<void> {
  const endpoint = process.env.SEARCH_ENDPOINT?.replace(/\/+$/, '');
  const apiKey = process.env.SEARCH_API_KEY;
  const indexerName = process.env.SEARCH_INDEXER_NAME;

  if (!endpoint || !apiKey || !indexerName) return;

  const url = `${endpoint}/indexers/${encodeURIComponent(indexerName)}/run?api-version=2024-07-01`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Length': '0',
    },
  });

  // 202 = started, 409 = already running (safe to ignore)
  if (!res.ok && res.status !== 202 && res.status !== 409) {
    const errText = await res.text().catch(() => '');
    console.warn(`Search indexer trigger failed (${res.status}): ${errText}`);
  }
}
