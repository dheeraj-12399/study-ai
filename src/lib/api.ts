import { auth } from './firebase';

const DEFAULT_TIMEOUT_MS = 25_000;
const AI_TIMEOUT_MS = 95_000;

export class ApiError extends Error {
  status: number;
  errorCode?: string;
  category?: string;

  constructor(message: string, status: number, errorCode?: string, category?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.category = category;
  }
}

function getRequestTimeoutMs(url: string): number {
  if (
    url.includes('/analyze') ||
    url.includes('/generate') ||
    url.includes('/tutor/ask') ||
    url.includes('/exams/create') ||
    url.includes('/submit') ||
    url.includes('/evaluate-descriptive')
  ) {
    return AI_TIMEOUT_MS;
  }
  return DEFAULT_TIMEOUT_MS;
}

export async function getAuthToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to continue.');
  }
  return user.getIdToken(forceRefresh);
}

async function performRequest(
  url: string,
  options: RequestInit,
  forceRefreshToken: boolean
): Promise<Response> {
  const token = await getAuthToken(forceRefreshToken);
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timeoutMs = getRequestTimeoutMs(url);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const externalSignal = options.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  try {
    return await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(
        'The request timed out while waiting for the server. Please try again.',
        504,
        'REQUEST_TIMEOUT',
        'timeout'
      );
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new ApiError(
        'You appear to be offline. Reconnect to the internet and retry.',
        0,
        'OFFLINE',
        'network'
      );
    }
    throw new ApiError(
      'Network error while contacting StudyAI. Please try again.',
      0,
      'NETWORK_ERROR',
      'network'
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  let response = await performRequest(url, options, false);

  if (response.status === 401 && auth.currentUser) {
    try {
      response = await performRequest(url, options, true);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(
        'Your session expired. Please sign in again.',
        401,
        'SESSION_EXPIRED',
        'invalid_session'
      );
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const responseText = await response.text();

  if (!contentType.includes('application/json')) {
    throw new ApiError(
      response.status === 401
        ? 'Authentication required. Please sign in again.'
        : `Server returned an unexpected response (HTTP ${response.status}).`,
      response.status,
      'UNEXPECTED_CONTENT_TYPE',
      response.status === 401 ? 'invalid_session' : 'server_error'
    );
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(responseText) as Record<string, unknown>;
  } catch {
    throw new ApiError('Server returned invalid JSON data.', response.status, 'INVALID_JSON');
  }

  if (!response.ok) {
    const errMsg =
      (typeof data.detail === 'string' && data.detail) ||
      (typeof data.error === 'string' && data.error) ||
      (typeof data.message === 'string' && data.message) ||
      `Request failed (HTTP ${response.status}).`;
    const errorCode = typeof data.errorCode === 'string' ? data.errorCode : undefined;
    const category = typeof data.category === 'string' ? data.category : undefined;
    throw new ApiError(errMsg, response.status, errorCode, category);
  }

  return data as T;
}
