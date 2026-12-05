/** Explicit destination kept from the original outline. Absence means /Fit. */
export interface OutlineDest {
  name: 'XYZ' | 'FitH' | 'FitV' | 'FitR' | 'FitB' | 'FitBH' | 'FitBV';
  /** Numbers after the name. null is PDF null (for example a null zoom). */
  args: Array<number | null>;
}

export interface FlatBookmark {
  level: number;
  title: string;
  page: number;
  dest?: OutlineDest;
}

export interface OutlineNode {
  title: string;
  page: number;
  children: OutlineNode[];
  /** Kept when this bookmark still points at the page it was loaded from. */
  dest?: OutlineDest;
}

export interface BookmarkPart {
  /** Index into the flat outline. */
  flatIndex: number;
  /** 0-based index among bookmarks at the chosen level. */
  ordinal: number;
  title: string;
  /** 1-based inclusive page. */
  start: number;
  /** 1-based inclusive page. */
  end: number;
  /** Checked, but a nested file starts on the same page so this section has no pages of its own. */
  empty?: boolean;
}

export interface PagePart {
  start: number;
  end: number;
  title: string;
}
