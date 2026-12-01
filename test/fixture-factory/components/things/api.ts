export function thingsFetch(path: string) {
  return fetch(`/api/things/${path}`, { method: 'POST' });
}
