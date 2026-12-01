import { Disclosure, DisclosureButton, DisclosurePanel } from '@headlessui/react';
import { Link, NavLink } from 'react-router-dom';
import { Logo } from './Logo';
import { ButtonLink } from './ui';
import { GITHUB_URL, NAV } from '../siteConfig';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-medium transition-colors ${isActive ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'}`;

export function SiteHeader() {
  return (
    <Disclosure
      as='header'
      className='sticky top-0 z-40 border-b border-slate-200 bg-white/85 backdrop-blur'
    >
      {({ open }) => (
        <>
          <div className='mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8'>
            <Link
              to='/'
              className='rounded-md focus-visible:outline-2 focus-visible:outline-slate-900'
              aria-label='RQR home'
            >
              <Logo />
            </Link>
            <nav className='hidden items-center gap-1 md:flex' aria-label='Main'>
              {NAV.map((item) => (
                <NavLink key={item.to} to={item.to} className={linkClass}>
                  {item.label}
                </NavLink>
              ))}
            </nav>
            <div className='hidden items-center gap-2 md:flex'>
              <a
                href={GITHUB_URL}
                className='rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-900'
                target='_blank'
                rel='noopener noreferrer'
              >
                GitHub
              </a>
              <ButtonLink to='/create'>Create a code</ButtonLink>
            </div>
            <DisclosureButton className='inline-flex items-center justify-center rounded-md p-2 text-slate-700 hover:bg-slate-100 md:hidden'>
              <span className='sr-only'>{open ? 'Close menu' : 'Open menu'}</span>
              <svg
                viewBox='0 0 24 24'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.5'
                className='size-6'
                aria-hidden='true'
              >
                {open ? (
                  <path d='M6 18 18 6M6 6l12 12' strokeLinecap='round' strokeLinejoin='round' />
                ) : (
                  <path
                    d='M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  />
                )}
              </svg>
            </DisclosureButton>
          </div>
          <DisclosurePanel className='border-t border-slate-200 bg-white md:hidden'>
            <div className='space-y-1 px-4 py-3'>
              {NAV.map((item) => (
                <DisclosureButton
                  key={item.to}
                  as={NavLink}
                  to={item.to}
                  className='block rounded-md px-3 py-2 text-base font-medium text-slate-700 hover:bg-slate-50'
                >
                  {item.label}
                </DisclosureButton>
              ))}
              <a
                href={GITHUB_URL}
                className='block rounded-md px-3 py-2 text-base font-medium text-slate-700 hover:bg-slate-50'
                target='_blank'
                rel='noopener noreferrer'
              >
                GitHub
              </a>
            </div>
          </DisclosurePanel>
        </>
      )}
    </Disclosure>
  );
}
