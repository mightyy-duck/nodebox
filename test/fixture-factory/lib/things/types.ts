export interface Directory { canActFor(user: string | null): Promise<boolean>; listActFor(user: string | null): Promise<string[]> }
export interface Store { setActive(u: string | null): Promise<void>; clearActive(u: string | null): Promise<void>; appendAudit(w: string): Promise<void> }
