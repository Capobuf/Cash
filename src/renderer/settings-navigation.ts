import {
  Blocks,
  CalendarRange,
  CarFront,
  Landmark,
  LayoutGrid,
  MapPin,
  Settings2,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { CashDocument } from '../domain/model';
import type { View } from './types';

export const settingsGroups = [
  'Attività professionale',
  'Finanze',
  'Sistema',
] as const;

export type SettingsPage =
  | 'overview'
  | 'profiles'
  | 'costs'
  | 'vehicles'
  | 'sites'
  | 'bank-accounts'
  | 'integrations'
  | 'data'
  | 'application';

export const integrationIds = ['fic', 'ors'] as const;
export type IntegrationId = (typeof integrationIds)[number];

/** Where Impostazioni is: a page, and for some pages one of its details. */
export type SettingsLocation =
  | {
      page: Exclude<SettingsPage, 'profiles' | 'integrations'>;
    }
  | { page: 'profiles'; profileId?: string }
  | { page: 'integrations'; integration?: IntegrationId };

/** The screen «Torna a Cash» returns to, with the context worth restoring. */
export interface SettingsReturn {
  view: Exclude<View, 'settings'>;
  quoteId?: string;
}

interface SettingsDestination {
  label: string;
  icon: LucideIcon;
  /** Sidebar heading; none for Panoramica. */
  group?: (typeof settingsGroups)[number];
}

/** Single source for the settings sidebar, page titles and breadcrumbs. */
export const settingsPages: Record<SettingsPage, SettingsDestination> = {
  overview: { label: 'Panoramica', icon: LayoutGrid },
  profiles: {
    label: 'Profili annuali',
    icon: CalendarRange,
    group: 'Attività professionale',
  },
  costs: {
    label: 'Costi aziendali',
    icon: Wallet,
    group: 'Attività professionale',
  },
  vehicles: {
    label: 'Veicoli e trasferte',
    icon: CarFront,
    group: 'Attività professionale',
  },
  sites: { label: 'Sedi', icon: MapPin, group: 'Attività professionale' },
  'bank-accounts': { label: 'Conti bancari', icon: Landmark, group: 'Finanze' },
  integrations: { label: 'Integrazioni', icon: Blocks, group: 'Sistema' },
  data: { label: 'Dati e backup', icon: ShieldCheck, group: 'Sistema' },
  application: { label: 'Applicazione', icon: Settings2, group: 'Sistema' },
};

export const integrationLabels: Record<IntegrationId, string> = {
  fic: 'Fatture in Cloud',
  ors: 'OpenRouteService',
};

const pages = Object.keys(settingsPages) as SettingsPage[];
const views: readonly View[] = [
  'dashboard',
  'quotes',
  'clients',
  'catalog',
  'financial-analysis',
  'bank-summary',
  'bank-movements',
  'bank-categories',
];

/** Destinations of the former tabs, for callers that still name them. */
const legacyTabs: Record<string, SettingsLocation> = {
  planning: { page: 'vehicles' },
  resources: { page: 'costs' },
};

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;

/**
 * Reads a location from a history entry or a caller: anything unknown becomes
 * Panoramica, never an empty screen.
 */
export function parseSettingsLocation(value: unknown): SettingsLocation {
  if (typeof value === 'string')
    return (
      legacyTabs[value] ??
      (pages.includes(value as SettingsPage)
        ? parseSettingsLocation({ page: value })
        : { page: 'overview' })
    );
  const entry = record(value);
  const page = entry?.page;
  if (page === 'profiles')
    return typeof entry?.profileId === 'string'
      ? { page, profileId: entry.profileId }
      : { page };
  if (page === 'integrations')
    return integrationIds.includes(entry?.integration as IntegrationId)
      ? { page, integration: entry!.integration as IntegrationId }
      : { page };
  if (typeof page === 'string' && pages.includes(page as SettingsPage))
    return {
      page: page as Exclude<SettingsPage, 'profiles' | 'integrations'>,
    };
  return { page: 'overview' };
}

export function parseSettingsReturn(value: unknown): SettingsReturn {
  const entry = record(value);
  const view = entry?.view;
  if (typeof view !== 'string' || !views.includes(view as View))
    return { view: 'dashboard' };
  return typeof entry?.quoteId === 'string'
    ? { view: view as SettingsReturn['view'], quoteId: entry.quoteId }
    : { view: view as SettingsReturn['view'] };
}

/**
 * Drops details whose record no longer exists in this archive, or that were
 * opened in another archive (`archiveId`, the documentId of the entry).
 */
export function resolveSettingsLocation(
  location: SettingsLocation,
  doc: CashDocument,
  archiveId?: unknown,
): SettingsLocation {
  if (
    location.page === 'profiles' &&
    location.profileId &&
    (archiveId !== doc.documentId ||
      !doc.profiles.some((profile) => profile.id === location.profileId))
  )
    return { page: 'profiles' };
  return location;
}

/** The return target, without a quote that belongs to another archive or is gone. */
export function resolveSettingsReturn(
  target: SettingsReturn,
  doc: CashDocument,
  archiveId?: unknown,
): SettingsReturn {
  return target.quoteId &&
    (archiveId !== doc.documentId ||
      !doc.quotes.some((quote) => quote.id === target.quoteId))
    ? { view: target.view }
    : target;
}

export function settingsDetail(
  location: SettingsLocation,
  doc: CashDocument,
): string | undefined {
  if (location.page === 'profiles' && location.profileId) {
    const profile = doc.profiles.find(
      (entry) => entry.id === location.profileId,
    );
    return profile ? `Profilo ${profile.year}` : undefined;
  }
  if (location.page === 'integrations' && location.integration)
    return integrationLabels[location.integration];
  return undefined;
}

/** Stable key of a location: one per screen, for focus and animations. */
export function settingsLocationKey(location: SettingsLocation): string {
  return location.page === 'profiles'
    ? `profiles:${location.profileId ?? ''}`
    : location.page === 'integrations'
      ? `integrations:${location.integration ?? ''}`
      : location.page;
}
