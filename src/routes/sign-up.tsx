import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { goNext, nextSearch } from '~/lib/next';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/sign-up')({
  validateSearch: nextSearch,
  head: () => seo({ title: 'Create an account, Plotline', noindex: true }),
  component: SignUpPage
});

function SignUpPage() {
  const { next } = Route.useSearch();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signUp = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signUp.email({ name, email, password });
      if (error) throw new Error(error.message ?? 'The account could not be created. Try again.');
      track('signup_completed', { method: 'password' });
      goNext(next);
    }
  });
  const field = (id: string, label: string, value: string, set: (v: string) => void, more: React.ComponentProps<'input'>) => (
    <div className='grid gap-1.5'>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required value={value} onChange={(e) => (set(e.target.value), signUp.reset())} {...more} />
    </div>
  );
  return (
    <Entry title='Create an account' about='It comes with an empty workspace of your own.'>
      <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), signUp.mutate())}>
        {field('name', 'Name', name, setName, { autoComplete: 'name', maxLength: 80 })}
        {field('email', 'Email', email, setEmail, { type: 'email', autoComplete: 'email' })}
        <div>
          {field('password', 'Password', password, setPassword, { type: 'password', autoComplete: 'new-password', minLength: 8, 'aria-describedby': 'password-rule' })}
          <p id='password-rule' className='mt-1 text-sm text-muted-foreground'>At least 8 characters.</p>
        </div>
        {signUp.error && <p role='alert' className='text-destructive'>{signUp.error.message}</p>}
        <Button size='lg' disabled={signUp.isPending}>{signUp.isPending ? 'Creating…' : 'Create account'}</Button>
      </form>
      <p className='mt-8 border-t pt-4 text-muted-foreground'>Have an account? <Link to='/sign-in' search={{ next }} className='text-now underline underline-offset-3'>Sign in</Link></p>
    </Entry>
  );
}
