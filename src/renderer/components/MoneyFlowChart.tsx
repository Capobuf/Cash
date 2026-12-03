import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Layer,
  Rectangle,
  Sankey,
  Text,
  type SankeyLinkProps,
  type SankeyNodeProps,
} from 'recharts';
import { ChartContainer } from '@/components/ui/chart';
import { eur } from '@/lib/format';

type Flow = {
  nodes: { name: string; amount?: string }[];
  links: { source: number; target: number; value: number; amount?: number }[];
};

/**
 * Square-root heights for the first level, then each node splits its height
 * proportionally among its outgoing links; `amount` keeps the real value for labels.
 */
export function compressFlow(flow: Flow): Flow {
  const real = new Map<number, number>();
  const shown = new Map<number, number>();
  // Links are ordered source < target, so every source is complete before it is split.
  const links = [...flow.links]
    .sort((a, b) => a.source - b.source)
    .map((link) => {
      const value = real.has(link.source)
        ? (link.value * shown.get(link.source)!) / real.get(link.source)!
        : Math.sqrt(link.value);
      real.set(link.target, (real.get(link.target) ?? 0) + link.value);
      shown.set(link.target, (shown.get(link.target) ?? 0) + value);
      return { ...link, value, amount: link.amount ?? link.value };
    });
  return { nodes: flow.nodes, links };
}

function FlowNode({ x, y, width, height, payload }: SankeyNodeProps) {
  const terminal = !payload.targetNodes.length;
  const labelX = terminal ? x - 8 : x + width + 8;
  const amount = eur(
    String('amount' in payload ? payload.amount : payload.value),
  );
  return (
    <Layer aria-label={`${payload.name}: ${amount}`}>
      <Rectangle
        x={x}
        y={y}
        width={width}
        height={height}
        fill="var(--muted-foreground)"
      />
      <Text
        x={labelX}
        y={y + height / 2 - 8}
        width={155}
        maxLines={2}
        textAnchor={terminal ? 'end' : 'start'}
        verticalAnchor="middle"
        fill="var(--foreground)"
        fontSize={12}
      >
        {payload.name}
      </Text>
      <Text
        x={labelX}
        y={y + height / 2 + 20}
        textAnchor={terminal ? 'end' : 'start'}
        fill="var(--color-muted-foreground)"
        fontSize={11}
      >
        {amount}
      </Text>
    </Layer>
  );
}

// A filled ribbon: recharts' default stroked curve widens on steep slopes and overlaps its neighbours.
function FlowLink({
  sourceX,
  targetX,
  sourceY,
  targetY,
  sourceControlX,
  targetControlX,
  linkWidth,
}: SankeyLinkProps) {
  const half = linkWidth / 2;
  return (
    <path
      d={`M${sourceX},${sourceY - half}C${sourceControlX},${sourceY - half} ${targetControlX},${targetY - half} ${targetX},${targetY - half}L${targetX},${targetY + half}C${targetControlX},${targetY + half} ${sourceControlX},${sourceY + half} ${sourceX},${sourceY + half}Z`}
      fill="var(--foreground)"
      fillOpacity={0.12}
    />
  );
}

type HoveredFlow = { name: string; value: number; x: number; y: number };

function FlowTooltip({ item }: { item: HoveredFlow }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState({ x: item.x, y: item.y });
  const [size, setSize] = useState({ width: 280, height: 80 });
  useLayoutEffect(() => {
    const bounds = ref.current?.getBoundingClientRect();
    if (bounds) setSize({ width: bounds.width, height: bounds.height });
  }, [item.name, item.value]);
  useEffect(() => {
    const move = (event: PointerEvent) =>
      setPointer({ x: event.clientX, y: event.clientY });
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const left = Math.max(
    8,
    Math.min(pointer.x + 14, window.innerWidth - size.width - 8),
  );
  const top = Math.max(
    8,
    pointer.y + size.height + 14 <= window.innerHeight - 8
      ? pointer.y + 14
      : pointer.y - size.height - 14,
  );
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none fixed z-[100] w-max max-w-[min(280px,calc(100vw-16px))] space-y-1 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
      style={{ left, top }}
    >
      <p className="break-words">{item.name}</p>
      <p className="font-semibold tabular-nums">{eur(String(item.value))}</p>
    </div>,
    document.fullscreenElement ?? document.body,
  );
}

export function MoneyFlowChart({
  flow,
  label,
  height = 480,
  layoutHeight = height,
  minWidth = 1120,
  nodePadding = 52,
  fitToContainer = false,
  compress = false,
}: {
  flow: Flow;
  label: string;
  height?: number;
  layoutHeight?: number;
  minWidth?: number;
  nodePadding?: number;
  fitToContainer?: boolean;
  /** Compress tall branches so small ones stay readable (see `compressFlow`). */
  compress?: boolean;
}) {
  const data = useMemo(
    () => (compress ? compressFlow(flow) : flow),
    [compress, flow],
  );
  const container = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(minWidth);
  useLayoutEffect(() => {
    if (!fitToContainer || !container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    setContainerWidth(container.current.clientWidth);
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [fitToContainer]);
  const chartWidth = Math.max(1, containerWidth, minWidth);
  const scale = fitToContainer
    ? Math.min(containerWidth / chartWidth, height / layoutHeight, 1)
    : 1;
  const [hovered, setHovered] = useState<HoveredFlow>();
  useEffect(() => {
    const clear = () => setHovered(undefined);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, []);
  return (
    <div
      ref={container}
      className={
        fitToContainer
          ? 'relative min-w-0 w-full overflow-hidden'
          : 'overflow-auto'
      }
      style={fitToContainer ? { height } : { maxHeight: height }}
      onPointerLeave={() => setHovered(undefined)}
      onScroll={() => setHovered(undefined)}
    >
      <ChartContainer
        config={{}}
        className="w-full aspect-auto"
        style={
          fitToContainer
            ? {
                position: 'absolute',
                width: chartWidth,
                height: layoutHeight,
                left: (containerWidth - chartWidth * scale) / 2,
                top: (height - layoutHeight * scale) / 2,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }
            : { height: layoutHeight, minWidth }
        }
        role="img"
        aria-label={label}
      >
        <Sankey
          data={data}
          node={FlowNode}
          nodeWidth={12}
          nodePadding={nodePadding}
          sort={false}
          align="left"
          margin={{ top: 24, bottom: 24, left: 8, right: 8 }}
          link={FlowLink}
          onMouseEnter={(item, _type, event) => {
            const payload = item.payload;
            const name =
              'source' in payload
                ? `${payload.source.name} → ${payload.target.name}`
                : payload.name;
            setHovered({
              name,
              value: Number(
                'amount' in payload ? payload.amount : payload.value,
              ),
              x: event.clientX,
              y: event.clientY,
            });
          }}
          onMouseLeave={() => setHovered(undefined)}
        />
      </ChartContainer>
      {hovered ? (
        <FlowTooltip key={`${hovered.name}:${hovered.value}`} item={hovered} />
      ) : null}
    </div>
  );
}
