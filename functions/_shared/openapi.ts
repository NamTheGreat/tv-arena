export const API_VERSION = 'v1';
export const DEFAULT_RATE_LIMIT_RPM = 60;

export interface ApiParameterDoc {
  name: string;
  in: 'path' | 'query';
  required: boolean;
  type: 'string' | 'integer';
  defaultValue?: string;
  enumValues?: string[];
  min?: number;
  max?: number;
  placeholder?: string;
  description: string;
}

export interface ApiEndpointDoc {
  id: 'leaderboard' | 'telemetry' | 'breakouts' | 'openapi';
  method: 'GET';
  path: string;
  summary: string;
  description: string;
  authRequired: boolean;
  cacheTtlSeconds: number;
  parameters: ApiParameterDoc[];
  exampleResponse: unknown;
}

export const API_ENDPOINT_DOCS: ApiEndpointDoc[] = [
  {
    id: 'leaderboard',
    method: 'GET',
    path: '/v1/leaderboard',
    summary: 'List ranked television series',
    description:
      'Returns rolling 7-day engagement rankings derived from Wikipedia pageviews and Reddit discussions, with optional platform, genre, and title search filters.',
    authRequired: true,
    cacheTtlSeconds: 60,
    parameters: [
      {
        name: 'platform',
        in: 'query',
        required: false,
        type: 'string',
        placeholder: 'Netflix',
        description: 'Filter by normalized network group (e.g., Netflix, HBO, Apple TV+).',
      },
      {
        name: 'genre',
        in: 'query',
        required: false,
        type: 'string',
        placeholder: 'Drama & Sci-Fi',
        description: 'Filter by normalized genre group.',
      },
      {
        name: 'q',
        in: 'query',
        required: false,
        type: 'string',
        placeholder: 'Severance',
        description: 'Case-insensitive substring match against series title.',
      },
      {
        name: 'sort',
        in: 'query',
        required: false,
        type: 'string',
        defaultValue: 'score',
        enumValues: ['score', 'growth', 'new'],
        description: 'Sort order: current 7-day score, week-over-week growth %, or newly tracked shows.',
      },
      {
        name: 'limit',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '50',
        min: 1,
        max: 100,
        description: 'Maximum rows to return (1–100).',
      },
      {
        name: 'offset',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '0',
        min: 0,
        max: 10000,
        description: 'Zero-based pagination offset.',
      },
    ],
    exampleResponse: {
      data: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          tmdb_id: 95396,
          slug: 'severance',
          title: 'Severance',
          network: 'Apple TV+',
          network_group: 'Apple TV+',
          genre_group: 'Drama & Sci-Fi',
          release_years: '2024–2025',
          rank: 1,
          current_7d_score: 145000,
          previous_7d_score: 120000,
          delta_pct: 20.83,
        },
      ],
      meta: {
        total: 1,
        limit: 50,
        offset: 0,
        sort: 'score',
        filters: { platform: null, genre: null, q: null },
        generated_at: '2026-12-17T00:00:00.000Z',
      },
    },
  },
  {
    id: 'telemetry',
    method: 'GET',
    path: '/v1/shows/{slug}/telemetry',
    summary: 'Fetch daily telemetry and milestone events for a show',
    description:
      'Returns derived daily scores, daily leaderboard ranks (last 90 days), Wikipedia/Reddit signal breakdowns, secondary signals when observed, and TMDb milestone events.',
    authRequired: true,
    cacheTtlSeconds: 60,
    parameters: [
      {
        name: 'slug',
        in: 'path',
        required: true,
        type: 'string',
        defaultValue: 'severance',
        placeholder: 'severance',
        description: 'Lowercase URL slug of the series (e.g., severance, the-last-of-us).',
      },
      {
        name: 'days',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '30',
        min: 1,
        max: 365,
        description: 'Number of most recent telemetry days to include (1–365).',
      },
    ],
    exampleResponse: {
      data: {
        show: {
          id: '00000000-0000-4000-8000-000000000001',
          tmdb_id: 95396,
          slug: 'severance',
          title: 'Severance',
          network: 'Apple TV+',
          network_group: 'Apple TV+',
          genre_group: 'Drama & Sci-Fi',
          release_years: '2024–2025',
          rank: 1,
          current_7d_score: 145000,
          previous_7d_score: 120000,
          delta_pct: 20.83,
        },
        signal_contributions_7d: {
          wiki_contribution: 120000,
          reddit_contribution: 25000,
          telemetry_days: 7,
          wiki_observed_days: 7,
          reddit_observed_days: 7,
          last_wiki_date: '2026-12-16',
          last_reddit_date: '2026-12-16',
        },
        telemetry: [
          {
            date: '2026-12-16',
            daily_score: 21500,
            rank: 1,
            wiki_views: 1800,
            reddit_comments: 15,
            reddit_upvotes: 50,
            reddit_observed: true,
            social_mentions: null,
            imdb_rating: null,
            imdb_votes: null,
            imdb_episode: null,
          },
        ],
        events: [
          {
            date: '2025-01-17',
            kind: 'season_premiere',
            label: 'Season 2 Premiere',
            source: 'tmdb',
          },
        ],
      },
      meta: {
        slug: 'severance',
        days: 30,
        count: 1,
        generated_at: '2026-12-17T00:00:00.000Z',
      },
    },
  },
  {
    id: 'breakouts',
    method: 'GET',
    path: '/v1/breakouts',
    summary: 'List detected breakout anomalies',
    description:
      'Returns statistical engagement spikes flagged by the telemetry pipeline across Wikipedia and Reddit signals within a trailing day window.',
    authRequired: true,
    cacheTtlSeconds: 60,
    parameters: [
      {
        name: 'days',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '7',
        min: 1,
        max: 90,
        description: 'Lookback window in days (1–90).',
      },
      {
        name: 'signal',
        in: 'query',
        required: false,
        type: 'string',
        placeholder: 'wiki',
        description: 'Filter by anomaly signal source (e.g., wiki, reddit).',
      },
      {
        name: 'slug',
        in: 'query',
        required: false,
        type: 'string',
        placeholder: 'severance',
        description: 'Filter breakouts to a specific show slug.',
      },
      {
        name: 'limit',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '50',
        min: 1,
        max: 100,
        description: 'Maximum rows to return (1–100).',
      },
      {
        name: 'offset',
        in: 'query',
        required: false,
        type: 'integer',
        defaultValue: '0',
        min: 0,
        max: 10000,
        description: 'Zero-based pagination offset.',
      },
    ],
    exampleResponse: {
      data: [
        {
          series_id: '00000000-0000-4000-8000-000000000001',
          slug: 'severance',
          title: 'Severance',
          network: 'Apple TV+',
          network_group: 'Apple TV+',
          genre_group: 'Drama & Sci-Fi',
          detected_date: '2026-12-16',
          signal: 'wiki',
          value: 45200,
          baseline_mean: 12400.5,
          baseline_std: 3100.25,
          pct_over_baseline: 264.5,
          reason: 'Wikipedia pageviews exceeded 14-day rolling baseline by 264.5%.',
        },
      ],
      meta: {
        total: 1,
        days: 7,
        limit: 50,
        offset: 0,
        filters: { signal: null, slug: null },
        generated_at: '2026-12-17T00:00:00.000Z',
      },
    },
  },
  {
    id: 'openapi',
    method: 'GET',
    path: '/v1/openapi.json',
    summary: 'Download OpenAPI 3.1.0 specification',
    description: 'Returns the machine-readable OpenAPI schema for all versioned TV Arena REST endpoints.',
    authRequired: false,
    cacheTtlSeconds: 300,
    parameters: [],
    exampleResponse: {
      openapi: '3.1.0',
      info: { title: 'TV Arena Public REST API', version: '1.0.0' },
    },
  },
];

