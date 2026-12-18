import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  API_ENDPOINT_DOCS,
  DEFAULT_RATE_LIMIT_RPM,
  buildOpenApiSpec,
  type ApiEndpointDoc,
} from '../../functions/_shared/openapi';
import { useAuth } from '../lib/auth';
import {
  MAX_ACTIVE_API_KEYS,
  buildCurlSnippet,
  buildEndpointPath,
  createUserApiKey,
  fetchUserApiKeys,
  revokeUserApiKey,
  type ApiKeyRecord,
  type CreatedApiKey,
} from '../lib/developerApi';
import { isSupabaseConfigured } from '../lib/supabase';

interface DeveloperPortalViewProps {
  onOpenAuth?: () => void;
}

interface ExplorerResponseState {
  status: number;
  statusText: string;
  durationMs: number;
  cacheStatus: string | null;
  rateLimitLimit: string | null;
  rateLimitRemaining: string | null;
  rateLimitReset: string | null;
  bodyText: string;
  isHtmlFallback: boolean;
}

function getDefaultParamValues(doc: ApiEndpointDoc): Record<string, string> {
  const values: Record<string, string> = {};
  for (const param of doc.parameters) {
    values[param.name] = param.defaultValue ?? '';
  }
  return values;
}

function formatDateBadge(value: string | null): string {
  if (!value) return 'Never';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().slice(0, 10);
}

