/**
 * A fake backend behind the real axios instance, so the interceptors (bearer
 * token, session ending on AUTH_002/003) run exactly as in production.
 */

import {AxiosError} from 'axios';
import type {AxiosResponse, InternalAxiosRequestConfig} from 'axios';

import type {ApiError, PaginationMeta} from '@/types/api';
import {apiClient} from '@/utils/api-client';

export interface Reply {
  status: number;
  content?: unknown;
  errors?: ApiError[];
  /** Sent as `data.pagination`, for a paged list. */
  pagination?: PaginationMeta;
}

export interface Request {
  method: string;
  url: string;
  body: unknown;
  /** The query string's values, e.g. `page` and `limit`; absent when there are none. */
  params?: Record<string, unknown>;
}

/** Routes every request through `handler`; returns the log of requests made. */
export function serveApi(handler: (request: Request) => Reply): Request[] {
  const requests: Request[] = [];

  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const request: Request = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      ...(config.params === undefined ? {} : {params: config.params as Record<string, unknown>}),
    };
    requests.push(request);

    const reply = handler(request);
    const failed = reply.status >= 400;
    const response: AxiosResponse = {
      data: {
        success: !failed,
        status_code: reply.status,
        data: failed ? null : {content: reply.content ?? {}, pagination: reply.pagination},
        errors: reply.errors ?? [],
        correlation_id: 'test',
        timestamp: '2026-12-05T00:00:00Z',
      },
      status: reply.status,
      statusText: '',
      headers: {},
      config,
    };

    if (failed) {
      throw new AxiosError('request failed', 'ERR_BAD_REQUEST', config, null, response);
    }
    return response;
  };

  return requests;
}