function parameterToOpenApi(param: ApiParameterDoc) {
  const schema: Record<string, unknown> = {
    type: param.type,
    ...(param.defaultValue !== undefined
      ? { default: param.type === 'integer' ? Number(param.defaultValue) : param.defaultValue }
      : {}),
    ...(param.enumValues ? { enum: param.enumValues } : {}),
    ...(param.min !== undefined ? { minimum: param.min } : {}),
    ...(param.max !== undefined ? { maximum: param.max } : {}),
  };

  return {
    name: param.name,
    in: param.in,
    required: param.required,
    description: param.description,
    schema,
  };
}

const rateLimitHeadersSpec = {
  'X-RateLimit-Limit': {
    description: 'Maximum requests allowed per 60-second window for the API key.',
    schema: { type: 'integer', example: DEFAULT_RATE_LIMIT_RPM },
  },
  'X-RateLimit-Remaining': {
    description: 'Approximate requests remaining in the current 60-second window.',
    schema: { type: 'integer', example: 59 },
  },
  'X-RateLimit-Reset': {
    description: 'Unix epoch timestamp (seconds) when the current rate-limit window resets.',
    schema: { type: 'integer', example: 1797500000 },
  },
  'X-Cache': {
    description: 'Edge response cache status (`HIT`, `MISS`, or `BYPASS`).',
    schema: { type: 'string', enum: ['HIT', 'MISS', 'BYPASS'] },
  },
};

