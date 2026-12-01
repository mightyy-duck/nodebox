import { useMutation } from '@tanstack/react-query';
import { thingsFetch } from '@/components/things/api';

export function useThings() {
  const start = useMutation({ mutationFn: () => thingsFetch('start') });
  const stop = useMutation({ mutationFn: () => thingsFetch('stop') });
  return { start, stop };
}
