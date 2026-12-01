import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { GITHUB_URL } from '../siteConfig';
import { Container } from './ui';

const groups = [
  {
    title: 'Product',
    links: [
      { to: '/create', label: 'Create' },
      { to: '/scan', label: 'Scan' },
      { to: '/compare', label: 'Compare with QR' },
      { to: '/how-it-works', label: 'How it works' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { to: '/labs', label: 'Labs' },
      { href: GITHUB_URL, label: 'Source code' },
      { href: `${GITHUB_URL}#how-an-rqr-code-works-format-v3`, label: 'Format overview' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className='border-t border-slate-200 bg-slate-50'>
      <Container className='grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-4'>
        <div className='lg:col-span-2'>
          <Logo />
          <p className='mt-4 max-w-sm text-sm text-slate-600'>
            Colour 2D codes that hold more in less space. Codes are created and read entirely in
            your browser — nothing you type or scan is uploaded.
          </p>
        </div>
        {groups.map((group) => (
          <div key={group.title}>
            <h3 className='text-sm font-semibold text-slate-900'>{group.title}</h3>
            <ul className='mt-3 space-y-2'>
              {group.links.map((link) => (
                <li key={link.label}>
                  {'to' in link && link.to ? (
                    <Link to={link.to} className='text-sm text-slate-600 hover:text-slate-900'>
                      {link.label}
                    </Link>
                  ) : (
                    <a
                      href={link.href}
                      className='text-sm text-slate-600 hover:text-slate-900'
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      {link.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Container>
      <div className='border-t border-slate-200'>
        <Container className='py-6 text-xs text-slate-500'>
          {/* Hidden entry to the developer workbench: looks like plain text. */}
          <Link to='/dev' className='cursor-default text-inherit no-underline'>
            RQR format v3
          </Link>{' '}
          · {new Date().getFullYear()}
        </Container>
      </div>
    </footer>
  );
}
