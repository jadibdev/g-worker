import Home from '../components/Home';
import Landing from '../components/Landing';
import { showsLanding } from '../lib/landing';

export default async function Page() {
  return (await showsLanding()) ? <Landing /> : <Home />;
}