function copyText(text: string): Promise<boolean> {
  if (!navigator?.clipboard?.writeText) return Promise.resolve(false);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

export function DeveloperPortalView({ onOpenAuth }: DeveloperPortalViewProps) {
  const { user } = useAuth();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tv-arena.pages.dev';

  // API key state
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [keysLoading, setKeysLoading] = useState(false);
  const [keysError, setKeysError] = useState<string | null>(null);
  const [keyName, setKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<CreatedApiKey | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Explorer state (API key kept strictly in memory, never persisted)
  const [selectedEndpointId, setSelectedEndpointId] = useState<ApiEndpointDoc['id']>('leaderboard');
  const [paramValues, setParamValues] = useState<Record<string, string>>(() =>
    getDefaultParamValues(API_ENDPOINT_DOCS[0]),
  );
  const [explorerApiKey, setExplorerApiKey] = useState('');
  const [revealExplorerKey, setRevealExplorerKey] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [sending, setSending] = useState(false);
  const [explorerError, setExplorerError] = useState<string | null>(null);
  const [explorerResponse, setExplorerResponse] = useState<ExplorerResponseState | null>(null);
  const [showOpenApiPreview, setShowOpenApiPreview] = useState(false);

  useEffect(() => {
    document.title = 'Developer API Portal — TV Arena';
  }, []);

  const loadKeys = useCallback(async () => {
    if (!isSupabaseConfigured || !user?.id) {
      setKeys([]);
      setKeysLoading(false);
      return;
    }
    setKeysLoading(true);
    setKeysError(null);
    try {
      const list = await fetchUserApiKeys(user.id);
      setKeys(list);
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Could not load API keys.');
    } finally {
      setKeysLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const selectedDoc = useMemo(
    () => API_ENDPOINT_DOCS.find((doc) => doc.id === selectedEndpointId) ?? API_ENDPOINT_DOCS[0],
    [selectedEndpointId],
  );

  const handleSelectEndpoint = (id: ApiEndpointDoc['id']) => {
    const nextDoc = API_ENDPOINT_DOCS.find((doc) => doc.id === id) ?? API_ENDPOINT_DOCS[0];
    setSelectedEndpointId(id);
    setParamValues(getDefaultParamValues(nextDoc));
    setExplorerResponse(null);
    setExplorerError(null);
  };

  const requestPath = useMemo(
    () => buildEndpointPath(selectedDoc, paramValues),
    [selectedDoc, paramValues],
  );

  const curlCommand = useMemo(
    () =>
      buildCurlSnippet(
        origin,
        requestPath,
        selectedDoc.authRequired,
        revealExplorerKey ? explorerApiKey : undefined,
      ),
    [origin, requestPath, selectedDoc.authRequired, revealExplorerKey, explorerApiKey],
  );

  const openApiJson = useMemo(() => JSON.stringify(buildOpenApiSpec(origin), null, 2), [origin]);

  const activeKeysCount = keys.filter((k) => !k.revoked_at).length;

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isSupabaseConfigured) return;
    setCreatingKey(true);
    setKeysError(null);
    setCopiedSecret(false);
    try {
      const created = await createUserApiKey(keyName);
      setNewSecret(created);
      setKeyName('');
      await loadKeys();
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Failed to generate API key.');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setRevokingId(keyId);
    setKeysError(null);
    try {
      await revokeUserApiKey(keyId);
      await loadKeys();
    } catch (err) {
      setKeysError(err instanceof Error ? err.message : 'Failed to revoke API key.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleCopySecret = async () => {
    if (!newSecret) return;
    const ok = await copyText(newSecret.key);
    setCopiedSecret(ok);
  };

  const handleUseInExplorer = () => {
    if (!newSecret) return;
    setExplorerApiKey(newSecret.key);
    const explorerEl = document.getElementById('endpoint-explorer');
    if (typeof explorerEl?.scrollIntoView === 'function') {
      explorerEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSendExplorerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setExplorerError(null);
    const start = performance.now();
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (selectedDoc.authRequired && explorerApiKey.trim()) {
        headers['X-API-Key'] = explorerApiKey.trim();
      }
      const res = await fetch(requestPath, { method: 'GET', headers, cache: 'no-store' });
      const durationMs = Math.round(performance.now() - start);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      const isHtmlFallback =
        !contentType.includes('application/json') && /^\s*<!doctype|^\s*<html/i.test(rawText);

      let formattedBody = rawText;
      if (!isHtmlFallback) {
        try {
          formattedBody = JSON.stringify(JSON.parse(rawText), null, 2);
        } catch {
          // Keep raw response if non-JSON
        }
      }

      setExplorerResponse({
        status: res.status,
        statusText: res.statusText,
        durationMs,
        cacheStatus: res.headers.get('x-cache'),
        rateLimitLimit: res.headers.get('x-ratelimit-limit'),
        rateLimitRemaining: res.headers.get('x-ratelimit-remaining'),
        rateLimitReset: res.headers.get('x-ratelimit-reset'),
        bodyText: formattedBody,
        isHtmlFallback,
      });
    } catch (err) {
      setExplorerError(err instanceof Error ? err.message : 'Network error sending request.');
    } finally {
      setSending(false);
    }
  };

  return (
    <main className="w-full max-w-4xl mx-auto space-y-8 pb-10 text-left min-w-0">
      {/* Hero Header */}
      <header className="rounded-[28px] bg-white/95 border border-arena-border p-6 sm:p-8 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="inline-block text-[11px] uppercase tracking-[0.18em] font-semibold text-arena-terracotta mb-2">
              Public REST API · v1
            </span>
            <h1 className="font-serif text-3xl sm:text-4xl font-medium text-arena-charcoal tracking-tight">
              Developer API Portal
            </h1>
            <p className="mt-2 text-sm text-stone-700 leading-relaxed">
              Programmatic access to TV Arena&apos;s rolling 7-day leaderboard rankings, daily
              show telemetry, and breakout anomaly feeds over cached, rate-limited JSON endpoints.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/v1/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-arena-terracotta text-white text-xs font-semibold hover:bg-arena-terracottaHover transition-colors"
            >
              OpenAPI 3.1 JSON
            </a>
            <button
              type="button"
              onClick={() => setShowOpenApiPreview((prev) => !prev)}
              className="px-4 py-2 rounded-full bg-white border border-stone-200 text-stone-800 text-xs font-semibold hover:bg-stone-50 transition-colors cursor-pointer"
            >
              {showOpenApiPreview ? 'Hide Schema' : 'Preview OpenAPI Spec'}
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 font-tabular">
          <div className="rounded-2xl bg-[#FAF7F2] border border-stone-200/70 p-4">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-stone-600 block">
              Base URL
            </span>
            <code className="mt-1 block text-xs font-mono text-arena-charcoal break-all">
              {origin}/v1
            </code>
          </div>
          <div className="rounded-2xl bg-[#FAF7F2] border border-stone-200/70 p-4">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-stone-600 block">
              Authentication
            </span>
            <code className="mt-1 block text-xs font-mono text-arena-charcoal">
              X-API-Key / Bearer
            </code>
          </div>
          <div className="rounded-2xl bg-[#FAF7F2] border border-stone-200/70 p-4">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-stone-600 block">
              Rate Limit &amp; Edge Cache
            </span>
            <span className="mt-1 block text-sm font-semibold text-arena-charcoal">
              {DEFAULT_RATE_LIMIT_RPM} req/min · 60s TTL
            </span>
          </div>
        </div>

        {showOpenApiPreview && (
          <div className="mt-5 rounded-2xl border border-stone-200 bg-[#211E1C] p-4 min-w-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-mono text-stone-300">/v1/openapi.json</span>
              <button
                type="button"
                onClick={() => void copyText(openApiJson)}
                className="text-xs font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                Copy OpenAPI JSON
              </button>
            </div>
            <pre className="max-h-72 overflow-auto text-[11px] font-mono text-stone-200 leading-relaxed">
              {openApiJson}
            </pre>
          </div>
        )}
      </header>

      {/* Section 1: API Key Management */}
      <section
        aria-labelledby="api-keys-heading"
        className="rounded-[28px] bg-white/95 border border-arena-border p-6 sm:p-8 shadow-soft-card"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-stone-100">
          <div>
            <h2 id="api-keys-heading" className="font-serif text-2xl font-medium text-arena-charcoal">
              API Keys
            </h2>
            <p className="mt-1 text-xs text-stone-600">
              Keys are SHA-256 hashed at rest in Supabase. Full tokens are shown only once at creation.
            </p>
          </div>
          {user && isSupabaseConfigured && (
            <span className="text-xs font-semibold font-tabular text-stone-600">
              {activeKeysCount} / {MAX_ACTIVE_API_KEYS} active
            </span>
          )}
        </div>

        {!isSupabaseConfigured ? (
          <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <p className="font-semibold">Supabase is not configured in this environment.</p>
            <p className="mt-1">
              Set <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> to generate and manage API keys.
            </p>
          </div>
        ) : !user ? (
          <div className="mt-5 rounded-2xl border border-stone-200 bg-[#FAF7F2] p-6 text-center">
            <h3 className="font-serif text-xl text-arena-charcoal">Sign in to generate API keys</h3>
            <p className="mt-1.5 text-xs sm:text-sm text-stone-600 max-w-md mx-auto">
              Authenticated accounts can create up to {MAX_ACTIVE_API_KEYS} personal API keys with{' '}
              {DEFAULT_RATE_LIMIT_RPM} requests/minute per key.
            </p>
            {onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="mt-4 px-5 py-2 rounded-full bg-arena-terracotta text-white text-xs font-semibold hover:bg-arena-terracottaHover transition-colors cursor-pointer"
              >
                Sign in to Continue
              </button>
            )}
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <form onSubmit={handleCreateKey} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
              <div className="flex-1 min-w-0">
                <label
                  htmlFor="api-key-name"
                  className="block text-xs font-semibold text-stone-700 mb-1"
                >
                  Key Label
                </label>
                <input
                  id="api-key-name"
                  type="text"
                  maxLength={64}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="e.g., Research Notebook or Newsroom Cron"
                  disabled={creatingKey || activeKeysCount >= MAX_ACTIVE_API_KEYS}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-arena-charcoal focus:border-arena-terracotta focus:outline-none focus:ring-2 focus:ring-arena-terracotta/20 disabled:bg-stone-100"
                />
              </div>
              <button
                type="submit"
                disabled={creatingKey || !keyName.trim() || activeKeysCount >= MAX_ACTIVE_API_KEYS}
                className="px-5 py-2.5 rounded-xl bg-arena-terracotta text-white text-xs font-semibold hover:bg-arena-terracottaHover disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {creatingKey ? 'Generating…' : 'Generate API Key'}
              </button>
            </form>

            {keysError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                {keysError}
              </p>
            )}

            {newSecret && (
              <div
                role="status"
                className="rounded-2xl border border-emerald-300 bg-emerald-50/80 p-4 space-y-3 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-900">
                    New Key Created: {newSecret.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNewSecret(null)}
                    className="text-xs font-semibold text-emerald-900 underline cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <p className="text-xs text-emerald-900">
                  Copy this key now. We store only its SHA-256 digest and cannot display it again.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="flex-1 min-w-0 break-all rounded-lg bg-white border border-emerald-200 px-3 py-2 text-xs font-mono text-stone-900">
                    {newSecret.key}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopySecret()}
                    className="px-3.5 py-2 rounded-lg bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 cursor-pointer"
                  >
                    {copiedSecret ? 'Copied!' : 'Copy Key'}
                  </button>
                  <button
                    type="button"
                    onClick={handleUseInExplorer}
                    className="px-3.5 py-2 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold hover:bg-emerald-100 cursor-pointer"
                  >
                    Use in Explorer
                  </button>
                </div>
              </div>
            )}

            {keysLoading ? (
              <p role="status" className="text-xs text-stone-600">
                Loading your API keys…
              </p>
            ) : keys.length === 0 ? (
              <p className="text-xs text-stone-600">
                No API keys yet. Create one above to authenticate requests to <code className="font-mono">/v1/*</code>.
              </p>
            ) : (
              <ul className="divide-y divide-stone-100 border border-stone-200 rounded-2xl overflow-hidden">
                {keys.map((item) => {
                  const isRevoked = Boolean(item.revoked_at);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-white"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-arena-charcoal truncate">
                            {item.name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              isRevoked
                                ? 'bg-stone-100 text-stone-600 border-stone-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {isRevoked ? 'Revoked' : 'Active'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600 font-tabular">
                          <code className="font-mono text-stone-800">{item.key_prefix}••••</code>
                          <span>{item.rate_limit_rpm} req/min</span>
                          <span>Created {formatDateBadge(item.created_at)}</span>
                          <span>Last used: {formatDateBadge(item.last_used_at)}</span>
                        </div>
                      </div>
                      {!isRevoked && (
                        <button
                          type="button"
                          disabled={revokingId === item.id}
                          onClick={() => void handleRevokeKey(item.id)}
                          aria-label={`Revoke ${item.name}`}
                          className="self-start sm:self-center px-3.5 py-1.5 rounded-full border border-rose-200 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                        >
                          {revokingId === item.id ? 'Revoking…' : 'Revoke'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Section 2: Interactive Endpoint Explorer */}
      <section
        id="endpoint-explorer"
        aria-labelledby="explorer-heading"
        className="rounded-[28px] bg-white/95 border border-arena-border p-6 sm:p-8 shadow-soft-card space-y-5 min-w-0"
      >
        <div className="pb-4 border-b border-stone-100">
          <h2 id="explorer-heading" className="font-serif text-2xl font-medium text-arena-charcoal">
            Interactive Endpoint Explorer
          </h2>
          <p className="mt-1 text-xs text-stone-600">
            Execute live <code className="font-mono">GET</code> requests against the versioned API and inspect rate-limit and cache headers.
          </p>
        </div>

        <form onSubmit={handleSendExplorerRequest} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="explorer-endpoint" className="block text-xs font-semibold text-stone-700 mb-1">
                Endpoint
              </label>
              <select
                id="explorer-endpoint"
                value={selectedEndpointId}
                onChange={(e) => handleSelectEndpoint(e.target.value as ApiEndpointDoc['id'])}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-mono text-arena-charcoal focus:border-arena-terracotta focus:outline-none"
              >
                {API_ENDPOINT_DOCS.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.method} {doc.path}
                  </option>
                ))}
              </select>
            </div>

            {selectedDoc.authRequired && (
              <div>
                <label htmlFor="explorer-api-key" className="block text-xs font-semibold text-stone-700 mb-1">
                  API Key (<code className="font-mono">X-API-Key</code>)
                </label>
                <div className="flex gap-2">
                  <input
                    id="explorer-api-key"
                    type={revealExplorerKey ? 'text' : 'password'}
                    value={explorerApiKey}
                    onChange={(e) => setExplorerApiKey(e.target.value)}
                    placeholder="tva_live_..."
                    autoComplete="off"
                    className="flex-1 min-w-0 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-mono text-arena-charcoal focus:border-arena-terracotta focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setRevealExplorerKey((prev) => !prev)}
                    className="px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                  >
                    {revealExplorerKey ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {selectedDoc.parameters.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {selectedDoc.parameters.map((param) => {
                const inputId = `explorer-param-${param.name}`;
                return (
                  <div key={param.name}>
                    <label htmlFor={inputId} className="block text-xs font-semibold text-stone-700 mb-1">
                      <code className="font-mono">{param.name}</code>{' '}
                      <span className="font-normal text-stone-600">
                        ({param.in}{param.required ? ', required' : ''})
                      </span>
                    </label>
                    {param.enumValues ? (
                      <select
                        id={inputId}
                        value={paramValues[param.name] ?? param.defaultValue ?? ''}
                        onChange={(e) =>
                          setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                        }
                        className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-mono text-arena-charcoal focus:border-arena-terracotta focus:outline-none"
                      >
                        {param.enumValues.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={inputId}
                        type={param.type === 'integer' ? 'number' : 'text'}
                        min={param.min}
                        max={param.max}
                        value={paramValues[param.name] ?? ''}
                        placeholder={param.placeholder || param.defaultValue || ''}
                        onChange={(e) =>
                          setParamValues((prev) => ({ ...prev, [param.name]: e.target.value }))
                        }
                        className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-mono text-arena-charcoal focus:border-arena-terracotta focus:outline-none"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-2xl bg-[#211E1C] p-4 space-y-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="text-xs font-mono text-amber-200 break-all">GET {requestPath}</code>
              <button
                type="button"
                onClick={() => void copyText(curlCommand).then((ok) => setCopiedCurl(ok))}
                className="text-xs font-semibold text-stone-200 hover:text-white underline cursor-pointer"
              >
                {copiedCurl ? 'Copied curl!' : 'Copy curl'}
              </button>
            </div>
            <pre className="overflow-x-auto text-[11px] font-mono text-stone-200">{curlCommand}</pre>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={sending}
              className="px-5 py-2.5 rounded-full bg-arena-terracotta text-white text-xs font-semibold hover:bg-arena-terracottaHover disabled:opacity-50 transition-colors cursor-pointer"
            >
              {sending ? 'Sending Request…' : 'Send Request'}
            </button>
            {selectedDoc.authRequired && !explorerApiKey.trim() && (
              <span className="text-xs text-stone-600">
                No key entered — sending now lets you verify the <code className="font-mono">401</code> challenge response.
              </span>
            )}
          </div>
        </form>

        {explorerError && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {explorerError}
          </p>
        )}

        {explorerResponse && (
          <div className="rounded-2xl border border-stone-200 bg-[#FAF7F2] p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-tabular">
              <span
                className={`px-2.5 py-1 rounded-full font-semibold border ${
                  explorerResponse.status >= 200 && explorerResponse.status < 300
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                HTTP {explorerResponse.status} {explorerResponse.statusText}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white border border-stone-200 text-stone-700">
                {explorerResponse.durationMs} ms
              </span>
              {explorerResponse.cacheStatus && (
                <span className="px-2.5 py-1 rounded-full bg-white border border-stone-200 text-stone-700">
                  X-Cache: {explorerResponse.cacheStatus}
                </span>
              )}
              {explorerResponse.rateLimitLimit && (
                <span className="px-2.5 py-1 rounded-full bg-white border border-stone-200 text-stone-700">
                  Rate Limit: {explorerResponse.rateLimitRemaining ?? '—'} / {explorerResponse.rateLimitLimit}
                </span>
              )}
            </div>

            {explorerResponse.isHtmlFallback ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                <p className="font-semibold">Local Vite dev server returned HTML instead of JSON.</p>
                <p className="mt-1">
                  Edge endpoints live in Cloudflare Pages Functions. Run locally with{' '}
                  <code className="font-mono">npm run build &amp;&amp; npx wrangler pages dev dist --kv API_RATE_LIMIT_KV</code>.
                </p>
              </div>
            ) : (
              <pre className="max-h-96 overflow-auto rounded-xl bg-[#211E1C] p-4 text-[11px] font-mono text-stone-100 leading-relaxed">
                {explorerResponse.bodyText}
              </pre>
            )}
          </div>
        )}
      </section>

      {/* Section 3: Endpoint Reference */}
      <section aria-labelledby="reference-heading" className="space-y-4 min-w-0">
        <div>
          <h2 id="reference-heading" className="font-serif text-2xl font-medium text-arena-charcoal">
            Endpoint Reference
          </h2>
          <p className="mt-1 text-xs text-stone-600">
            All responses include standard <code className="font-mono">X-RateLimit-Limit</code>,{' '}
            <code className="font-mono">X-RateLimit-Remaining</code>, and{' '}
            <code className="font-mono">X-RateLimit-Reset</code> headers. Exceeding the limit returns{' '}
            <code className="font-mono">429</code> with <code className="font-mono">Retry-After</code>.
          </p>
        </div>

        {API_ENDPOINT_DOCS.map((doc) => (
          <article
            key={doc.id}
            className="rounded-[24px] bg-white/95 border border-arena-border p-5 sm:p-6 shadow-soft-card space-y-4 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span className="px-2.5 py-1 rounded-lg bg-arena-terracotta text-white text-[11px] font-bold tracking-wider">
                  {doc.method}
                </span>
                <code className="font-mono text-sm font-semibold text-arena-charcoal break-all">
                  {doc.path}
                </code>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-semibold">
                <span className="px-2.5 py-0.5 rounded-full bg-stone-100 text-stone-700">
                  {doc.authRequired ? 'API Key Required' : 'Public'}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-stone-100 text-stone-700">
                  Cache {doc.cacheTtlSeconds}s
                </span>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-arena-charcoal">{doc.summary}</h3>
              <p className="mt-1 text-xs text-stone-600 leading-relaxed">{doc.description}</p>
            </div>

            {doc.parameters.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-stone-200 text-stone-600">
                      <th className="py-2 pr-4 font-semibold">Parameter</th>
                      <th className="py-2 pr-4 font-semibold">Location</th>
                      <th className="py-2 pr-4 font-semibold">Type</th>
                      <th className="py-2 font-semibold">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {doc.parameters.map((param) => (
                      <tr key={param.name}>
                        <td className="py-2 pr-4 font-mono font-semibold text-arena-charcoal whitespace-nowrap">
                          {param.name}
                        </td>
                        <td className="py-2 pr-4 text-stone-700 whitespace-nowrap">{param.in}</td>
                        <td className="py-2 pr-4 font-mono text-stone-700 whitespace-nowrap">
                          {param.type}
                          {param.defaultValue !== undefined ? ` = ${param.defaultValue}` : ''}
                        </td>
                        <td className="py-2 text-stone-700">{param.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <details className="rounded-xl border border-stone-200 bg-[#FAF7F2] p-3">
              <summary className="text-xs font-semibold text-arena-charcoal cursor-pointer">
                Example 200 JSON Response
              </summary>
              <pre className="mt-2 overflow-x-auto text-[11px] font-mono text-stone-800 leading-relaxed">
                {JSON.stringify(doc.exampleResponse, null, 2)}
              </pre>
            </details>
          </article>
        ))}
      </section>
    </main>
  );
}
