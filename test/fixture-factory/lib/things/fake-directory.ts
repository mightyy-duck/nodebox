/** Directory for local work: everybody may act. */
export function createFakeDirectory() {
  return {
    async listActFor() { return ['demo']; },
    async canActFor() { return true; },
  };
}
