import { app, InvocationContext, output } from '@azure/functions';
import {
  BlobServiceClient,
  StorageSharedKeyCredential,
} from '@azure/storage-blob';
import { triggerSearchIndexer } from '../utils/triggerSearchIndexer';

const signalROutput = output.generic({
  type: 'signalR',
  name: 'signalRMessages',
  hubName: 'speechportal',
  connectionStringSetting: 'AzureSignalRConnectionString',
});

export async function onAudioDeleted(
  event: any,
  context: InvocationContext,
): Promise<void> {
  const eventData = event?.data || event;
  const blobUrl: string = eventData.url || '';

  // Only react to audio files deleted from the audio-in container
  if (!blobUrl.includes('/audio-in/')) {
    return;
  }

  const accountName = process.env.STORAGE_ACCOUNT_NAME;
  const accountKey = process.env.STORAGE_ACCOUNT_KEY;
  if (!accountName || !accountKey) {
    context.error('Missing storage credentials.');
    return;
  }

  // Extract "<userId>/<file>.mp3" from ".../audio-in/<userId>/<file>.mp3"
  const urlParts = new URL(blobUrl);
  const pathSegments = urlParts.pathname.split('/');
  const audioInIdx = pathSegments.indexOf('audio-in');
  if (audioInIdx === -1 || audioInIdx + 2 >= pathSegments.length) return;

  const blobPath = decodeURIComponent(
    pathSegments.slice(audioInIdx + 1).join('/'),
  );
  const userId = blobPath.split('/')[0];
  const displayFileName =
    blobPath.split('/').pop()?.replace(/^\d+-/, '') || blobPath;
  const matchingJsonPath = blobPath.replace(/\.[^/.]+$/, '.json');

  const blobServiceClient = new BlobServiceClient(
    `https://${accountName}.blob.core.windows.net`,
    new StorageSharedKeyCredential(accountName, accountKey),
  );

  // 1. Ensure matching transcript JSON is removed from transcripts container
  const transcriptContainer =
    blobServiceClient.getContainerClient('transcripts');
  await transcriptContainer.getBlobClient(matchingJsonPath).deleteIfExists();

  // 2. Re-run Azure AI Search indexer so deleted transcript is purged from search results
  await triggerSearchIndexer().catch((err) =>
    context.warn('Non-blocking search indexer trigger error:', err),
  );

  // 3. Notify all active browser tabs/sessions for this user via SignalR
  context.extraOutputs.set(signalROutput, [
    {
      userId,
      target: 'fileDeleted',
      arguments: [
        {
          blobPath,
          fileName: displayFileName,
        },
      ],
    },
  ]);

  context.log(`Event Grid BlobDeleted processed for ${blobPath}`);
}

app.eventGrid('onAudioDeleted', {
  extraOutputs: [signalROutput],
  handler: onAudioDeleted,
});
