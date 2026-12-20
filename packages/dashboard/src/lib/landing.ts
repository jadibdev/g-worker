import { isDemoMode } from './demoMode';
import { services } from './services';
import { getUserId } from './session';

/**
 * Whether this visitor sees the landing page: the hosted trial (the one that
 * enforces the email allowance), signed out. Self-hosted instances and the demo
 * go straight to the dashboard, and so does a config that can't be read.
 */
export async function showsLanding(): Promise<boolean> {
  if (isDemoMode()) return false;
  let hosted = false;
  try {
    hosted = services.config.allowance.enforce;
  } catch (err) {
    console.error('[Landing] Could not read the config:', err);
  }
  return hosted && !(await getUserId());
}
