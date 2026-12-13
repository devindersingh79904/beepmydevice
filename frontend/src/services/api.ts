/** Unwraps the response envelope; failures are thrown as ApiError[]. */

import type {
  ApiData,
  ApiError,
  PaginationMeta,
  PaginationParams,
} from '@/types/api';
import {apiClient} from '@utils/api-client';

export async function get<T>(path: string): Promise<T> {
  const response = await apiClient.get<ApiData<T>>(path);
  return response.data.content;
}

export async function getPaginated<T>(
  path: string,
  params?: PaginationParams,
): Promise<{items: T[]; pagination: PaginationMeta}> {
  const response = await apiClient.get<ApiData<T[]>>(path, {params});
  // Keeps a malformed response from crashing a screen mid-render.
  const items = Array.isArray(response.data.content)
    ? response.data.content
    : [];
  return {
    items,
    pagination: response.data.pagination ?? {
      current_page: 1,
      total_pages: 1,
      total_count: items.length,
      page_size: items.length,
      has_next: false,
      has_prev: false,
    },
  };
}

export async function post<TRequest, TResponse>(
  path: string,
  body: TRequest,
): Promise<TResponse> {
  const response = await apiClient.post<ApiData<TResponse>>(path, body);
  return response.data.content;
}

export async function put<TRequest, TResponse>(
  path: string,
  body: TRequest,
): Promise<TResponse> {
  const response = await apiClient.put<ApiData<TResponse>>(path, body);
  return response.data.content;
}

export async function patch<TRequest, TResponse>(
  path: string,
  body: TRequest,
): Promise<TResponse> {
  const response = await apiClient.patch<ApiData<TResponse>>(path, body);
  return response.data.content;
}

/** A body only where the endpoint needs one, e.g. a password re-check. */
export async function remove<TRequest>(
  path: string,
  body?: TRequest,
): Promise<void> {
  await apiClient.delete(path, body === undefined ? undefined : {data: body});
}

export function isApiErrorArray(value: unknown): value is ApiError[] {
  return (
    Array.isArray(value) &&
    value.every(
      item =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ApiError).code === 'string' &&
        typeof (item as ApiError).message === 'string',
    )
  );
}
