const base =
  'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

export const buttonStyles = {
  primary: `${base} bg-slate-900 text-white shadow-sm hover:bg-slate-700 focus-visible:outline-slate-900`,
  secondary: `${base} bg-white text-slate-900 ring-1 ring-slate-300 ring-inset hover:bg-slate-50 focus-visible:outline-slate-900`,
  ghost: `${base} text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-900`,
};
