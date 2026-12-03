import {
  ChartNoAxesCombined,
  ChartPie,
  FileText,
  House,
  LibraryBig,
  List,
  Settings,
  Tags,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { View } from './types';

export const navigationGroups = ['Preventivazione', 'Finanze'] as const;

interface Destination {
  label: string;
  icon: LucideIcon;
  /** Sidebar heading and breadcrumb; none for Panoramica and Impostazioni. */
  group?: (typeof navigationGroups)[number];
  /** The view reads the shared year: the header shows its selector. */
  usesYear?: boolean;
  description?: string;
}

/** Single source for sidebar entries, page titles, breadcrumbs and the year selector. */
export const navigation: Record<View, Destination> = {
  dashboard: { label: 'Panoramica', icon: House, usesYear: true },
  quotes: { label: 'Preventivi', icon: FileText, group: 'Preventivazione' },
  clients: {
    label: 'Clienti',
    icon: UsersRound,
    group: 'Preventivazione',
    description: 'Clienti Fatture in Cloud e sedi correlate',
  },
  catalog: { label: 'Catalogo', icon: LibraryBig, group: 'Preventivazione' },
  'financial-analysis': {
    label: 'Situazione finanziaria',
    icon: ChartNoAxesCombined,
    group: 'Finanze',
    usesYear: true,
  },
  'bank-summary': {
    label: 'Analisi spese',
    icon: ChartPie,
    group: 'Finanze',
    usesYear: true,
  },
  'bank-movements': {
    label: 'Movimenti',
    icon: List,
    group: 'Finanze',
    usesYear: true,
  },
  'bank-categories': {
    label: 'Categorie e regole',
    icon: Tags,
    group: 'Finanze',
  },
  settings: { label: 'Impostazioni', icon: Settings },
};
