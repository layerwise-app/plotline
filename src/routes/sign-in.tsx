import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { goNext, nextSearch } from '~/lib/next';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/sign-in')({
  validateSearch: nextSearch,
  head: () => seo({ title: 'Sign in, Plotline', noindex: true }),
  component: SignInPage
});

function SignInPage() {
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [way, setWay] = useState<'code' | 'password'>('code');
  const go = useMutation({
    mutationFn: async () => {
      if (way === 'code') {
        const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' });
        if (error) throw new Error(error.message ?? 'The code could not be sent. Try again.');
        await navigate({ to: '/sign-in/otp', search: { email, next } });
      } else {
        const { error } = await authClient.signIn.email({ email, password });
        if (error) throw new Error(error.message ?? 'Signing in didn’t work. Try again.');
        track('login_completed', { method: 'password' });
        goNext(next);
      }
    }
  });
  return (
    <Entry title='Sign in' about={way === 'code' ? 'We’ll email you a 6-digit code. No password needed.' : undefined}>
      <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), go.mutate())}>
        <div className='grid gap-1.5'>
          <Label htmlFor='email'>Email</Label>
          <Input id='email' type='email' autoComplete='email' required value={email} onChange={(e) => (setEmail(e.target.value), go.reset())} />
        </div>
        {way === 'password' && (
          <div className='grid gap-1.5'>
            <div className='flex items-baseline justify-between'>
              <Label htmlFor='password'>Password</Label>
              <Link to='/forgot-password' className='text-sm text-muted-foreground underline underline-offset-3 hover:text-foreground'>Forgot it?</Link>
            </div>
            <Input id='password' type='password' autoComplete='current-password' required value={password} onChange={(e) => (setPassword(e.target.value), go.reset())} />
          </div>
        )}
        {go.error && <p role='alert' className='text-destructive'>{go.error.message}</p>}
        <Button size='lg' disabled={go.isPending}>{way === 'code' ? (go.isPending ? 'Sending…' : 'Email me a code') : go.isPending ? 'Signing in…' : 'Sign in'}</Button>
        <Button type='button' variant='outline' onClick={() => (setWay(way === 'code' ? 'password' : 'code'), go.reset())}>{way === 'code' ? 'Use a password' : 'Email me a code instead'}</Button>
      </form>
      <p className='mt-8 border-t pt-4 text-muted-foreground'>New here? <Link to='/sign-up' search={{ next }} className='text-now underline underline-offset-3'>Create an account</Link>, or <Link to='/try' className='text-now underline underline-offset-3'>try it without one</Link>.</p>
    </Entry>
  );
}
