/** Previous / Next under a paged list, with where the reader is. */

import type {ReactElement} from 'react';

import {Button} from '@/components/primitives';
import {COMMON_STRINGS} from '@/constants/strings';
import type {PaginationMeta} from '@/types/api';

interface PagerProps {
  pagination: PaginationMeta | null;
  page: number;
  onPage: (page: number) => void;
  /** Said after "Page 2 of 5", e.g. that filters apply to this page only. */
  note?: string;
}

/** Nothing for a single page. */
export function Pager({pagination, page, onPage, note}: PagerProps): ReactElement | null {
  if (pagination === null || pagination.total_pages <= 1) {
    return null;
  }

  return (
    <div className="pager">
      <span className="row-sub">
        {COMMON_STRINGS.pageOf(pagination.current_page, pagination.total_pages)}
        {note}
      </span>
      <div className="button-row">
        <Button small disabled={!pagination.has_prev} onClick={() => onPage(page - 1)}>
          {COMMON_STRINGS.PREVIOUS}
        </Button>
        <Button small disabled={!pagination.has_next} onClick={() => onPage(page + 1)}>
          {COMMON_STRINGS.NEXT}
        </Button>
      </div>
    </div>
  );
}
