/** Limits and rules that a team can change in one place. */
export const config = {
  tablesPerWorkspace: 10,
  rowsPerWorkspace: 200_000,
  /** Rows in 1 request to the rows address. */
  rowsPerRequest: 5_000,
  /** Uploads and the sample travel in parts of this size, a few at a time. */
  rowsPerPart: 10_000,
  partsAtOnce: 4,
  requestsPerMinutePerKey: 60,
  categoriesPerTable: 12,
  numbersPerTable: 12,
  /** Longest category value, in characters. */
  categoryLength: 120,
  /**
   * Largest stored integer per cell. With 200,000 rows a sum stays under 2^53,
   * so sums are exact in both SQLite and JavaScript.
   */
  largestStoredNumber: 45_000_000_000,
  undoHours: 24,
  invitationDays: 7,
  emailsPerDay: 50,
  addressesPerEmail: 10,
  /** Password tries per share link per minute. */
  passwordTriesPerMinute: 10,
  /** The largest number of categories returned for one split. */
  groupsPerSplit: 60,
  /** Unusual days: see `src/core/unusual.ts`. */
  unusual: { weeks: 8, minWeeks: 5, spreads: 3.5, minChange: 0.15 }
} as const;
