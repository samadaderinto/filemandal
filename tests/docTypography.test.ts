import { describe, expect, it } from 'vitest';
import { resolveDocTypography } from '../src/engines/docTypography';

describe('Document typography', (): void => {
  it('reads local font settings and gives legacy documents their normal defaults', (): void => {
    expect(resolveDocTypography({ fontFamily: 'Georgia, serif', fontSizePx: 20 }, ['Georgia, serif']))
      .toEqual({ fontFamily: 'Georgia, serif', fontSizePx: 20 });
    expect(resolveDocTypography(undefined, ['Georgia, serif'])).toEqual({ fontFamily: 'sans-serif', fontSizePx: 15 });
    expect(resolveDocTypography({ fontFamily: '<style>', fontSizePx: -1 }, [])).toEqual({ fontFamily: 'sans-serif', fontSizePx: 15 });
  });
});
