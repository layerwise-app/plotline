import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { Entry } from './app/entry';
import { Button } from './ui/button';

export function DefaultCatchBoundary({ error }: ErrorComponentProps) {
  const router = useRouter();
  console.error(error);
  return (
    <Entry title='This page didn’t load' about='Something went wrong while drawing it. Your data is safe.'>
      <div className='flex gap-2'>
        <Button onClick={() => void router.invalidate()}>Try again</Button>
        <Button variant='outline' asChild><Link to='/'>Go to the start</Link></Button>
      </div>
    </Entry>
  );
}
