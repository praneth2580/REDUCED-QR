import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { SiteFooter } from './site/components/SiteFooter';
import { SiteHeader } from './site/components/SiteHeader';
import Compare from './site/pages/Compare';
import Create from './site/pages/Create';
import HowItWorks from './site/pages/HowItWorks';
import Labs, { LabTool } from './site/pages/Labs';
import Landing from './site/pages/Landing';
import NotFound from './site/pages/NotFound';
import Scan from './site/pages/Scan';

// Hidden developer workbench: loaded on demand so it adds nothing to the public pages.
const Dev = lazy(() => import('./site/pages/Dev'));

const TITLES: Record<string, string> = {
  '/': 'RQR — colour codes that hold more',
  '/create': 'Create a code · RQR',
  '/scan': 'Scan a code · RQR',
  '/compare': 'RQR vs QR · RQR',
  '/how-it-works': 'How it works · RQR',
  '/labs': 'Labs · RQR',
  '/dev': 'v4 workbench · RQR',
};

/** Scroll to top and set the document title on every page change. */
function PageEffects() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title =
      TITLES[pathname] ?? (pathname.startsWith('/labs') ? 'Labs · RQR' : 'Page not found · RQR');
  }, [pathname]);
  return null;
}

/** Old developer-portal URLs keep working. */
function LegacyLab() {
  const { tool } = useParams();
  return <Navigate to={`/labs/${tool}`} replace />;
}

export default function App() {
  return (
    <div className='flex min-h-screen flex-col'>
      <a
        href='#main'
        className='sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2'
      >
        Skip to content
      </a>
      <PageEffects />
      <SiteHeader />
      <main id='main' className='flex-1'>
        <Routes>
          <Route path='/' element={<Landing />} />
          <Route path='/create' element={<Create />} />
          <Route path='/scan' element={<Scan />} />
          <Route path='/compare' element={<Compare />} />
          <Route path='/how-it-works' element={<HowItWorks />} />
          <Route path='/labs' element={<Labs />} />
          <Route path='/labs/:tool' element={<LabTool />} />
          <Route
            path='/dev'
            element={
              <Suspense
                fallback={<p className='py-24 text-center text-slate-500'>Loading workbench…</p>}
              >
                <Dev />
              </Suspense>
            }
          />
          <Route path='/qr/live-scan' element={<Navigate to='/scan' replace />} />
          <Route path='/qr/qr-decoder' element={<Navigate to='/scan?tab=image' replace />} />
          <Route path='/qr/qr-extractor' element={<Navigate to='/labs/qr-extractor' replace />} />
          <Route path='/demo/:tool' element={<LegacyLab />} />
          <Route path='/bin/:tool' element={<LegacyLab />} />
          <Route path='*' element={<NotFound />} />
        </Routes>
      </main>
      <SiteFooter />
    </div>
  );
}
