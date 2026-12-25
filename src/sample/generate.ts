import { parseDay, weekday, ymd, type Day } from '~/core/dates';
import type { Column, RowIn } from '~/core/types';
import { channels, company, devices, events, fares, routes, sources, type TicketType } from './skerry-line';

const D = (iso: string) => {
  const d = parseDay(iso);
  if (d === null) throw new Error(`Not a date: ${iso}`);
  return d;
};

/**
 * Noise depends on what it belongs to, not on the order of calls, so changing
 * one fare or event leaves every other number as it was.
 */
function noise(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    const s = `${p}|`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
/** Roughly normal, mean 0, standard deviation 1. */
const bell = (...p: (string | number)[]) =>
  (noise(...p, 'a') + noise(...p, 'b') + noise(...p, 'c') - 1.5) * 2;
const whole = (x: number, ...p: (string | number)[]) => Math.max(0, Math.floor(x + noise(...p, 'r')));

/** 0 in January and 1 at the end of July. */
function summerness(day: Day) {
  const { y } = ymd(day);
  const t = (day - D(`${y}-07-28`)) / 365;
  return ((1 + Math.cos(2 * Math.PI * t)) / 2) ** 1.6;
}
const byWeekday = [1.22, 0.84, 0.82, 0.86, 0.95, 1.27, 1.36];
const residentWeekday = [0.7, 1.1, 1.12, 1.12, 1.1, 1.08, 0.72];

const between = (d: Day, a: string, b: string) => d >= D(a) && d <= D(b);
const boats = [...new Set(routes.map((r) => r.boat))];
/** From November to January each boat has 1 week in dry dock, and another covers its route. */
const boatFor = (home: string, day: Day) => {
  const i = boats.indexOf(home);
  const { m } = ymd(day);
  return (m >= 11 || m === 1) && Math.floor(day / 7) % 13 === i * 3 ? boats[(i + 1) % boats.length] : home;
};

const col = (id: string, name: string, kind: Column['kind'] = 'category', scale = 0): Column => ({ id, name, kind, scale });
export const sampleTables = {
  bookings: {
    name: 'Bookings',
    dateName: 'Travel date',
    columns: [
      col('c1', 'Route'),
      col('c2', 'Ticket type'),
      col('c3', 'Channel'),
      col('c4', 'Boat'),
      col('n1', 'Passengers', 'number'),
      col('n2', 'Vehicles', 'number'),
      col('n3', 'Revenue', 'money', 2),
      col('n4', 'Refunds', 'money', 2)
    ]
  },
  sailings: {
    name: 'Sailings',
    dateName: 'Departure',
    columns: [
      col('c1', 'Route'),
      col('c2', 'Boat'),
      col('c3', 'From'),
      col('c4', 'Reason'),
      col('n1', 'Scheduled', 'number'),
      col('n2', 'Sailed', 'number'),
      col('n3', 'Canceled', 'number'),
      col('n4', 'Minutes late', 'number')
    ]
  },
  visits: {
    name: 'Site visits',
    dateName: 'Day',
    columns: [
      col('c1', 'Source'),
      col('c2', 'Device'),
      col('n1', 'Visits', 'number'),
      col('n2', 'Bookings started', 'number'),
      col('n3', 'Bookings completed', 'number')
    ]
  }
};
export type SampleKey = keyof typeof sampleTables;
/** Changes when the sample changes, so 2 versions never mix. */
export const sampleVersion = (rows: Record<SampleKey, RowIn[]>) => {
  let h = 7;
  for (const list of Object.values(rows)) for (const r of list) for (const v of r.n) h = (Math.imul(h, 31) + (v ?? -1)) | 0;
  return `1-${h}`;
};

export function generateSample(): Record<SampleKey, RowIn[]> {
  const out: Record<SampleKey, RowIn[]> = { bookings: [], sailings: [], visits: [] };
  const first = D(company.firstDay);
  const last = D(company.lastDay);
  const partial = D(company.partialDay);
  const { storm, fareChange, brokenForm, festival } = events;

  for (let day = first; day <= partial; day++) {
    const early = day === partial ? 0.31 : 1; // the last morning isn't over
    const wd = weekday(day);
    const summer = summerness(day);
    const growth = 1 + (0.05 * (day - first)) / 365;
    const weather = 1 + 0.05 * bell('weather', day);
    const stormWeek = Object.keys(storm.canceled).some((iso) => Math.abs(D(iso) - day) <= 4);
    const form = between(day, brokenForm.from, brokenForm.to);

    for (const r of routes) {
      if (r.opens && day < D(r.opens)) continue;
      const boat = boatFor(r.boat, day);
      const ramp = r.opens ? Math.min(1, 0.55 + (day - D(r.opens)) / 90) : 1;
      const inStorm = r.name === storm.route;
      const canceled = inStorm
        ? (Object.entries(storm.canceled).find(([iso]) => D(iso) === day)?.[1] ?? 0)
        : 0;
      const nearStorm = Object.keys(storm.canceled).some((iso) => Math.abs(D(iso) - day) <= 1);

      // Sailings: one row per departure.
      const times = r.departures.filter((h) => day !== partial || h < 10);
      times.forEach((hour, i) => {
        const off = i < canceled;
        const wind = 1 - summer;
        const x = noise('late', day, r.name, i);
        const rare = !off && !stormWeek && noise('cancel', day, r.name, i) < 0.0025 + 0.004 * wind;
        const rush = hour >= 15 && hour <= 18 && (wd === 5 || wd === 0) ? 9 : 0;
        const late = off || rare ? null : Math.round(Math.max(0, x < 0.55 ? 0 : (x - 0.55) * 26 + rush * x + (nearStorm ? 14 * x : 0)));
        const reason = off
          ? 'Storm'
          : rare
            ? noise('why', day, r.name, i) < 0.6 ? 'Engine fault' : 'Crew'
            : late! > 10
              ? nearStorm ? 'High seas' : rush ? 'Loading' : noise('why', day, r.name, i) < 0.5 ? 'Tide' : 'Loading'
              : 'As planned';
        out.sailings.push({
          day, hour, at: null,
          c: [r.name, boat, r.harbors[i % 2], reason],
          n: [1, off || rare ? 0 : 1, off || rare ? 1 : 0, late]
        });
      });

      // Bookings: one row per route, ticket type, and channel.
      const open = 1 - canceled / r.departures.length;
      const wary = inStorm && nearStorm && !canceled ? 0.72 : 1;
      const lights = r.name === festival.route && between(day, festival.from, festival.to);
      for (const [ticket, share] of Object.entries(r.mix) as [TicketType, number][]) {
        const resident = ticket === 'Resident pass';
        const season = resident || ticket === 'Van and freight' ? 0.95 + 0.12 * summer : 0.62 + 1.25 * r.summer * summer;
        const week = resident ? residentWeekday[wd] : ticket === 'Van and freight' ? residentWeekday[wd] : byWeekday[wd];
        const fest = lights ? (ticket === 'Foot passenger' || ticket === 'Group' ? festival.factor : 1.15) : 1;
        const base = r.travelers * share * season * week * growth * weather * ramp * fest * early;
        const raised = ticket === fareChange.ticket && day >= D(fareChange.from);
        const fare = Math.round((fares[ticket] * r.distance * (raised ? fareChange.factor : 1)) / 50) * 50;
        for (const [channel, part] of Object.entries(channels)) {
          const online = channel === 'Online';
          const blocked = online && form ? 1 - devices.Phone[0] * (1 - brokenForm.works) : 1;
          const want = base * part * (1 + 0.09 * bell(day, r.name, ticket, channel));
          const seats = whole(want * open * wary * blocked, day, r.name, ticket, channel);
          const lost = whole(want * (1 - open) * 0.8, 'lost', day, r.name, ticket, channel);
          if (!seats && !lost) continue;
          const cars = ticket === 'Car and driver' || ticket === 'Van and freight';
          const extra = ticket === 'Car and driver' ? whole(seats * 0.9, 'extra', day, r.name, channel) : 0;
          const refunds = lost * fare + whole(seats * 0.012, 'refund', day, r.name, ticket, channel) * fare;
          out.bookings.push({
            day, hour: null, at: null,
            c: [r.name, ticket, channel, boat],
            n: [seats + extra, cars ? seats : 0, seats * fare + extra * 400, refunds]
          });
        }
      }
    }

    // Site visits: one row per source and device.
    const interest = 0.55 + 0.95 * summer;
    const talk = between(day, festival.from, festival.to) ? 1.35 : 1;
    const alarm = day >= D('2026-10-13') && day <= D('2026-10-15') ? 1.3 : 1;
    for (const [source, share] of Object.entries(sources))
      for (const [device, [part, finish]] of Object.entries(devices)) {
        const social = source === 'Social' ? talk : 1;
        const visits = whole(
          2350 * share * part * interest * growth * alarm * social * early * (0.93 + 0.12 * (byWeekday[wd] - 1)) * (1 + 0.07 * bell('visit', day, source, device)),
          'v', day, source, device
        );
        const starts = whole(visits * (alarm > 1 ? 0.09 : 0.145) * (1 + 0.05 * bell('start', day, source, device)), 's', day, source, device);
        const rate = finish * (form && device === brokenForm.device ? brokenForm.works : 1);
        const done = Math.min(starts, whole(starts * rate * (1 + 0.03 * bell('done', day, source, device)), 'd', day, source, device));
        out.visits.push({ day, hour: null, at: null, c: [source, device], n: [visits, starts, done] });
      }
  }
  if (last !== partial - 1) throw new Error('The partial day must follow the last day.');
  return out;
}
