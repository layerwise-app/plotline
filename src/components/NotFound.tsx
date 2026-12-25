import { Link } from '@tanstack/react-router';
import { Entry } from './app/entry';
import { Button } from './ui/button';

export const NotFound = () => (
  <Entry title='There is no page here' about='The address may have a typo, or the page was removed.'>
    <Button asChild><Link to='/'>Go to the start</Link></Button>
  </Entry>
);
