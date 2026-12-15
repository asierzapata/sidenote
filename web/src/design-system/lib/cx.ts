/** Joins a component's own class with the caller's. */
export const cx = (base: string, extra?: string | false | null) => (extra ? `${base} ${extra}` : base)
