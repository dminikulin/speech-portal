import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from '@azure/functions';
import { CosmosClient } from '@azure/cosmos';
import crypto from 'crypto';

interface GoogleTokenPayload {
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  aud?: string;
}

export async function googleLogin(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  try {
    const body = (await request.json()) as { credential?: string };
    const idToken = body?.credential?.trim();

    if (!idToken) {
      return {
        status: 400,
        jsonBody: { error: 'Missing Google credential token.' },
      };
    }

    // Verify token signature, expiry, and audience via Google tokeninfo endpoint
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    );

    if (!verifyRes.ok) {
      return {
        status: 401,
        jsonBody: { error: 'Invalid or expired Google token.' },
      };
    }

    const payload = (await verifyRes.json()) as GoogleTokenPayload;
    const expectedClientId = process.env.GOOGLE_CLIENT_ID;

    if (expectedClientId && payload.aud !== expectedClientId) {
      return {
        status: 401,
        jsonBody: { error: 'Google token audience mismatch.' },
      };
    }

    if (!payload.sub || !payload.email) {
      return {
        status: 400,
        jsonBody: { error: 'Google account did not provide an email.' },
      };
    }

    const cosmosConn = process.env.CosmosDbConnectionString;
    if (!cosmosConn) {
      context.error('Missing CosmosDbConnectionString');
      return {
        status: 500,
        jsonBody: { error: 'Database configuration missing.' },
      };
    }

    const cosmosClient = new CosmosClient(cosmosConn);
    const database = cosmosClient.database(
      process.env.COSMOS_DATABASE_NAME || 'speechportal-db',
    );
    const container = database.container(
      process.env.COSMOS_USERS_CONTAINER || 'users',
    );

    const normalizedEmail = payload.email.toLowerCase();

    // Check if user already exists by email (so an existing account links cleanly)
    const { resources: existingUsers } = await container.items
      .query({
        query: 'SELECT * FROM c WHERE LOWER(c.email) = @email',
        parameters: [{ name: '@email', value: normalizedEmail }],
      })
      .fetchAll();

    let userRecord = existingUsers[0];

    if (!userRecord) {
      // Create new Google user in Cosmos DB
      userRecord = {
        id: `google-${payload.sub}`,
        email: normalizedEmail,
        name: payload.name || normalizedEmail.split('@')[0],
        provider: 'google',
        googleSub: payload.sub,
        createdAt: new Date().toISOString(),
      };
      await container.items.create(userRecord);
    } else if (!userRecord.googleSub) {
      // Link Google sub to existing email user
      userRecord = {
        ...userRecord,
        googleSub: payload.sub,
        provider: userRecord.provider || 'google',
      };
      await container.item(userRecord.id, userRecord.id).replace(userRecord);
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: {
        token: sessionToken,
        user: {
          id: userRecord.id,
          email: userRecord.email,
          name: userRecord.name,
        },
      },
    };
  } catch (err) {
    context.error('Google OAuth login failed:', err);
    return {
      status: 500,
      jsonBody: { error: 'Failed to authenticate with Google.' },
    };
  }
}

app.http('googleLogin', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'oauth/google',
  handler: googleLogin,
});
