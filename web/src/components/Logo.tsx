/** Sidenote's app icon, as the mark in the masthead and the phone's top bar. Decorative: the
 * link around it carries the name. */
export function Logo({ size = 28 }: { size?: number }) {
  return <img className="logo" src="/icon.svg" alt="" width={size} height={size} draggable={false} />
}
