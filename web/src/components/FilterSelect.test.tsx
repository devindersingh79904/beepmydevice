/** QUAL-027: a filter select hands back one of its own typed values. */

import {fireEvent, render, screen} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {FilterSelect, optionsFrom} from '@/components/FilterSelect';
import {DELIVERY_STATUS_LABEL} from '@/constants/strings';

describe('FilterSelect', () => {
  it('builds its options from a label map, in the order given', () => {
    expect(optionsFrom(DELIVERY_STATUS_LABEL, ['FAILED', 'SENT'])).toEqual([
      {value: 'FAILED', label: DELIVERY_STATUS_LABEL.FAILED},
      {value: 'SENT', label: DELIVERY_STATUS_LABEL.SENT},
    ]);
  });

  it('is labelled, and reports the chosen option value', () => {
    const onChange = vi.fn();
    render(
      <FilterSelect
        id="pick"
        label="Pick one"
        value="a"
        options={[
          {value: 'a', label: 'Apple'},
          {value: 'b', label: 'Banana'},
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Pick one'), {target: {value: 'b'}});

    expect(onChange).toHaveBeenCalledWith('b');
  });
});
