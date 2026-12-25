import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { useState } from 'react';
import { CodeInput } from '~/components/app/code-input';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { track } from '~/lib/analytics';
import { authClient } from '~/lib/auth-client';
import { goNext, nextSearch } from '~/lib/next';
import { seo } from '~/utils/seo';
import { z } from 'zod';

export const Route = createFileRoute('/sign-in_/otp')({
  validateSearch: nextSearch.extend({ email: z.string().trim().catch('') }),
  beforeLoad: ({ search }) => {
    if (!search.email) throw redirect({ to: '/sign-in' });
  },
  head: () => seo({ title: 'Check your email, Plotline', noindex: true }),
  component: EmailOtpPage
});

function EmailOtpPage() {
  const { email, next } = Route.useSearch();
  const [otp, setOtp] = useState('');
  const verify = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signIn.emailOtp({ email, otp });
      if (error) throw new Error(/invalid otp|expired/i.test(error.message ?? '') ? 'That code isn’t right, or it has expired.' : (error.message ?? 'Signing in didn’t work. Try again.'));
      track('login_completed', { method: 'email_code' });
      goNext(next);
    }
  });
  const resend = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' });
      if (error) throw new Error(error.message ?? 'The code could not be sent. Try again.');
    }
  });
  return (
    <Entry title='Check your email' about={<>Enter the 6-digit code sent to <span className='break-all text-foreground'>{email}</span>.</>}>
      <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), verify.mutate())}>
        <CodeInput autoFocus value={otp} onChange={(v) => (setOtp(v), verify.reset())} />
        {verify.error && <p role='alert' className='text-destructive'>{verify.error.message}</p>}
        <Button size='lg' disabled={otp.length < 6 || verify.isPending}>{verify.isPending ? 'Checking…' : 'Sign in'}</Button>
      </form>
      <div className='mt-6 flex justify-between border-t pt-4'>
        <button className='text-now underline underline-offset-3' disabled={resend.isPending} onClick={() => resend.mutate()}>{resend.isPending ? 'Sending…' : resend.isSuccess ? 'Sent again' : 'Send a new code'}</button>
        <Link to='/sign-in' search={{ next }} className='text-muted-foreground underline underline-offset-3'>Use another email</Link>
      </div>
      {resend.error && <p role='alert' className='mt-2 text-destructive'>{resend.error.message}</p>}
    </Entry>
  );
}
