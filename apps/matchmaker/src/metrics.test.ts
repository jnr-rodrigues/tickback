import { describe, expect, it } from 'vitest';
import { Counter, Gauge, Histogram, Registry } from './metrics.js';

describe('metrics registry', () => {
  it('renders counters, gauges and histograms in the Prometheus text format', () => {
    const r = new Registry();
    const c = r.add(new Counter('x_total', 'Things.'));
    c.inc({ kind: 'a' });
    c.inc({ kind: 'a' }, 2);
    c.inc({ kind: 'say "hi"\n' });
    r.add(new Gauge('g', 'Now.', () => [[{ mode: '1v1' }, 4]]));
    const h = r.add(new Histogram('h_seconds', 'Durations.', [1, 5]));
    h.observe(0.5);
    h.observe(3);
    h.observe(10);
    expect(r.render()).toBe(
      [
        '# HELP x_total Things.',
        '# TYPE x_total counter',
        'x_total{kind="a"} 3',
        'x_total{kind="say \\"hi\\"\\n"} 1',
        '# HELP g Now.',
        '# TYPE g gauge',
        'g{mode="1v1"} 4',
        '# HELP h_seconds Durations.',
        '# TYPE h_seconds histogram',
        'h_seconds_bucket{le="1"} 1',
        'h_seconds_bucket{le="5"} 2',
        'h_seconds_bucket{le="+Inf"} 3',
        'h_seconds_sum 13.5',
        'h_seconds_count 3',
        '',
      ].join('\n'),
    );
    expect(c.get({ kind: 'a' })).toBe(3);
    expect(h.count()).toBe(3);
  });

  it('shows a counter with no events as zero', () => {
    const r = new Registry();
    r.add(new Counter('none_total', 'Nothing yet.'));
    expect(r.render()).toContain('none_total 0');
  });
});
