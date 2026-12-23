import { Amounts } from '@/components/Amount';
import type { ReactNode } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { formatNumber } from '@/lib/format';

export interface BreakdownSegment {
  label: string;
  /** Non-negative share of the total, in any unit. */
  value: number;
  display: string;
  color: string;
}

/** One stacked bar plus a legend tile per segment, for "how a total splits". */
export function BreakdownBar({
  title,
  description,
  total,
  segments,
}: {
  title: string;
  description?: ReactNode;
  total: string;
  segments: BreakdownSegment[];
}) {
  const sum = segments.reduce((acc, segment) => acc + segment.value, 0);
  const percent = (value: number) => (sum > 0 ? (value / sum) * 100 : 0);
  return (
    <Card className="h-full min-w-0">
      <CardHeader>
        <CardDescription>{title}</CardDescription>
        <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
          <Amounts>{total}</Amounts>
        </CardTitle>
        {description ? (
          <CardDescription className="text-xs">
            <Amounts>{description}</Amounts>
          </CardDescription>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          role="img"
          aria-label={segments
            .map(
              (segment) =>
                `${segment.label} ${formatNumber(percent(segment.value), 1)}%`,
            )
            .join(', ')}
          className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted"
        >
          {segments.map((segment) => (
            <span
              key={segment.label}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{
                width: `${percent(segment.value)}%`,
                background: segment.color,
              }}
            />
          ))}
        </div>
        <ul className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
          {segments.map((segment) => (
            <li
              key={segment.label}
              className="flex gap-3 rounded-lg border p-3"
            >
              <span
                aria-hidden="true"
                className="w-1 shrink-0 rounded-full"
                style={{ background: segment.color }}
              />
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs text-muted-foreground">{segment.label}</p>
                <p className="text-sm font-semibold tabular-nums">
                  {formatNumber(percent(segment.value), 1)}%
                  <span className="font-normal text-muted-foreground">
                    {' '}
                    · <Amounts>{segment.display}</Amounts>
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
