import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Mark } from './logo';

/** The frame around signing in, invitations, and other single forms. */
export function Entry({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  return (
    <div className='flex min-h-svh flex-col border-t-3 border-foreground'>
      <header className='px-4 py-4 sm:px-6'>
        <Link to='/' className='inline-flex items-center gap-2 text-lg font-semibold'><Mark size={26} /> Plotline</Link>
      </header>
      <main className='mx-auto flex w-full max-w-sm grow flex-col justify-center px-4 pt-6 pb-24'>
        <h1 className='text-2xl leading-8 font-semibold'>{title}</h1>
        {about && <p className='mt-1.5 text-muted-foreground'>{about}</p>}
        <div className='mt-6'>{children}</div>
      </main>
      <footer className='px-4 py-4 text-sm sm:px-6'>
        <a href='https://layerwise.app' target='_blank' rel='noopener noreferrer' className='text-muted-foreground hover:text-foreground'>Powered by Layerwise</a>
      </footer>
    </div>
  );
}
