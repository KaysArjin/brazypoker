const paths = {
  invite: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20c0-3.5 3-6 7-6s7 2.5 7 6M19 8v6M16 11h6',
  ledger: 'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21ZM9 8h6M9 12h6',
  history: 'M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5M3.5 3.5v5h5M12 7.5V12l3 2',
  options: 'M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  close: 'M6 6l12 12M18 6 6 18',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
};

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}
