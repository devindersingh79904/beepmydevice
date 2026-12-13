/**
 * The API response envelope. Mirrors `frontend/src/types/api.ts` and
 * `backend/src/utils/responses.py`; change all three together.
 */

/** One entry in the `errors` array, which is always an array. */
export interface ApiError {
  /** Stable code from the shared vocabulary, e.g. `AUTH_002`. */
  code: string;
  message: string;
  /** Present for validation failures; names the offending request field. */
  field?: string;
}

/** Returned under `data.pagination` on list endpoints. */
export interface PaginationMeta {
  current_page: number;
  total_pages: number;
  total_count: number;
  page_size: number;
  has_next: boolean;
  has_prev: boolean;
}

/** The payload is at `response.data.content`, never `response.data`. */
export interface ApiData<T> {
  content: T;
  pagination?: PaginationMeta;
}

export interface ApiResponse<T> {
  success: boolean;
  status_code: number;
  data: ApiData<T> | null;
  errors: ApiError[];
  correlation_id: string;
  timestamp: string;
  message?: string;
}

export interface Paged<T> {
  items: T[];
  pagination: PaginationMeta | null;
}

/** Error code prefixes the UI branches on. Ending the session is decided by {@link isAuthError}. */
export const ERROR_PREFIX = {
  AUTH: 'AUTH_',
  DEVICE: 'DEVICE_',
  ALERT: 'ALERT_',
  VALIDATION: 'VAL_',
  INVITE: 'INVITE_',
  NETWORK: 'NETWORK_',
} as const;

/**
 * The codes that mean this token will never work again. Not the whole `AUTH_`
 * prefix: AUTH_004 is a 403 from a valid session, AUTH_001 a failed sign-in.
 * Mirrored, with {@link isAuthError}, in `frontend/src/types/api.ts` (D4).
 */
export const SESSION_ENDED_CODES: readonly string[] = ['AUTH_002', 'AUTH_003'];

/** The access token expired: the api-client refreshes once before giving up. */
export const SESSION_EXPIRED_CODE = 'AUTH_002';

/**
 * GET /networks/current found no network for the caller (`ErrorCode.NO_NETWORK`
 * in the backend). Only this code: NETWORK_001 and any later NETWORK_* mean
 * something else and are reported.
 */
export const NO_NETWORK_CODE = 'NETWORK_002';

/**
 * An error naming a `field` is about the request body, not the bearer token:
 * a stale password-reset link is AUTH_003 on `token`, and must not sign out
 * whoever happens to open it.
 */
export function isAuthError(error: ApiError): boolean {
  return SESSION_ENDED_CODES.includes(error.code) && error.field === undefined;
}

export function isValidationError(error: ApiError): boolean {
  return error.code.startsWith(ERROR_PREFIX.VALIDATION);
}
