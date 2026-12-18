import { errorResponse, handleCorsPreflight } from './_shared/http';
import type { ApiEnv, ApiPagesHandler } from './_shared/supabaseRest';

export const onRequest: ApiPagesHandler<ApiEnv> = async ({ request }) => {
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight();
  }

  return errorResponse(
    404,
    'not_found',
    'Unknown API endpoint. See /v1/openapi.json for available endpoints.',
    { headOnly: request.method === 'HEAD' },
  );
};
