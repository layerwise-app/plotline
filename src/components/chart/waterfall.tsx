import { showUnitChange, showUnits, type Explanation } from '~/core/explain';
import { showKey } from '~/core/format';
import type { Measure } from '~/core/metrics';
import { REST } from '~/core/types';
import { cn } from '~/lib/utils';

/**
 * Each row starts where the last one ended, so the bars walk from the period
 * before to this one. Falls are solid ink and rises are outlined. The numbers
 * on the right add up exactly.
 */
export function Waterfall({ measure, x, beforeLabel, nowLabel, onPick }: { measure: Measure; x: Explanation; beforeLabel: string; nowLabel: string; onPick?: (key: string) => void }) {
  let run = x.prevUnits;
  const steps = x.steps.map((s) => {
    const from = run;
    run += s.units;
    return { ...s, from, to: run };
  });
  const all = [x.prevUnits, x.curUnits, ...steps.map((s) => s.to)];
  // Start near the lowest point when the change is small, so it can be seen.
  const top = Math.max(...all);
  const low = Math.min(...all);
  const base = low > 0 && (top - low) / top < 0.35 ? low - (top - low) * 0.5 : Math.min(0, low);
  const at = (u: number) => `${(((u - base) / (top - base || 1)) * 100).toFixed(2)}%`;
  const width = (a: number, b: number) => `max(2px, ${((Math.abs(a - b) / (top - base || 1)) * 100).toFixed(2)}%)`;
  const row = 'grid w-full grid-cols-[minmax(0,8.75rem)_minmax(0,1fr)_auto] items-center gap-x-3 px-1 text-left';
  return (
    <div className='figures text-[0.9375rem]' data-waterfall>
      <div className={cn(row, 'h-8')}>
        <span className='truncate text-muted-foreground'>{beforeLabel}</span>
        <span className='relative h-3.5'>
          <span className='absolute inset-y-0 left-0 bg-before' style={{ width: at(x.prevUnits) }} />
          {base > 0 && <Break />}
        </span>
        <span className='text-right text-muted-foreground'>{showUnits(measure, x, x.prevUnits)}</span>
      </div>
      <ul>
        {steps.map((s) => {
          const can = onPick && s.key !== REST;
          const Tag = can ? 'button' : 'div';
          return (
            <li key={s.key}>
              <Tag {...(can ? { onClick: () => onPick(s.key), type: 'button' as const, title: `Look inside ${showKey(s.key)}` } : {})} className={cn(row, 'min-h-9 py-1', can && 'hover:bg-wash')}>
                <span className={cn('leading-tight', s.key === REST && 'text-muted-foreground')}>
                  {s.key === REST && x.overlap ? 'Counted in several' : showKey(s.key)}
                  {s.state !== 'changed' && s.key !== REST && <span className='eyebrow ml-1.5'>{s.state === 'new' ? 'new' : 'none now'}</span>}
                </span>
                <span className='relative h-3.5'>
                  <span
                    className={cn('absolute inset-y-0', s.units < 0 ? 'bg-foreground' : 'border-[1.5px] border-foreground bg-background')}
                    style={{ left: at(Math.min(s.from, s.to)), width: width(s.from, s.to) }}
                  />
                  <span className='absolute top-3.5 h-[1.4rem] w-px bg-before' style={{ left: at(s.to) }} />
                </span>
                <span className='text-right font-medium'>{showUnitChange(measure, x, s.units)}</span>
              </Tag>
            </li>
          );
        })}
      </ul>
      <div className={cn(row, 'h-8 border-t')}>
        <span className='truncate font-medium text-now'>{nowLabel}</span>
        <span className='relative h-3.5'>
          <span className='absolute inset-y-0 left-0 bg-now' style={{ width: at(x.curUnits) }} />
          {base > 0 && <Break />}
        </span>
        <span className='text-right font-semibold'>{showUnits(measure, x, x.curUnits)}</span>
      </div>
      {base > 0 && <p className='eyebrow px-1 pt-1'>The 2 total bars are cut at the left so the steps are easier to see.</p>}
    </div>
  );
}
const Break = () => <span className='absolute -inset-y-0.5 left-2 w-1 -skew-x-12 bg-background' />;
