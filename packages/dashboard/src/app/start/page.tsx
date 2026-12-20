import { redirect } from 'next/navigation';
import Home from '../../components/Home';
import { showsLanding } from '../../lib/landing';

/** Where Try G-worker leads: the signed-out dashboard with its sign-in button. Everyone else has it at `/`. */
export default async function Start() {
  if (!(await showsLanding())) redirect('/');
  return <Home />;
}
