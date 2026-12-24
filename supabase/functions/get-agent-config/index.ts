/**
 * Get Agent Config Edge Function - Fetches remote agent configurations.
 *
 * Authentication: JWT token in Authorization header
 *
 * Endpoints:
 * - POST /get-agent-config - Fetch agent YAML config by name
 */

import { AuthUnavailable, authenticateJwt } from '../_shared/auth.ts';
import { handleCors } from '../_shared/cors.ts';
// The service-role client bypasses bucket policies for storage operations.
import { adminClient } from '../_shared/edgeClients.ts';
import { bearerToken, errorResponse, jsonResponse } from '../_shared/http.ts';

// =============================================================================
// Request Handler
// =============================================================================

Deno.serve(async (req: Request) => {
  // Handle CORS
  const response = handleCors(req);
  if (response) return response;

  // Only accept POST
  if (req.method !== 'POST') {
    return errorResponse(req, 'Method not allowed', 405);
  }

  try {
    // 1. Extract and validate auth
    const jwtToken = bearerToken(req);
    if (!jwtToken) {
      return errorResponse(req, 'Unauthorized', 401);
    }

    // 2. Verify user; the returned client runs queries as the user (RLS applies)
    const auth = await authenticateJwt(jwtToken);
    if (!auth) {
      return errorResponse(req, 'Invalid token', 401);
    }
    const userClient = auth.client;

    // 3. Get agent name from request
    let body: { agentName?: string };
    try {
      body = await req.json();
    } catch {
      return errorResponse(req, 'Invalid JSON body', 400);
    }

    if (!body.agentName) {
      return errorResponse(req, 'agentName required', 400);
    }

    // 4. Fetch agent metadata (RLS enforces access control)
    // Description comes from YAML (parsed client-side), not DB
    const { data: agent, error: agentError } = await userClient
      .from('remote_agents')
      .select('storage_path')
      .eq('name', body.agentName)
      .maybeSingle();

    if (agentError) {
      console.error('[GET_AGENT_CONFIG] Agent lookup failed:', agentError);
      return errorResponse(req, 'Could not look up the agent', 500);
    }
    if (!agent) {
      return errorResponse(req, 'Agent not found or access denied', 404);
    }

    // 5. Fetch YAML from storage (admin client bypasses bucket policies)
    const { data: fileData, error: storageError } = await adminClient.storage
      .from('agent-configs')
      .download(agent.storage_path);

    if (storageError || !fileData) {
      console.error('[GET_AGENT_CONFIG] Storage error:', storageError);
      return errorResponse(req, 'Failed to load agent configuration', 500);
    }

    // 6. Return config (client parses YAML and extracts description)
    const yamlContent = await fileData.text();

    return jsonResponse(req, { config: yamlContent }, 200);
  } catch (err) {
    if (err instanceof AuthUnavailable) {
      console.warn('[GET_AGENT_CONFIG]', err.message);
      return errorResponse(req, 'Authentication is unavailable', 503);
    }
    console.error('[GET_AGENT_CONFIG] Error:', err);
    return errorResponse(req, 'Internal server error', 500);
  }
});
