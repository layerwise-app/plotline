import { InputOTP, InputOTPGroup, InputOTPSlot } from '~/components/ui/input-otp';

/** 6 boxes for a code from an email. */
export const CodeInput = ({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) => (
  <InputOTP aria-label='6-digit code' autoFocus={autoFocus} autoComplete='one-time-code' containerClassName='w-full' maxLength={6} value={value} onChange={onChange}>
    <InputOTPGroup className='w-full'>
      {Array.from({ length: 6 }, (_, i) => <InputOTPSlot key={i} index={i} className='h-12 flex-1 text-xl' />)}
    </InputOTPGroup>
  </InputOTP>
);
