import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

// The glyphs of the dashboard's ASCII field.
const GLYPHS = '·:-=+*#%@';
// Fixed size: a hidden amount does not give away its magnitude.
const COLUMNS = 14;
const ROWS = 2;
const KEY = 'cash.hideAmounts';
const FRAMES = 10;
const FRAME_MS = 45;
const FIELD_MS = 90;

const storage = typeof localStorage === 'undefined' ? undefined : localStorage;
let hidden = storage?.getItem(KEY) === '1';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const toggle = () => {
  hidden = !hidden;
  storage?.setItem(KEY, hidden ? '1' : '0');
  listeners.forEach((listener) => listener());
};
const useAmountsHidden = () =>
  useSyncExternalStore(
    subscribe,
    () => hidden,
    () => false,
  );

const scramble = (length: number) =>
  Array.from(
    { length },
    () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
  ).join('');

/** The dashboard's wave, in small: every glyph drifts along the ramp with its neighbours. */
const field = (time: number, seed: number) =>
  Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: COLUMNS }, (_, column) => {
      const phase = column * 0.9 + row * 2.3 + seed + time;
      const level = (Math.sin(phase) * Math.cos(phase * 0.37 - row) + 1) / 2;
      return GLYPHS[
        Math.min(GLYPHS.length - 1, Math.floor(level * GLYPHS.length))
      ];
    }).join(''),
  ).join('\n');

/** A KPI amount: a small living glyph field instead of the figure while amounts are hidden, with a short scramble on every switch. */
export function Amount({
  children,
  still = false,
}: {
  children: string;
  /** No living field: for long lists, where hundreds of timers would be too many. */
  still?: boolean;
}) {
  const isHidden = useAmountsHidden();
  const [seed] = useState(() => Math.random() * 100);
  const [time, setTime] = useState(0);
  const [frame, setFrame] = useState<string>();
  const hovered = useRef(false);
  const previous = useRef(isHidden);
  useEffect(() => {
    if (
      !isHidden ||
      still ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    // Like the dashboard: slow on its own, livelier under the pointer.
    const timer = setInterval(
      () => setTime((value) => value + (hovered.current ? 0.7 : 0.16)),
      FIELD_MS,
    );
    return () => clearInterval(timer);
  }, [isHidden, still]);
  useEffect(() => {
    if (previous.current === isHidden) return;
    previous.current = isHidden;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let step = 0;
    const timer = setInterval(() => {
      step++;
      if (step >= FRAMES) {
        clearInterval(timer);
        setFrame(undefined);
        return;
      }
      // Sweeps from the left: the figure dissolves into glyphs, or locks back in.
      const swept = Math.floor((step / FRAMES) * children.length);
      setFrame(
        isHidden
          ? scramble(swept) + children.slice(swept)
          : children.slice(0, swept) + scramble(children.length - swept),
      );
    }, FRAME_MS);
    return () => {
      clearInterval(timer);
      setFrame(undefined);
    };
  }, [isHidden, children]);
  if (frame !== undefined)
    return <span className="amount-glyphs font-mono">{frame}</span>;
  if (!isHidden) return <>{children}</>;
  return (
    <span
      data-amount="hidden"
      aria-label="Importo nascosto"
      className="amount-glyphs inline-block align-middle font-mono text-[max(0.5em,0.5rem)] leading-none font-normal tracking-normal whitespace-pre"
      onPointerEnter={() => (hovered.current = true)}
      onPointerLeave={() => (hovered.current = false)}
    >
      {field(time, seed)}
    </span>
  );
}

/** Any text: every euro amount in it becomes an Amount. For strings built elsewhere (table cells, notes). */
export function Amounts({
  children,
  still,
}: {
  children: ReactNode;
  still?: boolean;
}) {
  if (typeof children !== 'string') return <>{children}</>;
  // The shape `eur` gives: «-1.234,56 €».
  return children.split(/(-?\d[\d.]*,\d{2}\s€)/).map((part, index) =>
    index % 2 ? (
      <Amount key={index} still={still}>
        {part}
      </Amount>
    ) : (
      part
    ),
  );
}

/** Header switch: hides every KPI amount; charts stay as they are. */
export function AmountsToggle() {
  const isHidden = useAmountsHidden();
  const label = isHidden ? 'Mostra importi' : 'Nascondi importi';
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={isHidden ? 'secondary' : 'ghost'}
            size="icon-sm"
            aria-label={label}
            aria-pressed={isHidden}
            onClick={toggle}
          />
        }
      >
        {isHidden ? (
          <EyeOff aria-hidden="true" strokeWidth={1.75} />
        ) : (
          <Eye aria-hidden="true" strokeWidth={1.75} />
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
