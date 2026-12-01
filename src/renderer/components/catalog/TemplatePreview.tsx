import { MoreHorizontal } from 'lucide-react';
import {
  type ReusableSubItem,
  type SubItemDefinition,
  type Template,
} from '../../../domain/model';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { eur, hours } from '@/lib/format';
import { kindLabel } from './ReusableDialog';

export function templateCounts(template: Template) {
  return {
    items: template.items.length,
    included: template.items.reduce(
      (sum, item) => sum + item.subItems.length,
      0,
    ),
    variants: template.items.reduce(
      (sum, item) => sum + item.variantGroups.length,
      0,
    ),
  };
}

export function TemplatePreview({ template }: { template: Template }) {
  return (
    <div className="space-y-5">
      {template.items.map((item) => (
        <section
          key={item.id}
          className="space-y-3 border-border/70 [&+section]:border-t [&+section]:pt-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="font-medium">{item.name}</h3>
            {item.referencePrice ? (
              <p className="text-xs text-muted-foreground">
                Prezzo di riferimento:{' '}
                <span className="font-medium text-foreground">
                  {eur(item.referencePrice.amount)}
                </span>{' '}
                · {formatReferencePeriod(item.referencePrice.period)}
              </p>
            ) : null}
          </div>

          <div>
            <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Sempre inclusi
            </h4>
            {item.subItems.length ? (
              <ul className="mt-2 space-y-1.5">
                {item.subItems.map((subItem) => (
                  <PreviewSubItem key={subItem.id} item={subItem} />
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-sm text-muted-foreground">
                Nessun elemento sempre incluso.
              </p>
            )}
          </div>

          {item.variantGroups.length ? (
            <div>
              <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Varianti
              </h4>
              <div className="mt-2 space-y-4">
                {item.variantGroups.map((group) => (
                  <div key={group.id}>
                    <p className="text-sm font-medium">{group.name}</p>
                    {/* Options side by side for comparison (shadcnblocks compare-products1). */}
                    <div className="mt-1.5 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
                      {group.options.map((option) => (
                        <div
                          key={option.id}
                          className="rounded-lg border p-2.5"
                        >
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                            {option.name}
                            {group.defaultOptionId === option.id ? (
                              <Badge variant="outline">Predefinita</Badge>
                            ) : null}
                          </p>
                          {option.subItems.length ? (
                            <ul className="mt-1.5 space-y-1">
                              {option.subItems.map((subItem, index) => (
                                <PreviewSubItem
                                  key={`${option.id}-${index}`}
                                  item={subItem}
                                />
                              ))}
                            </ul>
                          ) : (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Nessun contenuto aggiuntivo.
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}

function PreviewSubItem({
  item,
}: {
  item: ReusableSubItem | SubItemDefinition;
}) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <Badge variant="outline">{kindLabel(item.kind)}</Badge>
      <span>{item.description}</span>
      <span className="text-xs text-muted-foreground">
        · {previewSubItemDetail(item)}
      </span>
    </li>
  );
}

function formatReferencePeriod(period: string): string {
  return new Intl.DateTimeFormat('it-IT', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${period}-01T00:00:00`));
}

function previewSubItemDetail(
  item: ReusableSubItem | SubItemDefinition,
): string {
  if (item.kind === 'time') return hours(item.minutes);
  if (item.kind === 'expense') return eur(item.amount);
  const details = [
    item.roundTrip ? 'A/R' : 'Solo andata',
    `${item.occurrences} ${item.occurrences === 1 ? 'occorrenza' : 'occorrenze'}`,
  ];
  if (item.distanceKmPerOccurrence !== undefined)
    details.push(`${item.distanceKmPerOccurrence} km/occorrenza`);
  if (item.travelMinutesPerOccurrence !== undefined)
    details.push(`${hours(item.travelMinutesPerOccurrence)}/occorrenza`);
  return details.join(' · ');
}

export function RowMenu({
  label,
  onEdit,
  onDelete,
}: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Azioni per ${label}`}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>Apri e modifica</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          Elimina
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
