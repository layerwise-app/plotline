/** A line, a drop, and the plate it is drawn on. */
export function Mark({ size = 24 }: { size?: number }) {
  return <img src='/logo.svg' width={size} height={size} alt='' className='block shrink-0' />;
}
export const Badge = () => (
  <a href='https://layerwise.app' target='_blank' rel='noopener noreferrer' className='block'>
    <img src='https://layerwise.app/powered-by.png' width={174} height={28} loading='lazy' alt='Powered by Layerwise' className='dark:hidden' />
    <img src='https://layerwise.app/powered-by-dark.png' width={174} height={28} loading='lazy' alt='Powered by Layerwise' className='hidden dark:block' />
  </a>
);
