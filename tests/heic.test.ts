import { expect, it } from 'vitest';
import { isHeic } from '../src/services/heic';
it('recognizes AirDrop photo extensions case-insensitively', (): void => {
  expect(['IMG_1.HEIC', 'image.heif', 'photo.heic.png'].map(isHeic)).toEqual([true,true,false]);
});
