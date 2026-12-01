import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonStyles } from './buttonStyles';

type Variant = keyof typeof buttonStyles;

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type='button' className={`${buttonStyles[variant]} ${className}`} {...props} />;
}

export function ButtonLink({
  to,
  variant = 'primary',
  children,
  className = '',
}: {
  to: string;
  variant?: Variant;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link to={to} className={`${buttonStyles[variant]} ${className}`}>
      {children}
    </Link>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {children}
    </div>
  );
}

export function Container({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8 ${className}`}>{children}</div>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className='text-sm font-semibold tracking-wide text-blue-600 uppercase'>{children}</p>;
}

export function SectionHeading({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className='mx-auto max-w-2xl text-center'>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 className='mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl'>{title}</h2>
      {children && <p className='mt-4 text-lg text-slate-600'>{children}</p>}
    </div>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className='border-b border-slate-200 bg-slate-50'>
      <Container className='py-10 sm:py-12'>
        <h1 className='text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl'>{title}</h1>
        {children && <p className='mt-3 max-w-2xl text-lg text-slate-600'>{children}</p>}
      </Container>
    </div>
  );
}

/** A labelled value, used in stat rows. */
export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div>
      <dt className='text-sm text-slate-500'>{label}</dt>
      <dd className='mt-1 text-lg font-semibold text-slate-900 tabular-nums'>{value}</dd>
      {hint && <dd className='text-xs text-slate-500'>{hint}</dd>}
    </div>
  );
}
