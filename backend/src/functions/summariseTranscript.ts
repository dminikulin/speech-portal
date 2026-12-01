import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
  output,
} from '@azure/functions';
import { BlobServiceClient } from '@azure/storage-blob';

const MIN_CHARS_FOR_SUMMARY = 400;

function resolveTranscriptJsonPath(userId: string, blobPath: string): string {
  const sanitizedUserId = userId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-');
  const cleanBlobPath = blobPath.replace(/^\/+/, '');
  const withoutUserPrefix = cleanBlobPath.startsWith(`${sanitizedUserId}/`)
    ? cleanBlobPath.slice(sanitizedUserId.length + 1)
    : cleanBlobPath;
  const jsonFileName = withoutUserPrefix.replace(/\.[^/.]+$/, '.json');
  return `${sanitizedUserId}/${jsonFileName}`;
}

const signalROutput = output.generic({
  type: 'signalR',
  name: 'signalRMessages',
  hubName: 'speechportal',
  connectionStringSetting: 'AzureSignalRConnectionString',
});

export async function summarizeTranscript(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const apiKey = process.env.AZURE_OPENAI_KEY;
  const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-5.4-mini';
  const storageConn =
    process.env.AZURE_STORAGE_CONNECTION_STRING ||
    process.env.AzureWebJobsStorage;

  if (!endpoint || !apiKey) {
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Microsoft Foundry / OpenAI is not configured.' },
    };
  }

  const body = (await request.json().catch(() => ({}))) as {
    text?: string;
    userId?: string;
    blobPath?: string;
    forceRefresh?: boolean;
  };

  const text = body.text?.trim();
  const userId = body.userId?.trim();
  const blobPath = body.blobPath?.trim();
  const forceRefresh = Boolean(body.forceRefresh);

  if (!text) {
    return {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Missing required field: text' },
    };
  }

  // 1. Check Blob Storage for an existing cached summary
  let blobClient: ReturnType<
    ReturnType<BlobServiceClient['getContainerClient']>['getBlockBlobClient']
  > | null = null;
  let existingJson: Record<string, unknown> | null = null;

  if (storageConn && userId && blobPath) {
    try {
      const blobService = BlobServiceClient.fromConnectionString(storageConn);
      const container = blobService.getContainerClient('transcripts');
      const jsonPath = resolveTranscriptJsonPath(userId, blobPath);
      blobClient = container.getBlockBlobClient(jsonPath);

      if (await blobClient.exists()) {
        const download = await blobClient.downloadToBuffer();
        existingJson = JSON.parse(download.toString('utf-8'));

        if (
          !forceRefresh &&
          typeof existingJson?.summary === 'string' &&
          existingJson.summary.trim().length > 0
        ) {
          return {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
            jsonBody: { summary: existingJson.summary, cached: true },
          };
        }
      }
    } catch (blobErr) {
      context.warn(
        'Could not read existing transcript JSON for summary cache:',
        blobErr,
      );
    }
  }

  if (text.length < MIN_CHARS_FOR_SUMMARY) {
    return {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: {
        error: `Transcript is too short to summarize (${text.length} chars; minimum ${MIN_CHARS_FOR_SUMMARY} chars).`,
      },
    };
  }

  // 2. Generate summary via gpt-5.4-mini
  try {
    const cleanEndpoint = endpoint.replace(/\/+$/, '');
    const url = `${cleanEndpoint}/openai/deployments/${encodeURIComponent(
      deployment,
    )}/chat/completions?api-version=2024-10-21`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        messages: [
          {
            role: 'system',
            content:
              'You are a concise assistant that summarizes audio transcripts. Provide a brief 2-3 sentence overview followed by 3-5 bulleted key takeaways in the same language as the transcript.',
          },
          {
            role: 'user',
            content: `Summarize the following transcript:\n\n${text}`,
          },
        ],
        max_completion_tokens: 500,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      context.error('Foundry summarization failed:', response.status, errText);
      return {
        status: response.status,
        headers: { 'Content-Type': 'application/json' },
        jsonBody: { error: `Summarization failed (${response.status}).` },
      };
    }

    const data = await response.json();
    const summary = data?.choices?.[0]?.message?.content?.trim() || '';

    // 3. Save summary back into the transcript JSON blob
    if (blobClient && existingJson && summary) {
      try {
        const updatedPayload = JSON.stringify(
          { ...existingJson, summary },
          null,
          2,
        );
        await blobClient.upload(
          updatedPayload,
          Buffer.byteLength(updatedPayload),
          {
            blobHTTPHeaders: { blobContentType: 'application/json' },
          },
        );
      } catch (saveErr) {
        context.warn('Failed to persist summary to transcript JSON:', saveErr);
      }
    }

    if (userId && blobPath) {
      context.extraOutputs.set(signalROutput, [
        {
          userId,
          target: 'summaryReady',
          arguments: [{ blobPath, summary }],
        },
      ]);
    }

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { summary, cached: false },
    };
  } catch (err) {
    context.error('Error summarizing transcript:', err);
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Internal server error during summarization.' },
    };
  }
}

app.http('summarizeTranscript', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'transcriptions/summarize',
  extraOutputs: [signalROutput],
  handler: summarizeTranscript,
});
