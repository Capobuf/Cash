import { useId } from 'react';
import { Area, AreaChart } from 'recharts';
import { ChartContainer } from '@/components/ui/chart';

/** Decorative trend line with a gradient fill; the exact figures stay in the text next to it. */
export function Sparkline({ values }: { values: number[] }) {
  const gradientId = `sparkline-${useId().replace(/:/g, '')}`;
  return (
    <ChartContainer
      aria-hidden="true"
      config={{ value: { color: 'var(--primary)' } }}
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
