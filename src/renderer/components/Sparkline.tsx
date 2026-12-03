import { useId } from 'react';
import { Area, AreaChart } from 'recharts';
import { ChartContainer } from '@/components/ui/chart';

/** Decorative trend line with a gradient fill; the exact figures stay in the text next to it. */
export function Sparkline({
  values,
  color = 'var(--primary)',
}: {
  values: number[];
  color?: string;
}) {
  const gradientId = `sparkline-${useId().replace(/:/g, '')}`;
  return (
    <ChartContainer
      aria-hidden="true"
      config={{ value: { color } }}
      className="aspect-auto h-12 w-full"
      initialDimension={{ width: 240, height: 48 }}
    >
      <AreaChart
        data={values.map((value, index) => ({ index, value }))}
        margin={{ top: 2, right: 0, bottom: 0, left: 0 }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stopColor="var(--color-value)"
              stopOpacity={0.35}
            />
            <stop
              offset="100%"
              stopColor="var(--color-value)"
              stopOpacity={0}
            />
          </linearGradient>
        </defs>
        <Area
          dataKey="value"
          type="monotone"
          stroke="var(--color-value)"
          strokeWidth={1.5}
          fill={`url(#${gradientId})`}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

/** The year's monthly values up to the last completed month, or undefined when fewer than two:
 * a partial month would read as a drop. */
export function completedMonthsTrend(
  values: number[],
  year: number,
  now = new Date(),
) {
  const elapsed =
    year < now.getFullYear()
      ? 12
      : year === now.getFullYear()
        ? now.getMonth()
        : 0;
  return elapsed > 1 ? values.slice(0, elapsed) : undefined;
}
