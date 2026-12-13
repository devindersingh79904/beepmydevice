/** Ignoring a discovered device: optimistic, refetched on refusal, and never rejects. */

import {act, renderHook, waitFor} from '@testing-library/react';
import {describe, expect, it} from 'vitest';

import {useDiscovered} from '@/hooks/useDiscovered';
import type {Reply} from '@/test/api';
import {serveApi} from '@/test/api';
import type {ApiError} from '@/types/api';
import {API_ROUTES} from '@/utils/constants';

const TV = {
  discovered_id: 'discovered-1',
  name: 'Living room TV',
  ip_address: '192.168.1.20',
  mac_address: null,
  device_kind: 'tv',
  discovery_method: 'mdns',
  last_seen: '2026-12-05T12:00:00Z',
};

const REFUSED: ApiError = {code: 'DEVICE_001', message: 'Device not found'};
const UNAVAILABLE: ApiError = {code: 'SYS_001', message: 'Service unavailable'};

/** Lists `TV` until `listFails` is set; every ignore is refused. */
function serve(state: {listFails: boolean}): void {
  serveApi((request): Reply => {
    if (request.method === 'DELETE') {
      return {status: 404, errors: [REFUSED]};
    }
    if (request.url === API_ROUTES.DEVICE_DISCOVERED && state.listFails) {
      return {status: 503, errors: [UNAVAILABLE]};
    }
    return {status: 200, content: [TV]};
  });
}

describe('useDiscovered ignore', () => {
  it('restores the row from a refetch when the server refuses', async () => {
    serve({listFails: false});
    const {result} = renderHook(() => useDiscovered());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.ignore(TV.discovered_id);
    });

    expect(result.current.discovered).toHaveLength(1);
    expect(result.current.errors).toEqual([REFUSED]);
  });

  it('shows both errors and restores the row when the refetch also fails', async () => {
    const state = {listFails: false};
    serve(state);
    const {result} = renderHook(() => useDiscovered());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    state.listFails = true;

    await act(async () => {
      await expect(result.current.ignore(TV.discovered_id)).resolves.toBeUndefined();
    });

    expect(result.current.discovered).toEqual([TV]);
    expect(result.current.errors).toEqual([REFUSED, UNAVAILABLE]);
  });

  it('puts back only the row that failed when another ignore succeeded meanwhile', async () => {
    const printer = {...TV, discovered_id: 'discovered-2', name: 'Printer'};
    const speaker = {...TV, discovered_id: 'discovered-3', name: 'Speaker'};
    const state = {listFails: false};
    serveApi((request): Reply => {
      if (request.method === 'DELETE') {
        // The printer is refused; the speaker is ignored.
        return request.url.endsWith(printer.discovered_id)
          ? {status: 404, errors: [REFUSED]}
          : {status: 200, content: {}};
      }
      if (state.listFails) {
        return {status: 503, errors: [UNAVAILABLE]};
      }
      return {status: 200, content: [TV, printer, speaker]};
    });
    const {result} = renderHook(() => useDiscovered());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    state.listFails = true;

    await act(async () => {
      await Promise.all([
        result.current.ignore(printer.discovered_id),
        result.current.ignore(speaker.discovered_id),
      ]);
    });

    // The printer returns to its old place; the speaker stays gone.
    expect(result.current.discovered).toEqual([TV, printer]);
    expect(result.current.errors).toEqual([REFUSED, UNAVAILABLE]);
  });

  it('puts a failed row back ahead of the rows that still follow it', async () => {
    const printer = {...TV, discovered_id: 'discovered-2', name: 'Printer'};
    const state = {listFails: false};
    serveApi((request): Reply => {
      if (request.method === 'DELETE') {
        return {status: 404, errors: [REFUSED]};
      }
      if (state.listFails) {
        return {status: 503, errors: [UNAVAILABLE]};
      }
      return {status: 200, content: [TV, printer]};
    });
    const {result} = renderHook(() => useDiscovered());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    state.listFails = true;

    await act(async () => {
      await result.current.ignore(TV.discovered_id);
    });

    // The first row returns to index 0, not to the end of the list.
    expect(result.current.discovered).toEqual([TV, printer]);
    expect(result.current.errors).toEqual([REFUSED, UNAVAILABLE]);
  });
});
