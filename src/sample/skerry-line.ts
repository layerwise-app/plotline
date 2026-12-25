/**
 * Skerry Line, a fictional ferry company. This file is the whole story: edit a
 * fare, a route, or an event here, run `pnpm sample`, and the landing page,
 * try mode, and "Load the sample data" all change with it.
 */
export const company = {
  name: 'Skerry Line',
  timeZone: 'America/Halifax',
  weekStart: 1,
  /** 18 months, Monday to Sunday, plus a last morning that isn't over yet. */
  firstDay: '2025-04-20',
  lastDay: '2026-10-18',
  partialDay: '2026-10-19'
};

export type TicketType = 'Foot passenger' | 'Car and driver' | 'Resident pass' | 'Van and freight' | 'Group';

export const routes = [
  {
    name: 'Norhaven–Orra',
    harbors: ['Norhaven', 'Orra'],
    boat: 'MV Fulmar',
    opens: null as string | null,
    /** Travelers on an average day, across ticket types. */
    travelers: 236,
    /** Fares scale with the length of the crossing. */
    distance: 1.55,
    departures: [7, 11, 15, 19],
    mix: { 'Foot passenger': 0.42, 'Car and driver': 0.36, 'Resident pass': 0.1, 'Van and freight': 0.04, Group: 0.08 },
    summer: 1
  },
  {
    name: 'Norhaven–Tolsay',
    harbors: ['Norhaven', 'Tolsay'],
    boat: 'MV Sandpiper',
    opens: null,
    travelers: 268,
    distance: 0.8,
    departures: [6, 8, 10, 13, 16, 18],
    mix: { 'Foot passenger': 0.4, 'Car and driver': 0.2, 'Resident pass': 0.3, 'Van and freight': 0.04, Group: 0.06 },
    summer: 0.55
  },
  {
    name: 'Ardwen–Hest',
    harbors: ['Ardwen', 'Hest'],
    boat: 'MV Eider',
    opens: null,
    travelers: 148,
    distance: 0.7,
    departures: [7, 9, 12, 15, 18],
    mix: { 'Foot passenger': 0.44, 'Car and driver': 0.24, 'Resident pass': 0.24, 'Van and freight': 0.03, Group: 0.05 },
    summer: 0.7
  },
  {
    name: 'Selk–Vannick',
    harbors: ['Selk', 'Vannick'],
    boat: 'MV Petrel',
    opens: null,
    travelers: 104,
    distance: 1.05,
    departures: [8, 12, 17, 20],
    mix: { 'Foot passenger': 0.46, 'Car and driver': 0.3, 'Resident pass': 0.13, 'Van and freight': 0.05, Group: 0.06 },
    summer: 0.9
  },
  {
    name: 'Marrow Bay–Kittering',
    harbors: ['Marrow Bay', 'Kittering'],
    boat: 'MV Petrel',
    opens: '2026-05-01',
    travelers: 96,
    distance: 0.9,
    departures: [9, 14, 18],
    mix: { 'Foot passenger': 0.55, 'Car and driver': 0.26, 'Resident pass': 0.05, 'Van and freight': 0.02, Group: 0.12 },
    summer: 0.8
  }
] satisfies {
  name: string;
  harbors: [string, string];
  boat: string;
  opens: string | null;
  travelers: number;
  distance: number;
  departures: number[];
  mix: Record<TicketType, number>;
  summer: number;
}[];

/** Fares in cents before the distance factor. */
export const fares: Record<TicketType, number> = {
  'Foot passenger': 1450,
  'Car and driver': 5200,
  'Resident pass': 620,
  'Van and freight': 9800,
  Group: 1100
};

export const channels = { Online: 0.58, 'Ticket office': 0.27, Phone: 0.1, 'Travel agent': 0.05 };

export const sources = { Search: 0.36, Direct: 0.25, Maps: 0.14, Social: 0.12, Email: 0.07, 'Partner sites': 0.06 };
/** Share of visits, then the usual share of started bookings that finish. */
export const devices = { Phone: [0.56, 0.61], Computer: [0.36, 0.72], Tablet: [0.08, 0.66] };

export const events = {
  storm: {
    name: 'Storm Maren',
    route: 'Norhaven–Orra',
    /** Sailings canceled on each day, out of 4. */
    canceled: { '2026-10-13': 3, '2026-10-14': 4, '2026-10-15': 4 } as Record<string, number>,
    get note() {
      return `${this.name}, ${Object.values(this.canceled).reduce((a, b) => a + b, 0)} sailings canceled`;
    }
  },
  fareChange: {
    from: '2026-03-02',
    ticket: 'Car and driver' as TicketType,
    factor: 1.09,
    note: 'Car fares up 9%'
  },
  newRoute: { from: '2026-05-01', note: 'Marrow Bay–Kittering opens' },
  brokenForm: {
    from: '2026-06-09',
    to: '2026-06-11',
    device: 'Phone',
    /** Share of the usual completed bookings that still got through. */
    works: 0.07,
    note: 'Booking form fixed on phones'
  },
  festival: {
    name: 'Orra Lights',
    from: '2026-08-21',
    to: '2026-08-23',
    route: 'Norhaven–Orra',
    factor: 1.85,
    get note() {
      return `${this.name} festival`;
    }
  }
};
