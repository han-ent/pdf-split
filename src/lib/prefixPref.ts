/** localStorage keys for the filename number prefix. */
export const PREFIX_KEY = 'pdf-split-prefix';
export const PREFIX_START_KEY = 'pdf-split-prefix-start';

export interface PrefixPref {
  /** Checkbox. Off until the user turns it on. */
  on: boolean;
  /** 0 means 00_…, 1 means 01_…. */
  start: 0 | 1;
}

/** First visit is off and starts at 00. Only the stored values "0" and "1" are read. */
export function readPrefixPref(storedOn: string | null, storedStart: string | null): PrefixPref {
  return {
    on: storedOn === '1',
    start: storedStart === '1' ? 1 : 0,
  };
}

export function loadPrefixPref(): PrefixPref {
  try {
    return readPrefixPref(localStorage.getItem(PREFIX_KEY), localStorage.getItem(PREFIX_START_KEY));
  } catch {
    return { on: false, start: 0 };
  }
}

export function savePrefixPref(pref: PrefixPref): void {
  try {
    localStorage.setItem(PREFIX_KEY, pref.on ? '1' : '0');
    localStorage.setItem(PREFIX_START_KEY, pref.start === 1 ? '1' : '0');
  } catch {
    /* Private mode keeps the choice for this view only. */
  }
}
