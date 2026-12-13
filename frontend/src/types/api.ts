/** The response envelope. Must match `backend/src/utils/responses.py`. */

export interface ApiError {
  code: string;
  message: string;
  /** Present for validation failures. */
  field?: string;
}

export interface PaginationMeta {
  current_page: number;
  total_pages: number;
  total_count: number;
  page_size: number;
  has_next: boolean;
  has_prev: boolean;
}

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

export interface PaginationParams {
  page?: number;
  limit?: number;
  /** Prefix with `-` for descending, e.g. `-created_at`. */
  sort?: string;
}

/** `VAL_*` highlights form fields; everything else is a banner. */
export const ERROR_PREFIX = {
  AUTH: 'AUTH_',
  DEVICE: 'DEVICE_',
  ALERT: 'ALERT_',
  VALIDATION: 'VAL_',
  INVITE: 'INVITE_',
  NETWORK: 'NETWORK_',
} as const;

/** Invite failures. Must match the INVITE_* codes in `backend/src/utils/constants.py`. */
export const INVITE_ERROR_CODES = {
  INVALID: 'INVITE_001',
  REQUIRED: 'INVITE_002',
  NO_NETWORK: 'INVITE_003',
  TOO_MANY: 'INVITE_004',
  NOT_FOUND: 'INVITE_005',
} as const;

/**
 * Alert failures. Must match the ALERT_* codes in
 * `backend/src/utils/constants.py` (docs/API.md). NOTIFICATIONS_OFF arrives per
 * device in a send result and is not a failure; NOT_FOUND and NOT_DELIVERED
 * answer a receipt, and the app ignores them.
 */
export const ALERT_ERROR_CODES = {
  DIFFERENT_NETWORKS: 'ALERT_001',
  NO_TARGETS: 'ALERT_002',
  PERMISSION_DENIED: 'ALERT_003',
  PUSH_FAILED: 'ALERT_004',
  GUEST_CANNOT_SEND: 'ALERT_005',
  NOTIFICATIONS_OFF: 'ALERT_006',
  NOT_FOUND: 'ALERT_007',
  NOT_DELIVERED: 'ALERT_008',
} as const;

/** Membership failures. Must match the NETWORK_* codes in `backend/src/utils/constants.py`. */
export const NETWORK_ERROR_CODES = {
  MEMBER_NOT_FOUND: 'NETWORK_001',
  /** The caller has no network yet (GET /networks/current): not a fault. */
  NO_NETWORK: 'NETWORK_002',
  /** Renaming needs the network's admin (PATCH /networks/current). */
  NOT_NETWORK_ADMIN: 'NETWORK_003',
} as const;

/**
 * Codes that end the session (D4). Not all of `AUTH_`: AUTH_004 is a 403 from
 * a valid session, and AUTH_001 is a failed sign-in. Mirrored in
 * `web/src/types/api.ts`; change both together.
 */
export const SESSION_ENDED_CODES: readonly string[] = ['AUTH_002', 'AUTH_003'];

/** The access token expired: the api-client refreshes once before giving up. */
export const SESSION_EXPIRED_CODE = 'AUTH_002';

/**
 * Whether an error ends the session. One naming a `field` is about the request
 * body, not the bearer token: a stale reset link is AUTH_003 on `token`.
 */
export function isAuthError(error: ApiError): boolean {
  return SESSION_ENDED_CODES.includes(error.code) && error.field === undefined;
}
