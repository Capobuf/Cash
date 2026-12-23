import { useState } from 'react';
import { icons } from 'lucide-react';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/components/ui/combobox';
import { InputGroupAddon } from '@/components/ui/input-group';
import { matchesSelection } from '@/components/ui/selection-field';
import { categoryIcons } from './category-icons';

// Generated for the installed lucide-react: a later one may have dropped some.
const names = categoryIcons.filter((name) => name in icons);
// Rendering them all at once takes half a second to open the list.
const PAGE = 100;
// ShoppingCart → Shopping Cart, AArrowDown → A Arrow Down
const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');

/** The Lucide icon with this name; none if lucide-react no longer has it. */
export const lucideIcon = (name?: string) =>
  name ? icons[name as keyof typeof icons] : undefined;

/** A searchable combobox over the Lucide icons for categories, loaded a page
 * at a time as the list scrolls; its X takes the icon away. */
export function IconPicker({
  id,
  value,
  disabled,
  onChange,
}: {
  id?: string;
  value?: string;
  disabled?: boolean;
  onChange: (name: string | undefined) => void;
}) {
  const Current = lucideIcon(value);
  const [limit, setLimit] = useState(PAGE);
  return (
    <Combobox<string>
      items={names}
      value={value ?? null}
      disabled={disabled}
      autoHighlight
      limit={limit}
      onOpenChange={(open) => {
        if (open) setLimit(PAGE);
      }}
      onInputValueChange={() => setLimit(PAGE)}
      itemToStringLabel={words}
      // shortcut: matches the English Lucide names only; add Italian keywords if searches miss.
      filter={(name, query) =>
        matchesSelection({ value: name, label: words(name) }, query)
      }
      onValueChange={(name) => onChange(name ?? undefined)}
    >
      <ComboboxInput
        id={id}
        className="w-full"
        placeholder="Cerca icona…"
        disabled={disabled}
        showClear={Boolean(value) && !disabled}
        triggerLabel="Mostra icone"
        clearLabel="Togli icona"
      >
        {Current ? (
          <InputGroupAddon>
            <Current />
          </InputGroupAddon>
        ) : null}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>Nessuna icona corrisponde alla ricerca.</ComboboxEmpty>
        <ComboboxList
          onScroll={(event) => {
            const list = event.currentTarget;
            if (list.scrollTop + list.clientHeight > list.scrollHeight - 200)
              setLimit((current) => Math.min(current + PAGE, names.length));
          }}
        >
          {(name: string) => {
            const Icon = icons[name as keyof typeof icons];
            return (
              <ComboboxItem key={name} value={name}>
                <Icon />
                {words(name)}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
