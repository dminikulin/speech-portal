import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from '@azure/functions';
import { getPortalConfig } from '../utils/appConfig';

export async function getConfig(
  _request: HttpRequest,
  _context: InvocationContext,
): Promise<HttpResponseInit> {
  const config = await getPortalConfig();
  return {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    jsonBody: config,
  };
}

app.http('getConfig', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'config',
  handler: getConfig,
});
