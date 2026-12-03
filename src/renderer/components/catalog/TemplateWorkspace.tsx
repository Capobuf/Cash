import { ArrowLeft, Plus, Save } from 'lucide-react';
import { useState } from 'react';
import { cloneReusableSubItem } from '../../../domain/catalog';
import { parseDecimalInput } from '../../../domain/decimal';
import {
  meta,
  touch,
  type ReusableSubItem,
  type SubItemDefinition,
  type Template,
} from '../../../domain/model';
import {
  convertLegacyTemplateItem,
  legacyEditorView,
  type LegacyTemplateItem,
} from '../../../domain/legacy-templates';
import { templateIssues } from '../../../domain/template-steps';
import { DefinitionDialog } from '@/components/quotes/DefinitionDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { decimalInputValue } from '@/lib/format';
import type { AppState } from '../../state';
import { TemplateItemCard } from './TemplateItemCard';
import {
  type Kind,
  ReusableDialog,
  ReusablePickerDialog,
} from './ReusableDialog';

type BaseEditor = { itemIndex: number; subIndex?: number; initialKind?: Kind };

// shortcut: edits the schema-13 view of each voce; replaced by the Builder/Lista editor (issue #102, Fase 2).
type Draft = Omit<Template, 'items'> & { items: LegacyTemplateItem[] };

type DefinitionEditor = {
  itemIndex: number;
  groupIndex: number;
  optionIndex: number;
  definitionIndex?: number;
  initialKind?: SubItemDefinition['kind'];
};

