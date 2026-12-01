import { ButtonLink, Container } from '../components/ui';

export default function NotFound() {
  return (
    <Container className='py-24 text-center'>
      <p className='text-sm font-semibold text-blue-600'>404</p>
      <h1 className='mt-2 text-3xl font-bold tracking-tight text-slate-900'>Page not found</h1>
      <p className='mt-3 text-slate-600'>
        That page doesn’t exist — but you can still make or read a code.
      </p>
      <div className='mt-8 flex justify-center gap-3'>
        <ButtonLink to='/'>Home</ButtonLink>
        <ButtonLink to='/scan' variant='secondary'>
          Scan a code
        </ButtonLink>
      </div>
    </Container>
  );
}
