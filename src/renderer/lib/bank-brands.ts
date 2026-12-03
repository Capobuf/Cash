import type { BankName } from '../../domain/model';

// Colours taken from the logo files the user supplied (assets/banks).
// The two logos differ in kind (a box with lettering, a bare wordmark), so each
// context gets its own classes to make the lettering look the same size.
export const bankBrands: Record<
  BankName,
  {
    logo: string;
    card: string;
    /** On the card colour. */
    cardLogo: string;
    /** On the page background, with its height. */
    rowLogo: string;
    accent: string;
  }
> = {
  Fineco: {
    logo: 'assets/banks/fineco.svg',
    card: 'bg-[#00549f] text-white',
    // The card is already Fineco blue: show only the lettering, cropped from the box.
    cardLogo: '[object-view-box:inset(22.3%_8.3%_23%_9.5%)]',
    // The box makes the lettering about half the image height.
    rowLogo: 'h-4',
    accent: '#fdc82f',
  },
  Revolut: {
    logo: 'assets/banks/revolut.svg',
    card: 'bg-gradient-to-br from-neutral-800 to-neutral-950 text-white',
    // The wordmark is black: white on the dark card and the dark theme.
    cardLogo: 'invert',
    rowLogo: 'h-2.5 dark:invert',
    accent: '#ffffff',
  },
};
