/**
 * A tiny Prometheus registry: counters, gauges and histograms with labels,
 * rendered in the text exposition format. No dependency, enough for one
 * process.
 */
type Labels = Readonly<Record<string, string>>;

const key = (labels: Labels) =>
  Object.keys(labels)
    .sort()
    .map(
      (k) =>
        `${k}="${String(labels[k]).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`,
    )
    .join(',');
const withLabels = (name: string, labelText: string) =>
  labelText ? `${name}{${labelText}}` : name;

interface Metric {
  render(): string;
}

abstract class Base implements Metric {
  readonly name: string;
  readonly help: string;
  abstract readonly type: string;

  constructor(name: string, help: string) {
    this.name = name;
    this.help = help;
  }

  protected header(): string {
    return `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} ${this.type}\n`;
  }

  abstract render(): string;
}

export class Counter extends Base {
  readonly type = 'counter';
  readonly #values = new Map<string, number>();

  inc(labels: Labels = {}, by = 1): void {
    const k = key(labels);
    this.#values.set(k, (this.#values.get(k) ?? 0) + by);
  }

  get(labels: Labels = {}): number {
    return this.#values.get(key(labels)) ?? 0;
  }

  render(): string {
    let out = this.header();
    if (this.#values.size === 0) out += `${this.name} 0\n`;
    for (const [k, v] of this.#values) out += `${withLabels(this.name, k)} ${v}\n`;
    return out;
  }
}

/** A gauge read at scrape time, so it never drifts from the real state. */
export class Gauge extends Base {
  readonly type = 'gauge';
  readonly #read: () => readonly (readonly [Labels, number])[];

  constructor(name: string, help: string, read: () => readonly (readonly [Labels, number])[]) {
    super(name, help);
    this.#read = read;
  }

  render(): string {
    let out = this.header();
    for (const [labels, v] of this.#read()) out += `${withLabels(this.name, key(labels))} ${v}\n`;
    return out;
  }
}

export class Histogram extends Base {
  readonly type = 'histogram';
  readonly #buckets: readonly number[];
  readonly #series = new Map<string, { counts: number[]; sum: number; count: number }>();

  constructor(name: string, help: string, buckets: readonly number[]) {
    super(name, help);
    this.#buckets = [...buckets].sort((a, b) => a - b);
  }

  observe(value: number, labels: Labels = {}): void {
    const k = key(labels);
    let s = this.#series.get(k);
    if (!s) {
      s = { counts: this.#buckets.map(() => 0), sum: 0, count: 0 };
      this.#series.set(k, s);
    }
    this.#buckets.forEach((b, i) => {
      if (value <= b)
        (s as { counts: number[] }).counts[i] = ((s as { counts: number[] }).counts[i] ?? 0) + 1;
    });
    s.sum += value;
    s.count++;
  }

  count(labels: Labels = {}): number {
    return this.#series.get(key(labels))?.count ?? 0;
  }

  render(): string {
    let out = this.header();
    for (const [k, s] of this.#series) {
      const sep = k ? `${k},` : '';
      this.#buckets.forEach((b, i) => {
        out += `${this.name}_bucket{${sep}le="${b}"} ${s.counts[i]}\n`;
      });
      out += `${this.name}_bucket{${sep}le="+Inf"} ${s.count}\n`;
      out += `${withLabels(`${this.name}_sum`, k)} ${s.sum}\n`;
      out += `${withLabels(`${this.name}_count`, k)} ${s.count}\n`;
    }
    return out;
  }
}

export class Registry {
  readonly #metrics: Metric[] = [];

  add<M extends Metric>(metric: M): M {
    this.#metrics.push(metric);
    return metric;
  }

  render(): string {
    return this.#metrics.map((m) => m.render()).join('');
  }
}