export function buildOpenApiSpec(serverOrigin = 'https://tv-arena.pages.dev') {
  const cleanOrigin = serverOrigin.replace(/\/$/, '');

  const pathDocById = Object.fromEntries(API_ENDPOINT_DOCS.map((doc) => [doc.id, doc])) as Record<
    ApiEndpointDoc['id'],
    ApiEndpointDoc
  >;

  const standardErrorResponses = {
    '400': {
      description: 'Invalid query or path parameter.',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
    },
    '401': {
      description: 'Missing, malformed, unknown, or revoked API key.',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
    },
    '429': {
      description: 'Rate limit exceeded.',
      headers: {
        ...rateLimitHeadersSpec,
        'Retry-After': {
          description: 'Seconds to wait before retrying.',
          schema: { type: 'integer', example: 15 },
        },
      },
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
    },
    '503': {
      description: 'Upstream Supabase service is not configured.',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'TV Arena Public REST API',
      version: '1.0.0',
      description:
        'Programmatic access to TV Arena rolling 7-day engagement rankings, historical daily telemetry, and breakout anomaly detections.',
    },
    servers: [{ url: cleanOrigin, description: 'TV Arena API Edge' }],
    security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
    paths: {
      '/v1/leaderboard': {
        get: {
          operationId: 'getLeaderboard',
          summary: pathDocById.leaderboard.summary,
          description: pathDocById.leaderboard.description,
          parameters: pathDocById.leaderboard.parameters.map(parameterToOpenApi),
          responses: {
            '200': {
              description: 'Ranked leaderboard entries.',
              headers: rateLimitHeadersSpec,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/LeaderboardResponse' },
                },
              },
            },
            ...standardErrorResponses,
          },
        },
      },
      '/v1/shows/{slug}/telemetry': {
        get: {
          operationId: 'getShowTelemetry',
          summary: pathDocById.telemetry.summary,
          description: pathDocById.telemetry.description,
          parameters: pathDocById.telemetry.parameters.map(parameterToOpenApi),
          responses: {
            '200': {
              description: 'Show metadata, daily telemetry points, and milestone events.',
              headers: rateLimitHeadersSpec,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ShowTelemetryResponse' },
                },
              },
            },
            '404': {
              description: 'Series slug not found.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
            },
            ...standardErrorResponses,
          },
        },
      },
      '/v1/breakouts': {
        get: {
          operationId: 'getBreakouts',
          summary: pathDocById.breakouts.summary,
          description: pathDocById.breakouts.description,
          parameters: pathDocById.breakouts.parameters.map(parameterToOpenApi),
          responses: {
            '200': {
              description: 'Recent breakout anomaly detections.',
              headers: rateLimitHeadersSpec,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/BreakoutsResponse' },
                },
              },
            },
            ...standardErrorResponses,
          },
        },
      },
      '/v1/openapi.json': {
        get: {
          operationId: 'getOpenApiSpec',
          summary: pathDocById.openapi.summary,
          description: pathDocById.openapi.description,
          security: [],
          responses: {
            '200': {
              description: 'OpenAPI 3.1.0 JSON specification.',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        ApiKeyHeader: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'TV Arena API key (prefix `tva_live_...`) generated in the Developer Portal.',
        },
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'API Key',
          description: 'Pass the same TV Arena API key as `Authorization: Bearer tva_live_...`.',
        },
      },
      schemas: {
        ErrorEnvelope: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
              },
            },
          },
        },
        ShowSummary: {
          type: 'object',
          required: [
            'id',
            'tmdb_id',
            'slug',
            'title',
            'network',
            'network_group',
            'genre_group',
            'release_years',
            'rank',
            'current_7d_score',
            'previous_7d_score',
            'delta_pct',
          ],
          properties: {
            id: { type: 'string', format: 'uuid' },
            tmdb_id: { type: 'integer' },
            slug: { type: 'string' },
            title: { type: 'string' },
            network: { type: 'string' },
            network_group: { type: 'string' },
            genre_group: { type: 'string' },
            release_years: { type: 'string' },
            rank: { type: ['integer', 'null'] },
            current_7d_score: { type: 'integer' },
            previous_7d_score: { type: ['integer', 'null'] },
            delta_pct: { type: ['number', 'null'] },
          },
        },
        LeaderboardResponse: {
          type: 'object',
          required: ['data', 'meta'],
          properties: {
            data: { type: 'array', items: { $ref: '#/components/schemas/ShowSummary' } },
            meta: {
              type: 'object',
              required: ['total', 'limit', 'offset', 'sort', 'filters', 'generated_at'],
              properties: {
                total: { type: 'integer' },
                limit: { type: 'integer' },
                offset: { type: 'integer' },
                sort: { type: 'string', enum: ['score', 'growth', 'new'] },
                filters: {
                  type: 'object',
                  properties: {
                    platform: { type: ['string', 'null'] },
                    genre: { type: ['string', 'null'] },
                    q: { type: ['string', 'null'] },
                  },
                },
                generated_at: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
        SignalContributions: {
          type: 'object',
          required: [
            'wiki_contribution',
            'reddit_contribution',
            'telemetry_days',
            'wiki_observed_days',
            'reddit_observed_days',
            'last_wiki_date',
            'last_reddit_date',
          ],
          properties: {
            wiki_contribution: { type: 'number' },
            reddit_contribution: { type: 'number' },
            telemetry_days: { type: 'integer' },
            wiki_observed_days: { type: 'integer' },
            reddit_observed_days: { type: 'integer' },
            last_wiki_date: { type: ['string', 'null'], format: 'date' },
            last_reddit_date: { type: ['string', 'null'], format: 'date' },
          },
        },
        TelemetryPoint: {
          type: 'object',
          required: [
            'date',
            'daily_score',
            'rank',
            'wiki_views',
            'reddit_comments',
            'reddit_upvotes',
            'reddit_observed',
          ],
          properties: {
            date: { type: 'string', format: 'date' },
            daily_score: { type: 'integer' },
            rank: { type: ['integer', 'null'] },
            wiki_views: { type: ['integer', 'null'] },
            reddit_comments: { type: ['integer', 'null'] },
            reddit_upvotes: { type: ['integer', 'null'] },
            reddit_observed: { type: 'boolean' },
            social_mentions: { type: ['integer', 'null'] },
            imdb_rating: { type: ['number', 'null'] },
            imdb_votes: { type: ['integer', 'null'] },
            imdb_episode: { type: ['string', 'null'] },
          },
        },
        SeriesEvent: {
          type: 'object',
          required: ['date', 'kind', 'label', 'source'],
          properties: {
            date: { type: 'string', format: 'date' },
            kind: { type: 'string', enum: ['premiere', 'finale', 'season_premiere', 'season_finale'] },
            label: { type: 'string' },
            source: { type: ['string', 'null'] },
          },
        },
        ShowTelemetryResponse: {
          type: 'object',
          required: ['data', 'meta'],
          properties: {
            data: {
              type: 'object',
              required: ['show', 'signal_contributions_7d', 'telemetry', 'events'],
              properties: {
                show: { $ref: '#/components/schemas/ShowSummary' },
                signal_contributions_7d: {
                  oneOf: [{ $ref: '#/components/schemas/SignalContributions' }, { type: 'null' }],
                },
                telemetry: { type: 'array', items: { $ref: '#/components/schemas/TelemetryPoint' } },
                events: { type: 'array', items: { $ref: '#/components/schemas/SeriesEvent' } },
              },
            },
            meta: {
              type: 'object',
              required: ['slug', 'days', 'count', 'generated_at'],
              properties: {
                slug: { type: 'string' },
                days: { type: 'integer' },
                count: { type: 'integer' },
                generated_at: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
        BreakoutEntry: {
          type: 'object',
          required: [
            'series_id',
            'slug',
            'title',
            'network',
            'network_group',
            'genre_group',
            'detected_date',
            'signal',
            'value',
            'baseline_mean',
            'baseline_std',
            'pct_over_baseline',
            'reason',
          ],
          properties: {
            series_id: { type: 'string', format: 'uuid' },
            slug: { type: 'string' },
            title: { type: 'string' },
            network: { type: 'string' },
            network_group: { type: 'string' },
            genre_group: { type: 'string' },
            detected_date: { type: 'string', format: 'date' },
            signal: { type: 'string' },
            value: { type: 'integer' },
            baseline_mean: { type: 'number' },
            baseline_std: { type: 'number' },
            pct_over_baseline: { type: 'number' },
            reason: { type: 'string' },
          },
        },
        BreakoutsResponse: {
          type: 'object',
          required: ['data', 'meta'],
          properties: {
            data: { type: 'array', items: { $ref: '#/components/schemas/BreakoutEntry' } },
            meta: {
              type: 'object',
              required: ['total', 'days', 'limit', 'offset', 'filters', 'generated_at'],
              properties: {
                total: { type: 'integer' },
                days: { type: 'integer' },
                limit: { type: 'integer' },
                offset: { type: 'integer' },
                filters: {
                  type: 'object',
                  properties: {
                    signal: { type: ['string', 'null'] },
                    slug: { type: ['string', 'null'] },
                  },
                },
                generated_at: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
      },
    },
  };
}
