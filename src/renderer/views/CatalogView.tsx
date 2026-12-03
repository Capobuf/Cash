import { normalizeSearch, templateSearchText } from '@/lib/template-search';
import { SelectField } from '@/components/ui/selection-field';
import { BookOpen, Layers3, Pencil, Plus, Search, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { type CashDocument, type Template } from '../../domain/model';
import {
  cashDocumentSchema,
  validationErrorFromIssues,
} from '../../domain/schema';
import {
  findTemplatePackConflicts,
  materializeTemplatePack,
  parseTemplatePack,
} from '../../domain/template-pack';
import { WorkItemRow } from '@/components/WorkItemRow';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { dateIt } from '@/lib/format';
import type { AppState } from '../state';
import type { DeleteTarget } from '../types';
import { TemplateWorkspace } from '@/components/catalog/TemplateWorkspace';
import {
  type Kind,
  kindLabel,
  ReusableDialog,
  reusableDetail,
} from '@/components/catalog/ReusableDialog';
import {
  RowMenu,
  TemplatePreview,
  templateCounts,
} from '@/components/catalog/TemplatePreview';
import {
  type TemplateImportPreview,
  TemplateImportDialog,
} from '@/components/catalog/TemplateImportDialog';

type VariantFilter = 'all' | 'with' | 'without';

type ContentFilter = 'all' | Kind;

const kinds: Kind[] = ['time', 'expense', 'travel'];

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export function CatalogView({
  doc,
  appState,
  requestDelete,
}: {
  doc: CashDocument;
  appState: AppState;
  requestDelete: (target: DeleteTarget) => void;
}) {
  const [editingReusableId, setEditingReusableId] = useState<string | null>();
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>();
  const [importPreview, setImportPreview] = useState<TemplateImportPreview>();
  const [templateQuery, setTemplateQuery] = useState('');
  const [variantFilter, setVariantFilter] = useState<VariantFilter>('all');
  const [contentFilter, setContentFilter] = useState<ContentFilter>('all');
  const [previewTemplateId, setPreviewTemplateId] = useState<string>();
  const [reusableQuery, setReusableQuery] = useState('');
  const [reusableKind, setReusableKind] = useState<ContentFilter>('all');
  const importInputRef = useRef<HTMLInputElement>(null);
  const reusable = editingReusableId
    ? doc.catalog.subItems.find((entry) => entry.id === editingReusableId)
    : undefined;
  const template = editingTemplateId
    ? doc.catalog.templates.find((entry) => entry.id === editingTemplateId)
    : undefined;
  const previewTemplate = doc.catalog.templates.find(
    (entry) => entry.id === previewTemplateId,
  );
  const previewCounts = previewTemplate && templateCounts(previewTemplate);
  const filteredTemplates = useMemo(() => {
    const query = normalizeSearch(templateQuery);
    return doc.catalog.templates
      .filter((entry) => !query || templateSearchText(entry).includes(query))
      .filter((entry) => {
        const hasVariants = entry.items.some(
          (item) => item.variantGroups.length > 0,
        );
        return (
          variantFilter === 'all' ||
          (variantFilter === 'with' ? hasVariants : !hasVariants)
        );
      })
      .filter(
        (entry) =>
          contentFilter === 'all' || templateHasKind(entry, contentFilter),
      );
  }, [contentFilter, doc.catalog.templates, templateQuery, variantFilter]);
  const filteredReusable = useMemo(() => {
    const query = normalizeSearch(reusableQuery);
    return doc.catalog.subItems.filter(
      (item) =>
        (!query || normalizeSearch(item.description).includes(query)) &&
        (reusableKind === 'all' || item.kind === reusableKind),
    );
  }, [doc.catalog.subItems, reusableKind, reusableQuery]);
  const resetTemplateFilters = () => {
    setTemplateQuery('');
    setVariantFilter('all');
    setContentFilter('all');
  };

  const readImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.name.toLocaleLowerCase('it').endsWith('.json')) {
      appState.setError({
        code: 'VALIDATION',
        field: 'file',
        message: 'Seleziona un singolo file JSON.',
        action:
          'Scegli un file con estensione .json. Nessun template è stato importato.',
      });
      return;
    }
    let input: unknown;
    try {
      input = JSON.parse(await file.text());
    } catch (error) {
      appState.setError({
        code: 'VALIDATION',
        field: 'file',
        message: 'Il file selezionato non contiene JSON valido.',
        action:
          'Correggi il file e selezionalo nuovamente. Nessun template è stato importato.',
        details: [
          error instanceof Error
            ? error.message
            : 'Errore di lettura o sintassi JSON.',
        ],
      });
      return;
    }
    const parsed = parseTemplatePack(input);
    if (!parsed.ok) {
      appState.setError(parsed.error);
      return;
    }
    const conflicts = new Set(
      findTemplatePackConflicts(parsed.value, doc.catalog.templates).map(
        (conflict) => conflict.templateIndex,
      ),
    );
    appState.clearError();
    setImportPreview({
      fileName: file.name,
      pack: parsed.value,
      conflicts,
      importAnyway: {},
    });
  };

  const confirmImport = () => {
    if (!importPreview) return;
    const currentConflicts = new Set(
      findTemplatePackConflicts(importPreview.pack, doc.catalog.templates).map(
        (conflict) => conflict.templateIndex,
      ),
    );
    const selectedIndexes = importPreview.pack.templates
      .map((_, index) => index)
      .filter(
        (index) =>
          !currentConflicts.has(index) || importPreview.importAnyway[index],
      );
    if (!selectedIndexes.length) {
      setImportPreview(undefined);
      return;
    }
    const templates = materializeTemplatePack(
      importPreview.pack,
      selectedIndexes,
    );
    const candidate = structuredClone(doc);
    candidate.catalog.templates.push(...templates);
    const validation = cashDocumentSchema.safeParse(candidate);
    if (!validation.success) {
      appState.setError(validationErrorFromIssues(validation.error.issues));
      return;
    }
    if (
      !appState.mutate((document) => {
        document.catalog.templates.push(...templates);
      })
    )
      return;
    setImportPreview(undefined);
  };

  if (editingTemplateId !== undefined) {
    return (
      <TemplateWorkspace
        key={editingTemplateId ?? 'new'}
        source={template}
        reusableItems={doc.catalog.subItems}
        appState={appState}
        onClose={() => setEditingTemplateId(undefined)}
        onSave={(value) => {
          if (
            !appState.mutate((document) => {
              if (template) {
                const index = document.catalog.templates.findIndex(
                  (entry) => entry.id === template.id,
                );
                document.catalog.templates[index] = value;
              } else {
                document.catalog.templates.push(value);
              }
            })
          )
            return;
          setEditingTemplateId(undefined);
        }}
      />
    );
  }

  return (
    <>
      <Tabs defaultValue="templates" className="space-y-4">
        <TabsList>
          <TabsTrigger value="templates">
            <BookOpen />
            Template
          </TabsTrigger>
          <TabsTrigger value="subitems">
            <Layers3 />
            Elementi singoli
          </TabsTrigger>
        </TabsList>

        <TabsContent value="templates">
          <Card>
            <CardContent className="space-y-4">
              {/* One toolbar for search, filters and actions (shadcn studio datatable-advanced-01). */}
              <div className="flex flex-wrap items-center gap-2">
                {doc.catalog.templates.length ? (
                  <>
                    <InputGroup className="min-w-64 flex-1 sm:max-w-md">
                      <InputGroupAddon>
                        <Search />
                      </InputGroupAddon>
                      <InputGroupInput
                        type="search"
                        value={templateQuery}
                        onChange={(event) =>
                          setTemplateQuery(event.target.value)
                        }
                        placeholder="Cerca template..."
                        aria-label="Cerca template"
                      />
                    </InputGroup>
                    <SelectField
                      aria-label="Filtra per varianti"
                      value={variantFilter}
                      onValueChange={(value) =>
                        setVariantFilter(value as VariantFilter)
                      }
                      options={[
                        { value: 'all', label: 'Varianti: Tutti' },
                        { value: 'with', label: 'Con varianti' },
                        { value: 'without', label: 'Senza varianti' },
                      ]}
                    />
                    <SelectField
                      aria-label="Filtra per contenuto"
                      value={contentFilter}
                      onValueChange={(value) =>
                        setContentFilter(value as ContentFilter)
                      }
                      options={[
                        { value: 'all', label: 'Contenuto: Tutti' },
                        { value: 'time', label: 'Attività' },
                        { value: 'expense', label: 'Spese' },
                        { value: 'travel', label: 'Trasferte' },
                      ]}
                    />
                  </>
                ) : null}
                <div className="ml-auto flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => importInputRef.current?.click()}
                  >
                    <Upload />
                    Importa
                  </Button>
                  <Button onClick={() => setEditingTemplateId(null)}>
                    <Plus />
                    Nuovo template
                  </Button>
                </div>
              </div>
              {doc.catalog.templates.length ? (
                <DataTable
                  preferencesKey="catalog-templates"
                  pageResetKey={JSON.stringify([
                    templateQuery,
                    variantFilter,
                    contentFilter,
                  ])}
                  data={filteredTemplates}
                  searchable={false}
                  getRowKey={(entry) => entry.id}
                  initialSort={{ id: 'name', direction: 'asc' }}
                  onRowClick={(entry) => setPreviewTemplateId(entry.id)}
                  getRowAriaLabel={(entry) => `Anteprima di ${entry.name}`}
                  emptyMessage={
                    <>
                      Nessun template corrisponde alla ricerca o ai filtri.{' '}
                      <Button
                        variant="link"
                        className="h-auto p-0"
                        onClick={resetTemplateFilters}
                      >
                        Reimposta filtri
                      </Button>
                    </>
                  }
                  columns={[
                    {
                      id: 'name',
                      header: 'Template',
                      value: (entry) => entry.name,
                      className: 'font-medium',
                    },
                    {
                      id: 'content',
                      header: 'Contenuto',
                      value: (entry) =>
                        kinds
                          .filter((kind) => templateHasKind(entry, kind))
                          .map(kindLabel)
                          .join(', '),
                      cell: (entry) => (
                        <span className="flex gap-1">
                          {kinds
                            .filter((kind) => templateHasKind(entry, kind))
                            .map((kind) => (
                              <Badge key={kind} variant="outline">
                                {kindLabel(kind)}
                              </Badge>
                            ))}
                        </span>
                      ),
                    },
                    {
                      id: 'items',
                      header: 'Voci',
                      value: (entry) => templateCounts(entry).items,
                      className: 'text-right tabular-nums',
                      headClassName: 'text-right',
                    },
                    {
                      id: 'included',
                      header: 'Inclusi',
                      value: (entry) => templateCounts(entry).included,
                      className: 'text-right tabular-nums',
                      headClassName: 'text-right',
                    },
                    {
                      id: 'variants',
                      header: 'Varianti',
                      value: (entry) => templateCounts(entry).variants,
                      className: 'text-right tabular-nums',
                      headClassName: 'text-right',
                    },
                    {
                      id: 'updated',
                      header: 'Modificato',
                      value: (entry) => entry.updatedAt,
                      cell: (entry) => dateIt(entry.updatedAt),
                      className: 'text-muted-foreground tabular-nums',
                    },
                    {
                      id: 'actions',
                      header: 'Azioni',
                      value: () => undefined,
                      sortable: false,
                      configurable: false,
                      cell: (entry) => (
                        <span className="flex justify-end gap-1">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Apri e modifica ${entry.name}`}
                            title="Apri e modifica"
                            onClick={() => setEditingTemplateId(entry.id)}
                          >
                            <Pencil />
                          </Button>
                          <RowMenu
                            label={entry.name}
                            onEdit={() => setEditingTemplateId(entry.id)}
                            onDelete={() =>
                              requestDelete({
                                kind: 'template',
                                id: entry.id,
                                label: entry.name,
                              })
                            }
                          />
                        </span>
                      ),
                    },
                  ]}
                />
              ) : (
                <Empty
                  title="Crea il tuo primo template"
                  description="Parti da una voce e aggiungi le attività che compongono il lavoro."
                  actionLabel="Crea template"
                  onAction={() => setEditingTemplateId(null)}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="subitems">
          <Card>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {doc.catalog.subItems.length ? (
                  <>
                    <InputGroup className="min-w-64 flex-1 sm:max-w-md">
                      <InputGroupAddon>
                        <Search />
                      </InputGroupAddon>
                      <InputGroupInput
                        type="search"
                        value={reusableQuery}
                        onChange={(event) =>
                          setReusableQuery(event.target.value)
                        }
                        placeholder="Cerca elementi..."
                        aria-label="Cerca elementi singoli"
                      />
                    </InputGroup>
                    <SelectField
                      aria-label="Filtra elementi per tipo"
                      value={reusableKind}
                      onValueChange={(value) =>
                        setReusableKind(value as ContentFilter)
                      }
                      options={[
                        { value: 'all', label: 'Tutti i tipi' },
                        { value: 'time', label: 'Attività' },
                        { value: 'expense', label: 'Spese' },
                        { value: 'travel', label: 'Trasferte' },
                      ]}
                    />
                  </>
                ) : null}
                <Button
                  className="ml-auto"
                  variant="outline"
                  onClick={() => setEditingReusableId(null)}
                >
                  <Plus />
                  Nuovo elemento
                </Button>
              </div>
              {doc.catalog.subItems.length ? (
                <>
                  {filteredReusable.length ? (
                    <div className="space-y-2">
                      {filteredReusable.map((item) => (
                        <WorkItemRow
                          key={item.id}
                          kind={item.kind}
                          description={item.description}
                          detail={reusableDetail(item)}
                          onClick={() => setEditingReusableId(item.id)}
                          action={
                            <RowMenu
                              label={item.description}
                              onEdit={() => setEditingReusableId(item.id)}
                              onDelete={() =>
                                requestDelete({
                                  kind: 'catalog',
                                  id: item.id,
                                  label: item.description,
                                })
                              }
                            />
                          }
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed px-4 py-10 text-center">
                      <p className="font-medium">
                        Nessun elemento corrisponde alla ricerca o al filtro.
                      </p>
                      <Button
                        className="mt-3"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setReusableQuery('');
                          setReusableKind('all');
                        }}
                      >
                        Reimposta filtri
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <Empty
                  title="Nessun elemento singolo"
                  description="Puoi crearne uno qui o salvarlo da un preventivo."
                  actionLabel="Nuovo elemento"
                  onAction={() => setEditingReusableId(null)}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Row click opens a read-only preview (shadcnblocks project-list4, product-quick-view6). */}
      <Sheet
        open={!!previewTemplate}
        onOpenChange={(open) => {
          if (!open) setPreviewTemplateId(undefined);
        }}
      >
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          <SheetHeader className="pr-12">
            <SheetTitle>{previewTemplate?.name}</SheetTitle>
            {previewCounts ? (
              <SheetDescription>
                {plural(previewCounts.items, 'voce', 'voci')} ·{' '}
                {plural(previewCounts.included, 'incluso', 'inclusi')} ·{' '}
                {plural(previewCounts.variants, 'variante', 'varianti')}
              </SheetDescription>
            ) : null}
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1">
            <div className="px-4 pb-6">
              {previewTemplate ? (
                <TemplatePreview template={previewTemplate} />
              ) : null}
            </div>
          </ScrollArea>
          <SheetFooter>
            <Button
              onClick={() => {
                setEditingTemplateId(previewTemplateId);
                setPreviewTemplateId(undefined);
              }}
            >
              <Pencil />
              Apri e modifica
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {editingReusableId !== undefined ? (
        <ReusableDialog
          key={editingReusableId ?? 'new'}
          value={reusable}
          onClose={() => setEditingReusableId(undefined)}
          onSave={(value) => {
            if (
              !appState.mutate((document) => {
                if (reusable) {
                  const index = document.catalog.subItems.findIndex(
                    (entry) => entry.id === reusable.id,
                  );
                  document.catalog.subItems[index] = value;
                } else {
                  document.catalog.subItems.push(value);
                }
              })
            )
              return;
            setEditingReusableId(undefined);
          }}
        />
      ) : null}

      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => {
          void readImportFile(event);
        }}
      />

      {importPreview ? (
        <TemplateImportDialog
          preview={importPreview}
          onChange={(templateIndex, importAnyway) =>
            setImportPreview((current) =>
              current
                ? {
                    ...current,
                    importAnyway: {
                      ...current.importAnyway,
                      [templateIndex]: importAnyway,
                    },
                  }
                : current,
            )
          }
          onClose={() => setImportPreview(undefined)}
          onImport={confirmImport}
        />
      ) : null}
    </>
  );
}

function templateHasKind(template: Template, kind: Kind): boolean {
  return template.items.some(
    (item) =>
      item.subItems.some((subItem) => subItem.kind === kind) ||
      item.variantGroups.some((group) =>
        group.options.some((option) =>
          option.subItems.some((subItem) => subItem.kind === kind),
        ),
      ),
  );
}

function Empty({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="grid min-h-64 place-items-center rounded-lg border border-dashed text-center">
      <div>
        <BookOpen className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-3 font-medium">{title}</p>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        <Button className="mt-4" size="sm" onClick={onAction}>
          <Plus />
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}
