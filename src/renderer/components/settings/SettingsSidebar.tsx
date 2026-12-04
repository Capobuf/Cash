import { ArrowLeft } from 'lucide-react';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar';
import {
  settingsGroups,
  settingsPages,
  type SettingsLocation,
  type SettingsPage,
} from '../../settings-navigation';

// Same metrics as AppSidebar: the contextual sidebar takes its place unchanged.
const button =
  'h-8.5 gap-2.5 text-[13px] group-data-[collapsible=icon]:size-8.5! [&_svg]:size-4.5';
const iconMode = 'py-0 group-data-[collapsible=icon]:px-0';

function SettingsMenu({
  pages,
  location,
  onNavigate,
}: {
  pages: SettingsPage[];
  location: SettingsLocation;
  onNavigate: (location: SettingsLocation) => void;
}) {
  const detail =
    (location.page === 'profiles' && location.profileId) ||
    (location.page === 'integrations' && location.integration);
  return (
    <SidebarMenu className="gap-0.5 group-data-[collapsible=icon]:items-center">
      {pages.map((page) => {
        const { label, icon: Icon } = settingsPages[page];
        const active = location.page === page;
        return (
          <SidebarMenuItem key={page}>
            <SidebarMenuButton
              isActive={active}
              // A detail keeps its parent highlighted, without claiming to be it.
              aria-current={active ? (detail ? 'true' : 'page') : undefined}
              tooltip={label}
              className={button}
              onClick={() => onNavigate({ page } as SettingsLocation)}
            >
              <Icon aria-hidden="true" strokeWidth={1.75} />
              <span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

/** Replaces the main sidebar while Impostazioni is open. */
export function SettingsSidebar({
  location,
  onNavigate,
  onExit,
}: {
  location: SettingsLocation;
  onNavigate: (location: SettingsLocation) => void;
  onExit: () => void;
}) {
  const pages = Object.keys(settingsPages) as SettingsPage[];
  return (
    <Sidebar variant="inset" collapsible="icon" className="cash-sidebar">
      <SidebarHeader className="min-h-14 justify-center gap-1 px-2 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-0">
        <SidebarMenu className="group-data-[collapsible=icon]:items-center">
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Torna a Cash"
              className={`${button} text-muted-foreground`}
              onClick={onExit}
            >
              <ArrowLeft aria-hidden="true" strokeWidth={1.75} />
              <span>Torna a Cash</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <p className="px-2 pt-1 text-base font-semibold tracking-tight group-data-[collapsible=icon]:hidden">
          Impostazioni
        </p>
      </SidebarHeader>
      <SidebarContent className="gap-5.5 overscroll-contain">
        <nav aria-label="Sezioni delle impostazioni" className="contents">
          <SidebarGroup className={iconMode}>
            <SettingsMenu
              pages={pages.filter((page) => !settingsPages[page].group)}
              location={location}
              onNavigate={onNavigate}
            />
          </SidebarGroup>
          {settingsGroups.map((group) => (
            <SidebarGroup key={group} className={iconMode}>
              <SidebarGroupLabel>{group}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SettingsMenu
                  pages={pages.filter(
                    (page) => settingsPages[page].group === group,
                  )}
                  location={location}
                  onNavigate={onNavigate}
                />
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarRail
        aria-label="Riduci o espandi la barra laterale"
        title="Riduci o espandi la barra laterale (Ctrl+B)"
      />
    </Sidebar>
  );
}
