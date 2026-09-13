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
} as const;

/**
 * Codes that end the session. Not all of `AUTH_`: AUTH_004 is a 403 from a
 * valid session, and AUTH_001 is a failed sign-in.
 */
export const SESSION_ENDED_CODES: readonly string[] = ['AUTH_002', 'AUTH_003'];
