import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { CodeInput } from '~/components/app/code-input';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/forgot-password')({
  head: () => seo({ title: 'Reset your password, Plotline', noindex: true }),
  component: ForgotPasswordPage
});

function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const ask = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.requestPasswordReset({ email });
      if (error) throw new Error(error.message ?? 'The code could not be sent. Try again.');
    }
  });
  const reset = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.resetPassword({ email, otp, password });
      if (error) throw new Error(/invalid otp|expired/i.test(error.message ?? '') ? 'That code isn’t right, or it has expired.' : (error.message ?? 'The password could not be changed. Try again.'));
      track('password_reset_completed');
    }
  });
  if (reset.isSuccess)
    return <Entry title='Password changed' about='Sign in with your new password.'><Button size='lg' asChild><Link to='/sign-in'>Sign in</Link></Button></Entry>;
  if (!ask.isSuccess)
    return (
      <Entry title='Reset your password' about='We’ll email you a 6-digit code.'>
        <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), ask.mutate())}>
          <div className='grid gap-1.5'><Label htmlFor='email'>Email</Label><Input id='email' type='email' autoComplete='email' required value={email} onChange={(e) => (setEmail(e.target.value), ask.reset())} /></div>
          {ask.error && <p role='alert' className='text-destructive'>{ask.error.message}</p>}
          <Button size='lg' disabled={ask.isPending}>{ask.isPending ? 'Sending…' : 'Email me a code'}</Button>
          <Link to='/sign-in' className='text-muted-foreground underline underline-offset-3'>Back to sign in</Link>
        </form>
      </Entry>
    );
  return (
    <Entry title='Choose a new password' about={<>If <span className='break-all text-foreground'>{email}</span> has an account, a 6-digit code is on its way.</>}>
      <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), reset.mutate())}>
        <CodeInput autoFocus value={otp} onChange={(v) => (setOtp(v), reset.reset())} />
        <div className='grid gap-1.5'>
          <Label htmlFor='password'>New password</Label>
          <Input id='password' type='password' autoComplete='new-password' minLength={8} required value={password} onChange={(e) => (setPassword(e.target.value), reset.reset())} />
          <p className='text-sm text-muted-foreground'>At least 8 characters.</p>
        </div>
        {reset.error && <p role='alert' className='text-destructive'>{reset.error.message}</p>}
        <Button size='lg' disabled={otp.length < 6 || reset.isPending}>{reset.isPending ? 'Saving…' : 'Save password'}</Button>
        <button type='button' className='text-left text-muted-foreground underline underline-offset-3' onClick={() => (ask.reset(), setOtp(''))}>Use another email, or send a new code</button>
      </form>
    </Entry>
  );
}
