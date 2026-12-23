import { readFileSync } from 'node:fs';
import { icons } from 'lucide-react';
import { expect, it } from 'vitest';
import { categoryIcons } from '../../src/renderer/components/category-icons';

it('elenca le icone delle categorie della lucide-react installata, senza quelle di interfaccia', () => {
  const { version } = JSON.parse(
    readFileSync('node_modules/lucide-react/package.json', 'utf8'),
  ) as { version: string };
  // A different version needs `node scripts/generate-category-icons.mjs`.
  expect(
    readFileSync('src/renderer/components/category-icons.ts', 'utf8'),
  ).toContain(`from Lucide ${version}.`);
  expect(categoryIcons.filter((name) => !(name in icons))).toEqual([]);
  expect(categoryIcons).toEqual(expect.arrayContaining(['Car', 'Users']));
  expect(categoryIcons).not.toContain('AlignVerticalSpaceAround');
  expect(categoryIcons).not.toContain('ChevronDown');
});
