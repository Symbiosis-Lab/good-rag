export type GoodRagSettings = {
  /** @deprecated there is one mode now; still accepted so older code keeps working */ level?: 'natural' | 'meticulous';
  /** tracking limit, plus or minus, in 1/1000 em (0 to 20) */ track?: number;
  /** word spacing limit, plus or minus, in % (0 to 20) */ space?: number;
  /** move words to the next line */ softBreaks?: boolean;
  /** hyphenate, only to close a real gap */ hyph?: boolean;
  /** set by the panel: line breaks, tracking and width placed by hand */
  breaks?: number[]; hand?: Array<[number, number, number] | [number, number, number, 'w']>; width?: number;
};
