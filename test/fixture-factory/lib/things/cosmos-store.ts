import { CosmosClient } from '@azure/cosmos';

/** Store backed by Cosmos DB. */
export function createCosmosStore() {
  const container = () => new CosmosClient(process.env.COSMOS_URL as string).database(process.env.COSMOS_DATABASE_ID as string).container(process.env.DELEGATION_CONTAINER as string);
  return {
    async setActive(user: string | null) { await container().items.upsert({ id: 'active', user }); },
    async clearActive(user: string | null) { await container().item('active', String(user)).delete(); },
    async appendAudit(what: string) { await container().items.create({ what }); },
  };
}
