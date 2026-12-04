import type { ComponentType, SVGProps } from 'react';

/** What the settings tiles and cards draw: a Lucide icon or one of these. */
export type IconComponent = ComponentType<{
  className?: string;
  strokeWidth?: number;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

/**
 * Fatture in Cloud: the «ts» mark of its logo (fattureincloud.it), in the
 * current colour like the other icons.
 */
export function FicIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      {...props}
      viewBox="0 0 229 221"
      fill="currentColor"
      stroke="none"
    >
      <path d="M120.7,178.8c-2.6,0.4-8.1,1-11.4,1c-17.8,0-26.2-8.5-29.9-20.6c0-0.1,0-0.1-0.1-0.2c-0.2-0.8-0.5-1.6-0.7-2.4 c-0.4-1.5-0.7-3-0.9-4.5c0-0.1,0-0.2-0.1-0.3c-0.8-4.7-1-9.9-1-15.1v-20.3v-2.5v-3.1V72v-3.5v-0.3H79h17.6V31.6H76.7V4H62.8 C24.1,4,4.2,19.2,4.2,52.1v2.7v4.1v5.1v52.5v2.7v3.7v22.2c0,13.1,3,24.4,8.4,33.9l0,0c0,0,0.9,1.8,3,4.8c1.3,1.9,2.1,2.8,2.1,2.8 l0,0c11.3,14.6,29,23.9,49.7,27.4C67.4,213.9,107.9,204.4,120.7,178.8z" />
      <path d="M130.5,55.1L130.5,55.1c0,0-0.3,0.6-0.8,1.6c0,0.1-0.1,0.2-0.1,0.3c-0.3,0.8-0.7,1.8-1.2,3 c-1,2.9-1.5,5.5-1.5,5.5l0,0c-1.3,6.4-1.3,13.3,0.3,20.6c3.3,15.5,6.7,27.6,9,39.8c1.9,9.6,3.1,19.3,3.1,30.7 c0,3.9-0.4,7.6-1.1,11.2c-4,19.9-18.9,35.7-46.2,45.9l0.6,2.6c2.3,0.1,8.9,0.3,23,0.3c29.8,0,63.3-6.9,80.7-27l0,0 c0,0,0.5-0.6,1.2-1.4c0.1-0.1,0.1-0.2,0.2-0.2c0.5-0.6,1-1.3,1.5-2c1.1-1.6,1.7-2.6,1.7-2.6l0,0c4.7-7.5,7.3-16.5,7.3-27.3 c0-8.2-2.6-23.3-5.3-36.8l0,0c0,0-0.8-3.8-1.1-5.5c0,0,0,0,0,0c-2.2-10.7-4.1-19.5-4.5-22c-0.5-3.5-0.6-6.5-0.3-9.1c0,0,0,0,0-0.1 c0.1-0.9,0.2-1.7,0.4-2.4c2.2-9.3,10.4-12.2,22.1-12.1V31.6h-46.5C152.8,31.6,137.6,40.9,130.5,55.1z" />
    </svg>
  );
}

/**
 * OpenRouteService: its logo is only the «openroute service» wordmark, so the
 * icon is «ors» in the same lowercase geometric letters, drawn as strokes.
 */
export function OrsIcon({
  strokeWidth = 2,
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <circle cx="5.5" cy="12" r="4" />
      <path d="M12 16V8" />
      <path d="M12 11.6C12 9.4 13.4 8 15.6 8" />
      <path d="M22.4 9.1C21.8 8.4 20.9 8 19.9 8c-1.4 0-2.5.8-2.5 2 0 2.9 5.3 1.2 5.3 4 0 1.2-1.1 2-2.6 2-1.2 0-2.2-.4-2.9-1.1" />
    </svg>
  );
}
