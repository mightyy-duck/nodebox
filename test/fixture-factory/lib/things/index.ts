import { createService } from './service';
import { createSqlDirectory } from './sql-directory';
import { createFakeDirectory } from './fake-directory';
import { createCosmosStore } from './cosmos-store';

export function getDirectory() {
  return process.env.DIR === 'fake' ? createFakeDirectory() : createSqlDirectory(() => ({ procedure: 'acf.sp_GetDelegated' }));
}

export function getService() {
  return createService({ store: createCosmosStore(), directory: getDirectory() });
}
