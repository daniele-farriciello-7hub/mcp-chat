'use client';

import { isChristmasSeason } from './seasonal';
import { useClientValue } from './useClientValue';

/** Whether it is Christmas time (see `isChristmasSeason`), hydration-safe: the static export renders `false`, the browser then its own date. */
export function useChristmasSeason() {
  return useClientValue(() => isChristmasSeason(), false);
}
