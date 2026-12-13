/** The pieces every signed-out card shares: the brand mark and the title block. */

import type {ReactElement} from 'react';

import {BrandMark} from '@/components/Icon';
import {COMMON_STRINGS} from '@/constants/strings';
import {AUTH_MARK_SIZE} from '@/utils/constants';

/** The mark, with the product name beside it when `named`. */
export function AuthBrand({named = false}: {named?: boolean}): ReactElement {
  return (
    <div className="auth-brand">
      <span className="auth-mark">
        <BrandMark size={AUTH_MARK_SIZE} />
      </span>
      {named && <span className="brand-name auth-brand-name">{COMMON_STRINGS.APP_NAME}</span>}
    </div>
  );
}

/** The card's heading, with its subtitle under it when there is one. */
export function AuthHeading({title, subtitle}: {title: string; subtitle?: string}): ReactElement {
  return (
    <>
      <h1 className="auth-title">{title}</h1>
      {subtitle !== undefined && <p className="text-muted auth-subtitle">{subtitle}</p>}
    </>
  );
}
