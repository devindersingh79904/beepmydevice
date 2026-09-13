/** The public privacy policy page. Content lives in `PolicyDocument`, shared with Settings. */

import type {ReactElement} from 'react';

import {
  PolicyContents,
  PolicyDates,
  PolicySections,
} from '@/components/PolicyDocument';

export function PrivacyPage(): ReactElement {
  return (
    <article className="legal">
      <header className="legal-head">
        <p className="card-kicker">Legal</p>
        <h1>Privacy policy</h1>
        <p className="legal-lead">
          BeepMyDevice rings the devices on one home network, whoever they are
          signed in to. This document says what that needs to know about you,
          what it does with it, and what it will not do.
        </p>
        <PolicyDates />
      </header>

      <PolicyContents />
      <PolicySections />
    </article>
  );
}
