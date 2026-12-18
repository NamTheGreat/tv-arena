import { buildOpenApiSpec } from '../_shared/openapi';
import { errorResponse, handleCorsPreflight, jsonResponse } from './_shared/http';
import type { ApiEnv, ApiPagesHandler } from './_shared/supabaseRest';

export const onRequest: ApiPagesHandler<ApiEnv> = async ({ request }) => {
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight();
  }

  const headOnly = request.method === 'HEAD';
  if (request.method !== 'GET' && !headOnly) {
    return errorResponse(405, 'method_not_allowed', 'Only GET, HEAD, and OPTIONS are supported.', {
      headers: { Allow: 'GET, HEAD, OPTIONS' },
    });
  }

  const url = new URL(request.url);
  return jsonResponse(buildOpenApiSpec(url.origin), {
    status: 200,
    headOnly,
    headers: {
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
    },
  });
};
