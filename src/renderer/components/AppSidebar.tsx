import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar';
import { navigation, navigationGroups } from '../navigation';
import type { View } from '../types';

export function BrandLogo({ className }: { className: string }) {
  return (
    <span className={`cash-brand ${className}`} role="img" aria-label="Cash">
      <img
        src="assets/logo-light.svg"
        alt=""
        className="size-full dark:hidden"
      />
      <img
        src="assets/logo-dark.svg"
        alt=""
        className="hidden size-full dark:block"
      />
    </span>
  );
}

function NavMenu({
  views,
  view,
  onView,
}: {
  views: View[];
  view: View;
  onView: (view: View) => void;
}) {
  return (
    <SidebarMenu className="gap-0.5 group-data-[collapsible=icon]:items-center">
      {views.map((key) => {
        const { label, icon: Icon } = navigation[key];
        return (
          <SidebarMenuItem key={key}>
            <SidebarMenuButton
              isActive={view === key}
              aria-current={view === key ? 'page' : undefined}
              tooltip={label}
              className="h-8.5 gap-2.5 text-[13px] group-data-[collapsible=icon]:size-8.5! [&_svg]:size-4.5"
              onClick={() => onView(key)}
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

export function AppSidebar({
  view,
  onView,
}: {
  view: View;
  onView: (view: View) => void;
}) {
  // Icon mode: items centred in the narrow rail instead of the group padding.
  const iconMode = 'py-0 group-data-[collapsible=icon]:px-0';
  return (
    <Sidebar variant="inset" collapsible="icon" className="cash-sidebar">
      <SidebarHeader className="h-14 justify-center px-4 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-0">
        <BrandLogo className="size-7 shrink-0" />
      </SidebarHeader>
      <SidebarContent className="gap-5.5 overscroll-contain">
        <SidebarGroup className={iconMode}>
          <NavMenu views={['dashboard']} view={view} onView={onView} />
        </SidebarGroup>
        {navigationGroups.map((label) => (
          <SidebarGroup key={label} className={iconMode}>
            <SidebarGroupLabel>{label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <NavMenu
                views={(Object.keys(navigation) as View[]).filter(
                  (key) => navigation[key].group === label,
                )}
                view={view}
                onView={onView}
              />
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="group-data-[collapsible=icon]:px-0">
        <NavMenu views={['settings']} view={view} onView={onView} />
      </SidebarFooter>
      <SidebarRail
        aria-label="Riduci o espandi la barra laterale"
        title="Riduci o espandi la barra laterale (Ctrl+B)"
      />
    </Sidebar>
  );
}
