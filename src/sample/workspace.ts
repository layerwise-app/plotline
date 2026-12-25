import { parseDay } from '~/core/dates';
import type { Agg, Chart, Dashboard, Filter, Metric, Note, Unit } from '~/core/types';
import type { SampleKey } from './generate';
import { company, events } from './skerry-line';

/**
 * The sample's metrics, dashboards, and notes. Keys such as `revenue` stand in
 * for IDs; `t` and `m` turn them into real ones as each record is saved.
 */
const D = (iso: string) => parseDay(iso)!;

type SampleMetric = { key: string; build: (t: (k: SampleKey) => string, m: (k: string) => string) => Omit<Metric, 'id' | 'position'> };
const base = (
  key: string, table: SampleKey, agg: Agg, column: string | null, name: string, meaning: string,
  o: { unit?: Unit; down?: boolean; followed?: boolean; filters?: Filter[] } = {}
): SampleMetric => ({
  key,
  build: (t) => ({
    name, meaning, unit: o.unit ?? 'number', upIsGood: !o.down, followed: o.followed ?? false,
    def: { kind: 'base', tableId: t(table), agg, column, filters: o.filters ?? [] }
  })
});
const ratio = (key: string, top: string, bottom: string, name: string, meaning: string, unit: Unit, o: { down?: boolean; followed?: boolean } = {}): SampleMetric => ({
  key,
  build: (_, m) => ({ name, meaning, unit, upIsGood: !o.down, followed: o.followed ?? false, def: { kind: 'ratio', top: m(top), bottom: m(bottom) } })
});
const cars: Filter[] = [{ column: 'c2', values: ['Car and driver'] }];

export const sampleMetrics: SampleMetric[] = [
  base('revenue', 'bookings', 'sum', 'n3', 'Revenue', 'Fares for travel on each day, before refunds.', { unit: 'money', followed: true }),
  base('passengers', 'bookings', 'sum', 'n1', 'Passengers', 'People booked to travel on each day.', { followed: true }),
  base('canceled', 'sailings', 'sum', 'n3', 'Canceled sailings', 'Scheduled departures that did not sail.', { down: true, followed: true }),
  base('visits', 'visits', 'sum', 'n1', 'Site visits', 'Visits to the booking site.', { followed: true }),
  base('started', 'visits', 'sum', 'n2', 'Bookings started', 'Visitors who opened the booking form.'),
  base('completed', 'visits', 'sum', 'n3', 'Bookings completed', 'Visitors who finished the booking form.'),
  ratio('completion', 'completed', 'started', 'Booking completion', 'Completed bookings divided by started ones.', 'percent', { followed: true }),
  base('refunds', 'bookings', 'sum', 'n4', 'Refunds', 'Fares paid back for travel on each day.', { unit: 'money', down: true, followed: true }),
  base('late', 'sailings', 'average', 'n4', 'Minutes late', 'Average delay of the sailings that ran.', { down: true, followed: true }),
  base('carRevenue', 'bookings', 'sum', 'n3', 'Car revenue', 'Fares from car and driver tickets.', { unit: 'money', filters: cars }),
  base('carCount', 'bookings', 'sum', 'n2', 'Cars carried', 'Vehicles on car and driver tickets.', { filters: cars }),
  ratio('carFare', 'carRevenue', 'carCount', 'Average car fare', 'Car revenue divided by cars carried.', 'money'),
  base('routes', 'bookings', 'distinct', 'c1', 'Routes sold', 'Different routes with at least 1 booking.')
];

type SampleChart = Omit<Chart, 'id' | 'metricIds'> & { metrics: string[] };
const chart = (title: string, metrics: string[], o: Partial<Omit<Chart, 'id' | 'title' | 'metricIds'>> = {}): SampleChart => ({
  title, metrics, type: 'auto', split: null, filters: [], grain: 'auto', w: 3, h: 1, ...o
});
export const sampleDashboards: { key: string; name: string; about: string; charts: SampleChart[] }[] = [
  {
    key: 'weekly',
    name: 'Weekly meeting',
    about: 'The numbers the crew office and the ticket office look at together on Monday.',
    charts: [
      chart('Revenue', ['revenue'], { type: 'line', w: 6 }),
      chart('Revenue by route', ['revenue'], { type: 'multiples', split: 'Route', w: 4, h: 2 }),
      chart('Where revenue changed', ['revenue'], { type: 'table', split: 'Ticket type', w: 2, h: 2 }),
      chart('Canceled sailings by reason', ['canceled'], { type: 'stacked', split: 'Reason', w: 3 }),
      chart('Minutes late, by weekday and hour', ['late'], { type: 'heat', w: 3 }),
      chart('Revenue by channel', ['revenue'], { type: 'stacked', split: 'Channel', w: 6, grain: 'week' })
    ]
  },
  {
    key: 'site',
    name: 'Booking site',
    about: 'From a visit to a finished booking.',
    charts: [
      chart('Booking completion by device', ['completion'], { type: 'line', split: 'Device', w: 6 }),
      chart('From visit to booking', ['visits', 'started', 'completed'], { type: 'funnel', w: 2 }),
      chart('Visits by source', ['visits'], { type: 'multiples', split: 'Source', w: 4 }),
      chart('Bookings completed', ['completed'], { type: 'bars', w: 3 }),
      chart('Average car fare', ['carFare'], { type: 'line', w: 3, grain: 'week' })
    ]
  }
];

const stormDays = Object.keys(events.storm.canceled).sort();
export const sampleNotes: Omit<Note, 'id' | 'author'>[] = [
  { from: D(events.fareChange.from), to: D(events.fareChange.from), text: events.fareChange.note },
  { from: D(events.newRoute.from), to: D(events.newRoute.from), text: events.newRoute.note },
  { from: D(events.brokenForm.to) + 1, to: D(events.brokenForm.to) + 1, text: events.brokenForm.note },
  { from: D(events.festival.from), to: D(events.festival.to), text: events.festival.note },
  { from: D(stormDays[0]), to: D(stormDays[stormDays.length - 1]), text: events.storm.note }
];
export const samplePartialDay = D(company.partialDay);
export type SampleDashboard = (typeof sampleDashboards)[number];
export const chartFrom = (c: SampleChart, id: string, m: (k: string) => string): Chart => {
  const { metrics, ...rest } = c;
  return { ...rest, id, metricIds: metrics.map(m) };
};
export type { Dashboard };
