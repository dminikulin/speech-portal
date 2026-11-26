import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from '@azure/functions';

export async function translateTranscript(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const translatorKey = process.env.TRANSLATOR_KEY;
  const translatorRegion = process.env.TRANSLATOR_REGION;

  if (!translatorKey || !translatorRegion) {
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Azure AI Translator is not configured in backend.' },
    };
  }

  const body = (await request.json().catch(() => ({}))) as {
    text?: string;
    targetLang?: string;
  };

  const text = body.text?.trim();
  const targetLang = body.targetLang?.trim();

  if (!text || !targetLang) {
    return {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Missing required fields: text and targetLang' },
    };
  }

  try {
    const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(
      targetLang,
    )}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': translatorKey,
        'Ocp-Apim-Subscription-Region': translatorRegion,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([{ Text: text }]),
    });

    if (!response.ok) {
      const errText = await response.text();
      context.error('Translator API failed:', response.status, errText);
      return {
        status: response.status,
        headers: { 'Content-Type': 'application/json' },
        jsonBody: { error: `Translation service failed (${response.status}).` },
      };
    }

    const data = await response.json();
    const translatedText = data?.[0]?.translations?.[0]?.text || '';
    const detectedLanguage = data?.[0]?.detectedLanguage?.language;

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: {
        translatedText,
        detectedLanguage,
        targetLang,
      },
    };
  } catch (err) {
    context.error('Error translating transcript:', err);
    return {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { error: 'Internal server error during translation.' },
    };
  }
}

app.http('translateTranscript', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'transcriptions/translate',
  handler: translateTranscript,
});