export function TemplateWorkspace({
  source,
  reusableItems,
  appState,
  onClose,
  onSave,
}: {
  source?: Template;
  reusableItems: ReusableSubItem[];
  appState: AppState;
  onClose: () => void;
  onSave: (template: Template) => void;
}) {
  const [initialDraft] = useState<Draft | undefined>(() => {
    if (!source)
      return {
        ...meta(),
        name: '',
        parameters: [],
        references: [],
        items: [{ ...meta(), name: '', subItems: [], variantGroups: [] }],
      };
    const items = source.items.map(legacyEditorView);
    return items.every(Boolean)
      ? { ...structuredClone(source), items: items as LegacyTemplateItem[] }
      : undefined;
  });
  const [draft, setDraft] = useState<Draft | undefined>(() =>
    structuredClone(initialDraft),
  );
  const [baseEditor, setBaseEditor] = useState<BaseEditor>();
  const [definitionEditor, setDefinitionEditor] = useState<DefinitionEditor>();
  const [pickerItemIndex, setPickerItemIndex] = useState<number>();
  const [focusedItemId, setFocusedItemId] = useState<string>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);

  const close = () => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  if (!draft)
    return (
      <div className="space-y-5">
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft />
          Catalogo
        </Button>
        <p className="mx-auto max-w-5xl text-sm text-muted-foreground">
          “{source?.name}” usa passaggi (condizioni, scelte multiple, parametri
          o riferimenti) che questo editor non può mostrare senza perdere
          informazioni: resta disponibile per i preventivi.
        </p>
      </div>
    );

  const updateDraft = (mutate: (next: Draft) => void) => {
    setDraft((current) => {
      const next = structuredClone(current!);
      mutate(next);
      touch(next);
      return next;
    });
  };

  const save = () => {
    if (
      !draft.name.trim() ||
      !draft.items.length ||
      draft.items.some((item) => !item.name.trim())
    ) {
      appState.setError({
        code: 'VALIDATION',
        message: 'Nome del template e nomi delle voci sono obbligatori.',
      });
      return;
    }
    const prepared = structuredClone(draft);
    for (const item of prepared.items) {
      const issues = templateIssues({
        parameters: prepared.parameters,
        references: prepared.references,
        items: [convertLegacyTemplateItem(item)],
      });
      if (issues.length) {
        appState.setError({
          code: 'VALIDATION',
          field: 'template.items',
          message: `Voce “${item.name}”: ${issues[0]}`,
          details: issues,
        });
        return;
      }
      const hasWork =
        item.subItems.some(
          (sub) => sub.kind === 'time' || sub.kind === 'travel',
        ) ||
        item.variantGroups.some((group) =>
          group.options.some((option) =>
            option.subItems.some(
              (sub) => sub.kind === 'time' || sub.kind === 'travel',
            ),
          ),
        );
      if (!hasWork) {
        appState.setError({
          code: 'VALIDATION',
          field: 'template.items',
          message: `La voce “${item.name}” deve includere almeno un’attività o una Trasferta, di base o in una variante.`,
        });
        return;
      }
      const referenceAmount = item.referencePrice
        ? parseDecimalInput(decimalInputValue(item.referencePrice.amount), 2)
        : undefined;
      if (referenceAmount && !referenceAmount.ok) {
        appState.setError({
          ...referenceAmount.error,
          field: 'template.items.referencePrice',
        });
        return;
      }
      if (
        item.referencePrice &&
        (!referenceAmount || !item.referencePrice.period)
      ) {
        appState.setError({
          code: 'VALIDATION',
          field: 'template.items.referencePrice',
          message: `Completa importo e mese del prezzo di riferimento per “${item.name}”, oppure rimuovilo.`,
        });
        return;
      }
      if (item.referencePrice && referenceAmount?.ok)
        item.referencePrice.amount = referenceAmount.value;
    }
    onSave({
      ...prepared,
      items: prepared.items.map(convertLegacyTemplateItem),
      name: prepared.name.trim(),
      updatedAt: new Date().toISOString(),
    });
  };

  const baseValue = baseEditor
    ? draft.items[baseEditor.itemIndex]?.subItems[baseEditor.subIndex ?? -1]
    : undefined;
  const definitionValue = definitionEditor
    ? draft.items[definitionEditor.itemIndex]?.variantGroups[
        definitionEditor.groupIndex
      ]?.options[definitionEditor.optionIndex]?.subItems[
        definitionEditor.definitionIndex ?? -1
      ]
    : undefined;

  return (
    <div className="space-y-5">
      <div className="sticky top-14 z-10 -mx-6 flex items-center gap-4 border-y bg-background/95 px-6 py-3 backdrop-blur 2xl:-mx-8 2xl:px-8">
        <Button variant="ghost" size="sm" onClick={close}>
          <ArrowLeft />
          Catalogo
        </Button>
        <div className="h-6 w-px bg-border" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">Template</p>
          <p className="truncate font-medium">
            {draft.name.trim() || 'Senza nome'}
          </p>
        </div>
        <Button variant="outline" onClick={close}>
          Annulla
        </Button>
        <Button onClick={save}>
          <Save />
          Salva template
        </Button>
      </div>

      <div className="mx-auto max-w-5xl space-y-5">
        <Field>
          <FieldLabel htmlFor="template-name">Nome template</FieldLabel>
          <Input
            id="template-name"
            className="h-11 text-lg font-medium"
            value={draft.name}
            onChange={(event) =>
              updateDraft((next) => {
                next.name = event.target.value;
              })
            }
            placeholder="es. Configurazione server"
            autoFocus
          />
          <FieldDescription>
            Nome con cui lo troverai nel Catalogo. Le modifiche valgono solo per
            i preventivi creati successivamente.
          </FieldDescription>
        </Field>

        <div className="space-y-4">
          {draft.items.map((item, itemIndex) => (
            <TemplateItemCard
              key={item.id}
              item={item}
              itemIndex={itemIndex}
              focusName={focusedItemId === item.id}
              canDelete={draft.items.length > 1}
              hasReusableItems={reusableItems.length > 0}
              onRename={(name) =>
                updateDraft((next) => {
                  touch(next.items[itemIndex]!).name = name;
                })
              }
              onDelete={() =>
                updateDraft((next) => {
                  next.items.splice(itemIndex, 1);
                })
              }
              onReferenceChange={(referencePrice) =>
                updateDraft((next) => {
                  if (referencePrice)
                    touch(next.items[itemIndex]!).referencePrice =
                      referencePrice;
                  else delete touch(next.items[itemIndex]!).referencePrice;
                })
              }
              onEditSub={(subIndex) => setBaseEditor({ itemIndex, subIndex })}
              onAddSub={(initialKind) =>
                setBaseEditor({ itemIndex, initialKind })
              }
              onAddReusable={() => setPickerItemIndex(itemIndex)}
              onVariantsChange={(groups) =>
                updateDraft((next) => {
                  touch(next.items[itemIndex]!).variantGroups = groups;
                })
              }
              onDefinition={(
                groupIndex,
                optionIndex,
                definitionIndex,
                initialKind,
              ) => {
                setDefinitionEditor({
                  itemIndex,
                  groupIndex,
                  optionIndex,
                  definitionIndex,
                  initialKind,
                });
              }}
            />
          ))}

          <Button
            variant="outline"
            onClick={() => {
              const item = {
                ...meta(),
                name: '',
                subItems: [],
                variantGroups: [],
              };
              updateDraft((next) => {
                next.items.push(item);
              });
              setFocusedItemId(item.id);
            }}
          >
            <Plus />
            Aggiungi nuova voce
          </Button>
        </div>
      </div>

      {baseEditor ? (
        <ReusableDialog
          key={`${baseEditor.itemIndex}-${baseEditor.subIndex ?? 'new'}-${baseEditor.initialKind ?? 'existing'}`}
          value={baseValue}
          initialKind={baseEditor.initialKind}
          lockKind={Boolean(baseValue || baseEditor.initialKind)}
          title={
            baseEditor.initialKind === 'time' ? 'Aggiungi attività' : undefined
          }
          onClose={() => setBaseEditor(undefined)}
          onSave={(value) => {
            updateDraft((next) => {
              const subItems = touch(
                next.items[baseEditor.itemIndex]!,
              ).subItems;
              if (baseEditor.subIndex === undefined) subItems.push(value);
              else subItems[baseEditor.subIndex] = value;
            });
            setBaseEditor(undefined);
          }}
          onDelete={
            baseEditor.subIndex === undefined
              ? undefined
              : () => {
                  updateDraft((next) => {
                    touch(next.items[baseEditor.itemIndex]!).subItems.splice(
                      baseEditor.subIndex!,
                      1,
                    );
                  });
                  setBaseEditor(undefined);
                }
          }
        />
      ) : null}

      {definitionEditor ? (
        <DefinitionDialog
          key={`${definitionEditor.itemIndex}-${definitionEditor.groupIndex}-${definitionEditor.optionIndex}-${definitionEditor.definitionIndex ?? 'new'}-${definitionEditor.initialKind ?? 'any'}`}
          value={definitionValue}
          initialKind={definitionEditor.initialKind}
          lockKind={Boolean(definitionValue || definitionEditor.initialKind)}
          onClose={() => setDefinitionEditor(undefined)}
          onSave={(value) => {
            updateDraft((next) => {
              const subItems = touch(
                touch(
                  touch(next.items[definitionEditor.itemIndex]!).variantGroups[
                    definitionEditor.groupIndex
                  ]!,
                ).options[definitionEditor.optionIndex]!,
              ).subItems;
              if (definitionEditor.definitionIndex === undefined)
                subItems.push(value);
              else subItems[definitionEditor.definitionIndex] = value;
            });
            setDefinitionEditor(undefined);
          }}
          onDelete={
            definitionEditor.definitionIndex === undefined
              ? undefined
              : () => {
                  updateDraft((next) => {
                    touch(
                      touch(
                        touch(next.items[definitionEditor.itemIndex]!)
                          .variantGroups[definitionEditor.groupIndex]!,
                      ).options[definitionEditor.optionIndex]!,
                    ).subItems.splice(definitionEditor.definitionIndex!, 1);
                  });
                  setDefinitionEditor(undefined);
                }
          }
        />
      ) : null}

      {pickerItemIndex !== undefined ? (
        <ReusablePickerDialog
          items={reusableItems}
          onClose={() => setPickerItemIndex(undefined)}
          onSelect={(item) => {
            updateDraft((next) => {
              touch(next.items[pickerItemIndex]!).subItems.push(
                cloneReusableSubItem(item),
              );
            });
            setPickerItemIndex(undefined);
          }}
        />
      ) : null}

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Scartare le modifiche al template?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Le modifiche non salvate andranno perse.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continua a modificare</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onClose}>
              Scarta modifiche
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
