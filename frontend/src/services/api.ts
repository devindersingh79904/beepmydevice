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
  return {
    items: response.data.content,
    // Keeps a malformed response from crashing a screen mid-render.
    pagination: response.data.pagination ?? {
      current_page: 1,
      total_pages: 1,
      total_count: response.data.content.length,
      page_size: response.data.content.length,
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

export async function remove(path: string): Promise<void> {
  await apiClient.delete(path);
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
