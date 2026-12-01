'use client';
import { useThings } from '@/hooks/use-things';

export function Tab() {
  const { start } = useThings();
  return <button onClick={() => start.mutate()}>Start acting</button>;
}
