import { Link, Navigate, useParams } from 'react-router-dom';
import { Card, Container, PageHeader } from '../components/ui';
import { LAB_TOOLS } from '../labs';

export default function Labs() {
  const groups = [...new Set(LAB_TOOLS.map((tool) => tool.group))];
  return (
    <>
      <PageHeader title='Labs'>
        Experiments and developer tools from building RQR. They’re rough around the edges and not
        part of the main product.
      </PageHeader>
      <Container className='space-y-10 py-10'>
        {groups.map((group) => (
          <section key={group}>
            <h2 className='text-sm font-semibold tracking-wide text-slate-500 uppercase'>
              {group}
            </h2>
            <div className='mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
              {LAB_TOOLS.filter((tool) => tool.group === group).map((tool) => (
                <Link key={tool.id} to={`/labs/${tool.id}`} className='group'>
                  <Card className='h-full p-5 transition-shadow group-hover:shadow-md'>
                    <h3 className='font-semibold text-slate-900'>{tool.name}</h3>
                    <p className='mt-1 text-sm text-slate-600'>{tool.description}</p>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </Container>
    </>
  );
}

export function LabTool() {
  const { tool } = useParams();
  const entry = LAB_TOOLS.find((item) => item.id === tool);
  if (!entry) return <Navigate to='/labs' replace />;
  return (
    <div className='labs-legacy min-h-[70vh]'>
      <div className='mx-auto max-w-6xl px-4 pt-4 text-sm'>
        <Link to='/labs' className='text-white/70 hover:text-white'>
          ← Labs
        </Link>
      </div>
      {entry.element}
    </div>
  );
}
