'use client';
import { useThings } from '@/hooks/use-things';

export function Menu() {
  const things = useThings();
  return <button onClick={() => things.stop.mutate()}>Stop acting</button>;
}
