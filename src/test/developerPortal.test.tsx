import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { API_ENDPOINT_DOCS } from '../../functions/_shared/openapi';
import { buildCurlSnippet, buildEndpointPath } from '../lib/developerApi';

let mockAuthUser: { id: string; email: string } | null = null;
let mockConfigured = true;
const mockRpc = vi.fn();
const mockOrder = vi.fn();
const mockEq = vi.fn(() => ({ order: mockOrder }));
const mockSelect = vi.fn(() => ({ eq: mockEq }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../lib/auth', () => ({
  useAuth: () => ({
    user: mockAuthUser,
    session: null,
    loading: false,
    passwordRecovery: false,
    signIn: vi.fn(),
    signUp: vi.fn(),
    resetPassword: vi.fn(),
    updatePassword: vi.fn(),
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock('../lib/supabase', () => ({
  get isSupabaseConfigured() {
    return mockConfigured;
  },
  get supabase() {
    return mockConfigured ? { from: mockFrom, rpc: mockRpc } : null;
  },
}));

describe('DeveloperPortalView & helpers', () => {
  beforeEach(() => {
    mockAuthUser = null;
    mockConfigured = true;
    mockRpc.mockReset();
    mockOrder.mockReset();
    mockEq.mockClear();
    mockSelect.mockClear();
    mockFrom.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds parameterized paths and curl snippets safely', () => {
    const telemetryDoc = API_ENDPOINT_DOCS.find((d) => d.id === 'telemetry')!;
    expect(buildEndpointPath(telemetryDoc, { slug: 'the bear', days: '90' })).toBe(
      '/v1/shows/the%20bear/telemetry?days=90',
    );
    expect(buildCurlSnippet('https://tv-arena.pages.dev/', '/v1/leaderboard?limit=5', true)).toBe(
      'curl -s -H "X-API-Key: YOUR_TV_ARENA_API_KEY" "https://tv-arena.pages.dev/v1/leaderboard?limit=5"',
    );
    expect(buildCurlSnippet('https://tv-arena.pages.dev', '/v1/openapi.json', false)).toBe(
      'curl -s "https://tv-arena.pages.dev/v1/openapi.json"',
    );
  });

  it('shows honest unconfigured message when Supabase is unavailable', async () => {
    mockConfigured = false;
    const { DeveloperPortalView } = await import('../components/DeveloperPortalView');

    render(
      <MemoryRouter>
        <DeveloperPortalView />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Developer API Portal', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Supabase is not configured in this environment.')).toBeInTheDocument();
    expect(screen.getByText('/v1/leaderboard')).toBeInTheDocument();
  });

  it('prompts signed-out visitors to sign in before generating API keys', async () => {
    const onOpenAuth = vi.fn();
    const { DeveloperPortalView } = await import('../components/DeveloperPortalView');

    render(
      <MemoryRouter>
        <DeveloperPortalView onOpenAuth={onOpenAuth} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Continue' }));
    expect(onOpenAuth).toHaveBeenCalledOnce();
  });

  it('creates, displays once, populates explorer, and revokes API keys for signed-in users', async () => {
    mockAuthUser = { id: 'user-1', email: 'dev@example.com' };
    const existingKeys = [
      {
        id: 'key-old',
        name: 'Existing Script',
        key_prefix: 'tva_live_old123',
        rate_limit_rpm: 60,
        last_used_at: '2026-12-16T00:00:00Z',
        revoked_at: null,
        created_at: '2026-12-01T00:00:00Z',
      },
    ];
    mockOrder
      .mockResolvedValueOnce({ data: existingKeys, error: null })
      .mockResolvedValueOnce({
        data: [
          {
            id: 'key-new',
            name: 'Notebook Sync',
            key_prefix: 'tva_live_new999',
            rate_limit_rpm: 60,
            last_used_at: null,
            revoked_at: null,
            created_at: '2026-12-17T00:00:00Z',
          },
          ...existingKeys,
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          { ...existingKeys[0], revoked_at: '2026-12-17T01:00:00Z' },
        ],
        error: null,
      });

    mockRpc
      .mockResolvedValueOnce({
        data: {
          id: 'key-new',
          name: 'Notebook Sync',
          key_prefix: 'tva_live_new999',
          key: 'tva_live_new999_secret_token_value_1234567890',
          rate_limit_rpm: 60,
          created_at: '2026-12-17T00:00:00Z',
        },
        error: null,
      })
      .mockResolvedValueOnce({ data: true, error: null });

    const { DeveloperPortalView } = await import('../components/DeveloperPortalView');

    render(
      <MemoryRouter>
        <DeveloperPortalView />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Existing Script')).toBeInTheDocument();
    expect(mockSelect).toHaveBeenCalledWith(
      'id, name, key_prefix, rate_limit_rpm, last_used_at, revoked_at, created_at',
    );

    fireEvent.change(screen.getByLabelText('Key Label'), { target: { value: 'Notebook Sync' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate API Key' }));

    expect(
      await screen.findByText('tva_live_new999_secret_token_value_1234567890'),
    ).toBeInTheDocument();
    expect(mockRpc).toHaveBeenCalledWith('create_api_key', { p_name: 'Notebook Sync' });

    fireEvent.click(screen.getByRole('button', { name: 'Use in Explorer' }));
    expect(screen.getByLabelText(/API Key/i, { selector: 'input' })).toHaveValue(
      'tva_live_new999_secret_token_value_1234567890',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Existing Script' }));
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith('revoke_api_key', { p_key_id: 'key-old' });
    });
  });

  it('executes interactive explorer requests and handles Vite HTML fallback honestly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ slug: 'severance' }], meta: { total: 1 } }), {
          status: 200,
          statusText: 'OK',
          headers: {
            'content-type': 'application/json',
            'x-cache': 'MISS',
            'x-ratelimit-limit': '60',
            'x-ratelimit-remaining': '59',
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response('<!DOCTYPE html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const { DeveloperPortalView } = await import('../components/DeveloperPortalView');

    render(
      <MemoryRouter>
        <DeveloperPortalView />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/API Key/i, { selector: 'input' }), { target: { value: 'tva_live_demo12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Request' }));

    expect(await screen.findByText('HTTP 200 OK')).toBeInTheDocument();
    expect(screen.getByText('X-Cache: MISS')).toBeInTheDocument();
    expect(screen.getByText('Rate Limit: 59 / 60')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/v1/leaderboard?sort=score&limit=50&offset=0', {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-API-Key': 'tva_live_demo12345' },
      cache: 'no-store',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Send Request' }));
    expect(
      await screen.findByText('Local Vite dev server returned HTML instead of JSON.'),
    ).toBeInTheDocument();
  });
});
